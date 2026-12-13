const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const compile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const lib={};new Function('exports',compile('app/score-sync/score-audio.ts'))(lib);
const note=(midi,beat=0)=>({midi,beat,duration:1,x:.2});
const part=(midi,issue)=>({kind:'tab',voice:'guitar',beats:4,notes:issue?[]:[note(midi)],...(issue?{issue}:{})});
const fixture=()=>{const parts=[part(40),part(52,'unreadable second guitar')];return [{kind:'tab',beats:4,notes:[],parts,issue:parts[1].issue}];};
test('selecting a valid guitar isolates both its audio and validation from a failed sibling',()=>{
  const original=fixture();assert.equal(lib.selectScorePart(original,null),original);
  const first=lib.selectScorePart(original,0);assert.equal(first[0].issue,undefined);
  assert.deepEqual(lib.scoreTimeline(first,[0,0]).events.map(n=>[n.midi,n.part,n.beat]),[[40,0,0],[40,0,4]]);
  assert.equal(lib.selectScorePart(original,1)[0].issue,'unreadable second guitar');
  assert.equal(lib.scoreTimeline(lib.selectScorePart(original,1),[0]).events.length,0);
  assert.equal(original[0].issue,'unreadable second guitar');assert.equal(original[0].parts[0].notes[0].part,undefined);
});
test('absent parts stay unavailable and selected rests do not play another guitar',()=>{
  const rest={kind:'tab',beats:4,notes:[],rests:[{beat:0,duration:4,x:.5}]};
  const bars=[{kind:'tab',beats:4,notes:[note(40)],parts:[part(40),rest]}];
  assert.deepEqual(lib.selectScorePart(bars,1)[0].rests,rest.rests);assert.deepEqual(lib.scoreTimeline(lib.selectScorePart(bars,1),[0]).events,[]);
  for(const selected of [2,-1,NaN,.5])assert.ok(lib.selectScorePart(bars,selected)[0].issue);
  assert.equal(lib.selectScorePart([part(40)],0)[0].issue,undefined);
  assert.ok(lib.selectScorePart([part(40)],1)[0].issue);
});
function hookHarness(initial) {
  const slots=[],effects=[],calls=[],errors=[];let cursor=0,dirty=false,args=initial,clock;
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  const React={useState(value){const i=cursor++;slots[i]??={value};return [slots[i].value,next=>{const value=typeof next==='function'?next(slots[i].value):next;if(!Object.is(value,slots[i].value)){slots[i].value=value;dirty=true;}}];},useRef(value){const i=cursor++;slots[i]??={current:value};return slots[i];},useMemo(fn,deps){const i=cursor++;if(!slots[i]||!equal(slots[i].deps,deps))slots[i]={value:fn(),deps};return slots[i].value;},useEffect(fn,deps){const i=cursor++;if(!slots[i]||!equal(slots[i].deps,deps)){effects.push(()=>{slots[i]?.cleanup?.();slots[i]={deps,cleanup:fn()};});}}};
  class Clock {beat=0;remainingCount=0;constructor(){clock=this;}stop(){calls.push(['stop']);}setVolume(){}dispose(){}play(...args){this.beat=args[1];calls.push(['play',args]);return Promise.resolve();}}
  const loop={};new Function('exports',compile('lib/score-loop.ts'))(loop);
  const exports={},req=name=>name==='react'?React:name.includes('score-loop')?loop:name==='./count-in'?{startCountIn:n=>calls.push(['count',n]),stopCountIn:()=>calls.push(['cancel-count'])}:name==='./score-audio'?{...lib,ScoreAudioClock:Clock}:assert.fail(name);
  const window={addEventListener(){},removeEventListener(){}};
  new Function('exports','require','window',compile('app/score-sync/use-score-audio.ts'))(exports,req,window);
  return {calls,errors,get clock(){return clock;},render(next=args){args=next;let result;do{dirty=false;cursor=0;result=exports.useScoreAudio(...args,e=>errors.push(e));while(effects.length)effects.shift()();}while(dirty);return result;}};
}
test('switching to an unreadable part stops safely and preserves the position',()=>{
  const bars=fixture(),order=[0,0],h=hookHarness([bars,order,120,0,true]);let a=h.render();
  a.toggle();assert.equal(h.calls.filter(c=>c[0]==='play').length,0);
  a.changePart(0);a=h.render();assert.equal(a.part,0);assert.equal(a.measures[0].issue,undefined);assert.equal(h.errors.at(-1),'');
  a.select(0);a=h.render();h.clock.beat=2;
  a.changePart(1);a=h.render();assert.equal(a.playing,false);assert.equal(a.beat,2);assert.ok(a.measures[0].issue);
  a.changePart(0);a=h.render();assert.equal(a.beat,2);a.toggle();
  const play=h.calls.filter(c=>c[0]==='play').at(-1)[1];assert.equal(play[1],2);assert.ok(play[0].every(n=>n.part===0));
});
test('part selection cancels a count-in and rejects stale callbacks; a new score resets selection',()=>{
  const bars=fixture(),order=[0],h=hookHarness([bars,order,120,4,true]);let a=h.render();a.changePart(0);a=h.render();a.toggle();a=h.render();
  const callback=h.calls.filter(c=>c[0]==='play').at(-1)[1][8];assert.equal(a.countdown,1);
  a.changePart(1);a=h.render();assert.equal(a.countdown,null);assert.ok(h.calls.some(c=>c[0]==='cancel-count'));
  callback(4,true);a=h.render();assert.equal(a.playing,false);assert.equal(a.beat,0);
  a=h.render([[part(60)],order,120,0,true]);assert.equal(a.part,null);assert.equal(a.partCount,1);assert.equal(a.beat,0);assert.equal(a.measures[0].notes[0].midi,60);
});
test('loops are validated against the selected part and cleared when switching to an unreadable part',()=>{
  const bars=fixture(),h=hookHarness([bars,[0,0],120,0,true]);let a=h.render();assert.equal(a.applyLoop(1,1),false);
  a.changePart(0);a=h.render();assert.equal(a.applyLoop(1,1),true);a=h.render();assert.ok(a.loop);
  a.changePart(1);a=h.render();assert.equal(a.loop,null);
});

function playablePair(){const parts=[part(40),part(52)];return [{kind:'tab',beats:4,parts,notes:parts.flatMap((p,part)=>p.notes.map(n=>({...n,part})))}];}
test('switching a playing part immediately continues from the same beat without a new count-in',()=>{
  const bars=playablePair(),h=hookHarness([bars,[0,0],120,4,true]);let a=h.render();a.toggle();a=h.render();
  const oldCallback=h.calls.filter(c=>c[0]==='play').at(-1)[1][8];h.clock.beat=5.75;
  a.changePart(1);a=h.render();assert.equal(a.playing,true);assert.equal(a.beat,5.75);assert.equal(a.step,1);assert.equal(a.countdown,null);
  let call=h.calls.filter(c=>c[0]==='play').at(-1)[1];assert.equal(call[1],5.75);assert.equal(call[5],0);assert.ok(call[0].every(n=>n.part===1&&n.midi===52));
  oldCallback(8,true);a=h.render();assert.equal(a.playing,true);assert.equal(a.beat,5.75);
  h.clock.beat=6.25;a.changePart(null);a=h.render();assert.equal(a.playing,true);assert.equal(a.beat,6.25);
  call=h.calls.filter(c=>c[0]==='play').at(-1)[1];assert.deepEqual([...new Set(call[0].map(n=>n.part))],[0,1]);assert.equal(h.calls.filter(c=>c[0]==='count').length,1);
});
test('changing parts while paused or before playback does not start the audio',()=>{
  const bars=playablePair(),h=hookHarness([bars,[0],120,0,true]);let a=h.render();a.changePart(1);a=h.render();assert.equal(a.playing,false);assert.equal(h.calls.filter(c=>c[0]==='play').length,0);
  a.toggle();a=h.render();h.clock.beat=2.25;a.toggle();a=h.render();a.changePart(0);a=h.render();
  assert.equal(a.playing,false);assert.equal(a.beat,2.25);assert.equal(h.calls.filter(c=>c[0]==='play').length,1);
});
test('switching valid parts keeps the active loop and playback speed',()=>{
  const bars=playablePair(),h=hookHarness([bars,[0,0],120,0,true]);let a=h.render();a.changeRate(.75);a=h.render();assert.equal(a.applyLoop(1,1),true);a=h.render();const loop=a.loop;
  h.clock.beat=.5;a.changePart(1);a=h.render();assert.equal(a.playing,true);assert.deepEqual(a.loop,loop);
  const call=h.calls.filter(c=>c[0]==='play').at(-1)[1];assert.equal(call[4],.75);assert.equal(call[2],4);
});
