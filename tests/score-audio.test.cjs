const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const compile = file => ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const notation = {};
new Function('exports',compile('app/score-sync/notation.ts'))(notation);
const path = (points,filled=false,curved=false) => ({points:points.map(([x,y])=>({x,y})),filled,curved,left:Math.min(...points.map(p=>p[0])),right:Math.max(...points.map(p=>p[0])),top:Math.min(...points.map(p=>p[1])),bottom:Math.max(...points.map(p=>p[1]))});
const rect = (x,y,w,h) => path([[x,y],[x+w,y],[x+w,y+h],[x,y+h]],true);
const glyph = (code,x,y,width=10,height=40) => ({text:typeof code==='number'?String.fromCodePoint(code):code,x,y:y-height,width,height});
function score(tab=false) {
  const bottom=tab?150:140, paths=Array.from({length:tab?6:5},(_,i)=>path([[0,100+i*10],[500,100+i*10]]));
  const text=tab?[]:[glyph(0xe069,5,120)];
  return {paths,text,add(x,code=tab?'0':0xe0a4,y=tab?153.6:135) {text.push(glyph(code,x,y,tab?7:10,tab?12:40));paths.push(path([[x+(tab?3.5:10),tab?150:y-35],[x+(tab?3.5:10),tab?175:y]]));},
    read(beats=4){return notation.readNotationMeasures([{pixelLeft:30,pixelRight:450,staffTop:100,staffBottom:bottom,spacing:10}],text,paths,500,beats)[0];}};
}

test('four kick quarters, simultaneous snare, and whole-bar rests retain their timing',()=>{
  const s=score();[70,160,250,340].forEach(x=>s.add(x));s.text.push(glyph(0xe0a4,160,115));
  const result=s.read();assert.equal(result.issue,undefined);assert.equal(result.kind,'drums');
  assert.deepEqual(result.notes.map(n=>[n.beat,n.midi]),[[0,36],[1,36],[1,38],[2,36],[3,36]]);
  const rest=score();rest.text.push(glyph(0xe4e3,150,120));
  assert.deepEqual(rest.read(3).notes,[]);assert.equal(rest.read(3).rests[0].duration,3);
});
test('beams subdivide rhythms; staff lines and note stems do not become extra notes',()=>{
  const s=score();for(let i=0;i<8;i++)s.add(65+i*45);
  for(let i=0;i<8;i+=2)s.paths.push(rect(75+i*45,100,46,4));
  assert.deepEqual(s.read().notes.map(n=>[n.beat,n.duration]),Array.from({length:8},(_,i)=>[i/2,.5]));
});
test('dotted rests, flags, and note dots contribute musical durations',()=>{
  const s=score();s.add(70);s.text.push(glyph(0xe1e7,84,135,3));
  s.text.push(glyph(0xe4e4,170,120),glyph(0xe1e7,184,120,3));
  assert.ok(s.read().issue,'4.5 beats must not be compressed into four');
  s.text.pop();s.add(330);s.text.push(glyph(0xe240,340,100));
  assert.deepEqual(s.read().notes.map(n=>[n.beat,n.duration]),[[0,1.5],[3.5,.5]]);
});
test('open hi-hats and crash cymbals are distinguished from closed hats',()=>{
  const s=score();[70,160,250,340].forEach(x=>s.add(x,0xe0a9,95));
  s.text.push(glyph(0xe5e7,160,65));s.text[3].y=90-40;s.paths[7]=path([[260,55],[260,90]]);
  assert.deepEqual(s.read().notes.map(n=>n.midi),[42,46,49,42]);
});
test('TAB uses string and fret, groups chords, and recognises muted strums',()=>{
  const s=score(true);['0','2','4','X'].forEach((n,i)=>s.add(70+i*90,n));
  s.text.push(glyph('2',70,143.6,7,12));
  const result=s.read();assert.equal(result.issue,undefined);
  assert.deepEqual(result.notes.map(n=>n.midi),[40,47,42,44,40]);assert.equal(result.notes.at(-1).muted,true);
});
test('unknown heads, absent staves, and incomplete rhythms fail visibly instead of inventing notes',()=>{
  const s=score();s.add(70);assert.ok(s.read().issue);assert.deepEqual(s.read().notes,[]);
  s.paths=[];assert.ok(s.read().issue);
  const missing=score();missing.text.push(glyph(0xe0a4,80,135));assert.ok(missing.read().issue);
});
test('PDF glyph operators preserve every note position even when text extraction merges them',()=>{
  const OPS={beginText:1,setFont:2,setTextMatrix:3,showText:4};
  const Util={transform:(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]};
  const ops={fnArray:[1,2,3,4],argsArray:[[],['music',20],[1,0,0,1,50,100],[[{unicode:'\ue0a4',width:500},-200,{unicode:'\ue0a4',width:500}]]]};
  assert.deepEqual(notation.readNotationGlyphs(ops,[1,0,0,1,0,0],{OPS,Util}).map(g=>g.x),[50,64]);
});

function audioHarness() {
  let pump=null, now=0, resume=()=>Promise.resolve();const sources=[],ticks=[];
  const param=()=>({value:0,setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){},setTargetAtTime(){}});
  const node=()=>({connect(){},disconnect(){}});
  const source=()=>{const s={...node(),frequency:param(),playbackRate:param(),start(at){this.at=at;},stop(at){if(at===undefined)this.cancelled=true;}};sources.push(s);return s;};
  class Context {get currentTime(){return now;}state='running';sampleRate=8000;destination={};resume(){return resume();}close(){return Promise.resolve();}createGain(){return {...node(),gain:param()};}createBuffer(_,size){return {getChannelData:()=>new Float32Array(size)};}createBufferSource(){return source();}createOscillator(){return source();}createBiquadFilter(){return {...node(),frequency:param()};}}
  const exports={};new Function('exports','AudioContext','setInterval','clearInterval',compile('app/score-sync/score-audio.ts'))(exports,Context,fn=>{pump=fn;return 1;},()=>{pump=null;});
  return {...exports,sources,ticks,advance(time){now=time;pump?.();},resumeWith(fn){resume=fn;},tick:(beat,end)=>ticks.push([beat,end])};
}
const bar=(notes,extra={})=>({kind:'tab',beats:4,notes,...extra});
const note=(beat=0,duration=1,midi=40,extra={})=>({beat,duration,midi,x:.2,...extra});
test('timeline follows repeats and merges genuine contiguous ties without merging fresh attacks',()=>{
  const {scoreTimeline}=audioHarness();
  const bars=[bar([note(3,1)]),bar([note(0,2,40,{tieIn:true}),note(2,2)])];
  const result=scoreTimeline(bars,[0,1,0,1]);
  assert.deepEqual(result.starts,[0,4,8,12]);assert.equal(result.beats,16);
  assert.deepEqual(result.events.map(e=>[e.beat,e.duration]),[[3,3],[6,2],[11,3],[14,2]]);
  assert.deepEqual(scoreTimeline([bar([], {issue:'unreadable'})],[0]).events,[]);
});
test('audio clock schedules the selected beat using BPM and rate, and cancels queued sounds',async()=>{
  const h=audioHarness(),clock=new h.ScoreAudioClock();
  const events=h.scoreTimeline([bar([note(0),note(1),note(2),note(3)])],[0]).events;
  await clock.play(events,2,4,120,.5,0,'piano',false,h.tick);
  assert.equal(h.sources.length,1);assert.equal(h.sources[0].at,.03);
  h.advance(.94);assert.equal(h.sources.length,2);assert.ok(Math.abs(h.sources[1].at-1.03)<1e-8);
  clock.stop();assert.ok(h.sources.every(n=>n.cancelled));h.advance(5);assert.equal(h.ticks.at(-1)[1],false);
});
test('rests remain silent, sustained ties resume, and count-ins delay sound on the audio clock',async()=>{
  const h=audioHarness(),clock=new h.ScoreAudioClock();
  await clock.play([],0,4,120,1,0,'piano',false,h.tick);assert.equal(h.sources.length,0);
  await clock.play([{...note(0,4),kind:'tab',step:0,measure:0}],2,4,120,1,2,'piano',false,h.tick);
  assert.equal(h.sources.length,0);assert.equal(clock.remainingCount,2);
  h.advance(1.94);assert.equal(h.sources.length,1);assert.equal(h.sources[0].at,2.03);
  h.advance(3.05);assert.deepEqual(h.ticks.at(-1),[4,true]);assert.ok(h.sources[0].cancelled);
});
test('superseded AudioContext resume cannot start stale playback',async()=>{
  const h=audioHarness(),clock=new h.ScoreAudioClock();let unblock;
  h.resumeWith(()=>new Promise(resolve=>unblock=resolve));
  const pending=clock.play([{...note(),kind:'tab'}],0,4,120,1,0,'piano',false,h.tick);
  clock.stop();unblock();await pending;assert.equal(h.sources.length,0);
});

test('parenthesized ghost notes are not silently treated as ties, and multiple parts are not silently dropped',()=>{
  const s=score(true);['(4)','6','4','6'].forEach((n,i)=>s.add(70+i*90,n));
  assert.ok(s.read().issue);
  s.paths.push(path([[60,151],[68,154],[68,151]],true,true));
  // The short ghost-note curve cannot count as a full tie.
  assert.ok(s.read().issue);
  const two=score();[70,160,250,340].forEach(x=>two.add(x));
  for(let i=0;i<5;i++)two.paths.push(path([[0,190+i*10],[500,190+i*10]]));
  const result=notation.readNotationMeasures([{pixelLeft:30,pixelRight:450,staffTop:100,staffBottom:230,spacing:10}],two.text,two.paths,500)[0];
  assert.equal(result.issue,undefined);assert.equal(result.parts.length,2);assert.equal(result.notes.length,4);assert.deepEqual(result.parts[1].rests,[{beat:0,duration:4,x:.5}]);
});
test('a rejected audio resume reports failure without scheduling any sound',async()=>{
  const h=audioHarness(),clock=new h.ScoreAudioClock();h.resumeWith(()=>Promise.reject(Error('blocked')));
  await assert.rejects(clock.play([{...note(),kind:'tab'}],0,4,120,1,0,'piano',false,h.tick),/blocked/);
  assert.equal(h.sources.length,0);
});

test('repeat boundaries retain the audio-clock deadline instead of accumulating timer drift',async()=>{
  const h=audioHarness(),clock=new h.ScoreAudioClock();let nextStart;
  const events=[{...note(),kind:'tab'}];
  await clock.play(events,0,4,120,1,0,'piano',false,(beat,ended,at)=>{if(ended)nextStart=at;});
  h.advance(2.045);assert.equal(nextStart,2.03);
  await clock.play(events,0,4,120,1,0,'piano',false,h.tick,nextStart);
  assert.ok(Math.abs(clock.beat-.03)<1e-8);
  assert.equal(h.sources.at(-1).at,2.045);clock.stop();
});

test('outlined eighth rests are counted before TAB notes rather than rejecting a valid four-beat bar',()=>{
  const outlines=require('./fixtures/tab-rest-outlines.json');
  const s=score(true);
  s.paths.push(path(outlines.eighthRest.map(([x,y])=>[60+x*10,115+y*10]),true,true));
  for(let i=0;i<7;i++){const x=110+i*45;s.add(x);s.text.push(glyph(0xe241,x+3.5,175));}
  const result=s.read();assert.equal(result.issue,undefined);assert.equal(result.notes.length,7);
  assert.deepEqual(result.notes.map(n=>n.beat),[.5,1,1.5,2,2.5,3,3.5]);
  assert.deepEqual(result.rests.map(r=>[r.beat,r.duration]),[[0,.5]]);
  // A similarly sized unrelated shape must not become a rest to make the bar fit.
  s.paths[6].points[0].x+=3;
  assert.ok(s.read().issue);
});
test('outlined quarter rests, dotted rests and searchable rest glyphs also work on TAB staves',()=>{
  const outlines=require('./fixtures/tab-rest-outlines.json');
  const silent=score(true);
  for(const x of [70,160,250,340])silent.paths.push(path(outlines.quarterRest.map(([px,py])=>[x+px*10,110+py*10]),true,true));
  assert.equal(silent.read().issue,undefined);assert.deepEqual(silent.read().notes,[]);
  assert.deepEqual(silent.read().rests.map(r=>[r.beat,r.duration]),[[0,1],[1,1],[2,1],[3,1]]);
  const dotted=score(true);
  dotted.paths.push(path(outlines.quarterRest.map(([x,y])=>[60+x*10,110+y*10]),true,true));
  dotted.paths.push({...rect(72,114,2,2),curved:true});
  for(let i=0;i<5;i++){const x=110+i*60;dotted.add(x);dotted.text.push(glyph(0xe241,x+3.5,175));}
  const result=dotted.read();assert.equal(result.issue,undefined);assert.equal(result.rests[0].duration,1.5);
  assert.equal(result.notes[0].beat,1.5);assert.equal(result.notes.at(-1).beat,3.5);
  const text=score(true);text.text.push(glyph(0xe4e4,60,120));text.add(220);text.add(330);
  assert.equal(text.read().issue,undefined);assert.equal(text.read().notes[0].beat,2);
});

test('TAB half-note strokes preserve two beats, including simultaneous string pairs',()=>{
  const s=score(true);
  for(const x of [70,250]){
    s.text.push(glyph('0',x,153.6,7,12),glyph('2',x,143.6,7,12));
    s.paths.push(path([[x+3.5,165],[x+3.5,175]]));
  }
  const result=s.read();assert.equal(result.issue,undefined);
  assert.deepEqual(result.notes.map(n=>[n.beat,n.duration]),[[0,2],[0,2],[2,2],[2,2]]);
});
test('outlined sixteenth rests leave a quarter beat before the next note',()=>{
  const outlines=require('./fixtures/tab-rest-outlines.json'),s=score(true);
  s.paths.push(path(outlines.sixteenthRest.map(([x,y])=>[60+x*10,115+y*10]),true,true));
  for(let i=0;i<15;i++){const x=90+i*23;s.add(x);s.text.push(glyph(0xe243,x+3.5,175));}
  const result=s.read();assert.equal(result.issue,undefined);assert.equal(result.rests[0].duration,.25);
  assert.equal(result.notes[0].beat,.25);assert.equal(result.notes.at(-1).beat,3.75);
});

test('positioned TAB digits are separated while multi-digit frets and tied frets stay intact',()=>{
  const OPS={beginText:1,setFont:2,setTextMatrix:3,showText:4};
  const Util={transform:(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]};
  const g=unicode=>({unicode,width:500});
  const ops={fnArray:[1,2,3,4],argsArray:[[],['tab',12],[1,0,0,1,50,100],[[g('8'),-1000,g('7'),-1000,g('1'),g('4'),-1000,g('('),g('4'),g(')'),-1000,...[...'0<7>'].map(g)]]]};
  const result=notation.readNotationGlyphs(ops,[1,0,0,1,0,0],{OPS,Util});
  assert.deepEqual(result.map(g=>g.text),['8','7','14','(4)','0','<7>']);
  assert.deepEqual(result.map(g=>g.x),[50,68,86,110,140,146]);
});

test('packed PDF text matrices and kerning keep TAB note coordinates finite and correctly spaced',()=>{
  const OPS={beginText:1,setFont:2,setTextMatrix:3,showText:4};
  const Util={transform:(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]};
  const ops={fnArray:[1,2,3,4],argsArray:[[],['tab',1],[new Float32Array([12,0,0,12,50,100])],[[{unicode:'8',width:500},-1000,{unicode:'7',width:500}]]]};
  const result=notation.readNotationGlyphs(ops,[1,0,0,1,0,0],{OPS,Util});
  assert.deepEqual(result.map(g=>[g.text,g.x,g.y,g.height]),[['8',50,88,12],['7',68,88,12]]);
});

test('short secondary beam hooks shorten only their attached notes',()=>{
  const s=score();[70,130,190,280,370].forEach(x=>s.add(x));
  s.paths.push(rect(80,100,121,4),rect(80,107,6,4),rect(194,107,7,4));
  const result=s.read(3);assert.equal(result.issue,undefined);
  assert.deepEqual(result.notes.map(n=>n.duration),[.25,.5,.25,1,1]);
});
test('TAB augmentation dots above multiple beams are counted without changing untied attacks',()=>{
  const s=score(true);[70,160,250].forEach(x=>s.add(x));
  s.text.push(glyph(0xe243,73.5,175),glyph(0xe245,163.5,175),glyph(0xe241,253.5,175));
  s.paths.push({...rect(77,164,2,2),curved:true});
  const result=s.read(1);assert.equal(result.issue,undefined);
  assert.deepEqual(result.notes.map(n=>[n.beat,n.duration]),[[0,.375],[.375,.125],[.5,.5]]);
});
test('harmonic fret annotations change the sounding pitch without adding an extra note',()=>{
  const s=score(true);[70,160,250,340].forEach(x=>s.add(x));s.text.push(glyph('<7>',80,153.6,14,12));
  const result=s.read();assert.equal(result.issue,undefined);assert.equal(result.notes.length,4);
  assert.deepEqual(result.notes.map(n=>n.midi),[59,40,40,40]);assert.equal(result.notes[0].harmonic,true);
});

test('printed 4/4 takes precedence over a YouTube sync calibration of two beats',()=>{
  const s=score();[70,160,250,340].forEach(x=>s.add(x));
  s.text.push(glyph(0xe084,40,110),glyph(0xe084,40,130));
  const result=s.read(2);assert.equal(result.issue,undefined);assert.equal(result.beats,4);assert.equal(result.meter,'4/4');
  assert.deepEqual(result.notes.map(n=>n.beat),[0,1,2,3]);
});
test('outlined TAB time signatures are decoded and retained across PDF pages',()=>{
  const s=score(true),outline=require('./fixtures/tab-rest-outlines.json').timeFour;
  for(const y of [112,125.31])s.paths.push(path(outline.map(([x,dy])=>[35+x*10,y+dy*10]),true,true));
  [70,160,250,340].forEach(x=>s.add(x));
  const result=s.read(2);assert.equal(result.issue,undefined);assert.equal(result.meter,'4/4');assert.equal(result.beats,4);
  const next=score(true);[70,160,250,340].forEach(x=>next.add(x));
  const continuation=notation.readNotationMeasures([{pixelLeft:30,pixelRight:450,staffTop:100,staffBottom:150,spacing:10}],next.text,next.paths,500,2,result.meter)[0];
  assert.equal(continuation.issue,undefined);assert.equal(continuation.beats,4);
});
test('a printed 6/8 bar contains three quarter-note units rather than six',()=>{
  const s=score();for(let i=0;i<6;i++){const x=70+i*60;s.add(x);s.text.push(glyph(0xe240,x+10,100));}
  s.text.push(glyph(0xe086,40,110),glyph(0xe088,40,130));
  const result=s.read(6);assert.equal(result.issue,undefined);assert.equal(result.beats,3);assert.equal(result.meter,'6/8');
  assert.equal(result.notes.at(-1).beat,2.5);
});
test('fret numbers and a lone time-signature digit do not override the meter',()=>{
  const s=score(true);[70,160,250,340].forEach(x=>s.add(x,'4'));
  assert.ok(s.read(2).issue);assert.equal(s.read(2).meter,undefined);
  s.text.push(glyph(0xe084,40,110));assert.equal(s.read(2).meter,undefined);
});
test('natural and fretted harmonics use the touched position, not its printed fret as a played note',()=>{
  const natural=score(true);for(const x of [70,160,250,340]){natural.text.push(glyph('<12>',x-3.5,153.6,14,12));natural.paths.push(path([[x+3.5,150],[x+3.5,175]]));}
  const result=natural.read();assert.equal(result.issue,undefined);assert.ok(result.notes.every(n=>n.midi===52 && n.harmonic));
  const fretted=score(true);[70,160,250,340].forEach(x=>fretted.add(x,'3'));fretted.text.push(glyph('<15>',80,153.6,14,12));
  assert.equal(fretted.read().notes[0].midi,55);
  const unknown=score(true);[70,160,250,340].forEach(x=>unknown.add(x));unknown.text.push(glyph('<8>',80,153.6,14,12));
  assert.ok(unknown.read().issue);
});

test('legacy Maestro is decoded by its font, and PDF text leading preserves the second guitar row',()=>{
  const OPS={beginText:1,setFont:2,setTextMatrix:3,showText:4,setLeading:5,nextLine:6,setLeadingMoveText:7};
  const Util={transform:(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]};
  const g=unicode=>[{unicode,width:500}];
  const ops={fnArray:[1,2,3,5,4,6,4,7,4],argsArray:[[],['music',20],[1,0,0,1,50,100],[40],[g('∑')],[],[g('\uf0d4')],[0,-60],[g('≈')]]};
  const notes=notation.readNotationGlyphs(ops,[1,0,0,1,0,0],{OPS,Util},{music:'SUBSET+Maestro'});
  assert.deepEqual(notes.map(n=>[n.text,n.x,n.y]),[['\ue4e3',50,80],['\uf0d4',50,40],['\ue4e7',50,-20]]);
  assert.equal(notation.readNotationGlyphs(ops,[1,0,0,1,0,0],{OPS,Util},{music:'Arial'}).some(n=>n.text==='\ue4e3'),false);
  const aliases={fnArray:[1,2,3,4],argsArray:[[],['music',20],[1,0,0,1,50,100],[[...g('¿'),...g('Û'),...g('Ó')]]]};
  assert.deepEqual(notation.readNotationGlyphs(aliases,[1,0,0,1,0,0],{OPS,Util},{music:'SUBSET+Maestro'}).map(n=>n.text),['\ue0a9','\uf0f3','\ue4e4']);
});
function guitarPair(secondRest=false){
  const a=score(true),b=score(true);[70,160,250,340].forEach(x=>a.add(x,'4'));
  if(secondRest)b.text.push(glyph(0xe4e3,200,120));else [70,160,250,340].forEach(x=>b.add(x,'7'));
  const paths=[...a.paths,...b.paths.map(p=>path(p.points.map(q=>[q.x,q.y+160]),p.filled,p.curved))],text=[...a.text,...b.text.map(t=>({...t,y:t.y+160}))];
  const box={pixelLeft:30,pixelRight:450,staffTop:100,staffBottom:310,spacing:10};
  return {paths,text,box,read:()=>notation.readNotationMeasures([box],text,paths,500)[0]};
}
test('two connected guitar staves remain one four-beat measure with independent parts',()=>{
  const result=guitarPair().read();assert.equal(result.issue,undefined);assert.equal(result.beats,4);assert.equal(result.parts.length,2);
  assert.deepEqual(result.notes.filter(n=>n.part===0).map(n=>[n.beat,n.midi]),[[0,44],[1,44],[2,44],[3,44]]);
  assert.deepEqual(result.notes.filter(n=>n.part===1).map(n=>[n.beat,n.midi]),[[0,47],[1,47],[2,47],[3,47]]);
  const silent=guitarPair(true).read();assert.equal(silent.issue,undefined);assert.equal(silent.notes.length,4);assert.equal(silent.parts[1].rests[0].duration,4);
});
test('an unreadable second guitar cannot silently disappear from a successful combined performance',()=>{
  const s=guitarPair();s.text=s.text.filter(t=>!(t.y>250&&t.x===340));
  const result=notation.readNotationMeasures([s.box],s.text,s.paths,500)[0];assert.ok(result.issue);assert.deepEqual(result.notes,[]);assert.equal(result.parts[0].issue,undefined);assert.ok(result.parts[1].issue);
});
test('a Maestro measure-repeat copies only the preceding measure of the same guitar part across pages',()=>{
  const s=guitarPair(),previous=s.read();
  const repeat=[120,280].map(y=>({...glyph('\uf0d4',200,y),fontFamily:'SUBSET+Maestro'}));
  const next=notation.readNotationMeasures([s.box],repeat,s.paths,500,4,undefined,previous)[0];
  assert.equal(next.issue,undefined);assert.deepEqual(next.notes.map(n=>[n.part,n.midi,n.beat]),previous.notes.map(n=>[n.part,n.midi,n.beat]));
  assert.ok(notation.readNotationMeasures([s.box],repeat,s.paths,500)[0].issue);
});
test('vocal staff is not counted as a third guitar when TAB parts are present',()=>{
  const s=guitarPair();const vocal=score();s.paths.push(...vocal.paths.map(p=>path(p.points.map(q=>[q.x,q.y-80]))));s.text.push(...vocal.text.map(t=>({...t,y:t.y-80})),{...glyph(0xe4e3,200,40)});
  const r=notation.readNotationMeasures([{...s.box,staffTop:20}],s.text,s.paths,500)[0];assert.equal(r.issue,undefined);assert.equal(r.parts.length,2);assert.equal(r.notes.length,8);
});
test('ties cannot merge matching pitches belonging to different guitar parts or strings',()=>{
  const a=audioHarness(),first=bar([note(3,1,40,{part:0,string:5}),note(3,1,40,{part:1,string:4})]);
  const second=bar([note(0,1,40,{part:1,string:4,tieIn:true})]);
  const events=a.scoreTimeline([first,second],[0,1]).events;assert.equal(events.length,2);assert.deepEqual(events.map(e=>[e.part,e.duration]),[[0,1],[1,2]]);
});
test('ambiguous short Finale TAB stems use explicit rhythmic alignment from the other guitar',()=>{
  const s=guitarPair();s.text=s.text.filter(t=>t.y<250||t.x===70||t.x===250);s.text.push({...glyph(0xe08a,40,280),fontFamily:'SUBSET+Maestro'});
  const result=notation.readNotationMeasures([s.box],s.text,s.paths,500)[0];
  // Long stems are explicit quarter notes, so alignment must not overwrite them to force a fit.
  assert.ok(result.issue);
  s.paths=s.paths.filter(p=>!(p.left===p.right&&p.top>=260));
  for(const x of [73.5,253.5])s.paths.push(path([[x,309],[x,324]]));
  const aligned=notation.readNotationMeasures([s.box],s.text,s.paths,500)[0];assert.equal(aligned.issue,undefined);
  assert.deepEqual(aligned.parts[1].notes.map(n=>[n.beat,n.duration]),[[0,2],[2,2]]);
});

function finaleTab(xs) {
  const s=score(true);s.text.push({...glyph(0xe08a,40,120),fontFamily:'TEST+Maestro'});
  for(const x of xs){s.text.push(glyph('4',x,153.6,7,12));s.paths.push(path([[x+3.5,70],[x+3.5,140]]));}
  const beam=(a,b,secondary=false)=>s.paths.push(rect(a+3.5,secondary?75:68,b-a+1,4));
  return {...s,beam,read(beats=4){return notation.readNotationMeasures([{pixelLeft:30,pixelRight:450,staffTop:100,staffBottom:150,spacing:10}],this.text,this.paths,500,beats)[0];}};
}
test('omitted Finale TAB dots are resolved only by a unique beam-and-meter interpretation',()=>{
  const s=finaleTab([70,110,170,260,350]);s.beam(70,110);s.beam(100,110,true);
  const r=s.read();assert.equal(r.issue,undefined);assert.equal(r.inferredRhythm,true);assert.deepEqual(r.notes.map(n=>[n.beat,n.duration]),[[0,.75],[.75,.25],[1,1],[2,1],[3,1]]);
  const ambiguous=finaleTab([70,110,180,220,290,360]);
  for(const [a,b]of [[70,110],[180,220]]){ambiguous.beam(a,b);ambiguous.beam(b-10,b,true);}
  ambiguous.text[0]= {...glyph(0xe083,40,110),fontFamily:'TEST+Maestro'};ambiguous.text.push(glyph(0xe084,40,130));
  ambiguous.text.push({...glyph(0xe242,363.5,80),fontFamily:'TEST+Maestro'});
  assert.ok(ambiguous.read(3).issue,'two equally possible dotted rhythms must stay unresolved');
});
test('triplet labels apply to the bounded subgroup rather than all notes sharing a beam',()=>{
  const s=finaleTab([70,95,120,145,170,230,290,350]);s.beam(70,170);s.beam(70,170,true);
  s.text.push({...glyph('3',145,60,8,16),fontFamily:'TimesNewRoman,Italic'});
  const r=s.read();assert.equal(r.issue,undefined);assert.deepEqual(r.notes.slice(0,5).map(n=>n.duration),[.25,.25,1/6,1/6,1/6]);
  assert.ok(Math.abs(r.notes[5].beat-1)<1e-8);
});
test('sextuplet labels preserve six equal attacks within one quarter-note beat',()=>{
  const s=finaleTab([70,90,110,130,150,170,230,290,350]);s.beam(70,170);s.beam(70,170,true);s.text.push({...glyph('6',116,60,8,16),fontFamily:'TimesNewRoman,Italic'});
  const r=s.read();assert.equal(r.issue,undefined);assert.ok(r.notes.slice(0,6).every(n=>n.duration===1/6));assert.ok(Math.abs(r.notes[6].beat-1)<1e-8);
});
test('a beam from the neighbouring part cannot subdivide an unattached stem',()=>{
  const s=finaleTab([70,160,250,340]);s.paths.push(rect(73.5,55,271,4));
  const r=s.read();assert.equal(r.issue,undefined);assert.ok(r.notes.every(n=>n.duration===1));
});
test('a fret straddling the left barline is included when its centre lies inside the measure',()=>{
  const s=score(true);[28,160,250,340].forEach(x=>s.add(x));
  assert.equal(s.read().issue,undefined);assert.equal(s.read().notes.length,4);
});

test('rhythmic slashes replay the previous explicit chord rather than an open-string placeholder',()=>{
  const s=finaleTab([70,160,250,340]);s.text=s.text.filter(t=>t.x<100);
  s.text.push(glyph('2',70,143.6,7,12));
  for(const x of [160,250,340])s.text.push({...glyph('\uf0f3',x,120,7),fontFamily:'TEST+Maestro'});
  const r=s.read();assert.equal(r.issue,undefined);assert.deepEqual(r.notes.map(n=>[n.beat,n.midi]),[[0,44],[0,47],[1,44],[1,47],[2,44],[2,47],[3,44],[3,47]]);
});
test('Maestro downstem flags use their own attachment point',()=>{
  const s=finaleTab([70,160,250,340]);s.paths=s.paths.filter(p=>p.left!==343.5);s.paths.push(path([[343.5,150],[343.5,185]]));
  s.text.push({...glyph(0xe241,343.5,175),fontFamily:'TEST+Maestro'},glyph(0xe4e6,400,120));
  const r=s.read();assert.equal(r.issue,undefined);assert.equal(r.notes.at(-1).duration,.5);assert.equal(r.rests.at(-1).beat,3.5);
});
test('a drawn tie joins equal frets on the same string without tying later attacks',()=>{
  const s=finaleTab([70,160,250,340]);s.paths.push(path([[74,148],[104,153],[135,153],[164,148]],true,true));
  const r=s.read();assert.equal(r.issue,undefined);assert.equal(r.notes[1].tieIn,true);assert.equal(r.notes[2].tieIn,undefined);
  const t=audioHarness().scoreTimeline([r],[0]);assert.equal(t.events.length,3);assert.equal(t.events[0].duration,2);
});

test('Maestro half and whole noteheads retain their duration glyphs',()=>{
  const OPS={beginText:1,setFont:2,setTextMatrix:3,showText:4};
  const Util={transform:(a,b)=>b};
  const ops={fnArray:[1,2,3,4],argsArray:[[],['music',40],[1,0,0,1,50,100],[[{unicode:'˙',width:300},{unicode:'w',width:300}]]]};
  assert.deepEqual(notation.readNotationGlyphs(ops,[1,0,0,1,0,0],{OPS,Util},{music:'SUBSET+Maestro'}).map(t=>t.text),['\ue0a3','\ue0a2']);
});
test('Adult bars 20–24 retain half notes and ties across a system and barlines',()=>{
  const fixture=require('./fixtures/adult-tied-tab.json');
  const bars=notation.readNotationMeasures(...fixture,4,'4/4');
  assert.ok(bars.every(b=>!b.issue));
  assert.deepEqual(bars[1].notes.map(n=>[n.beat,n.duration,n.midi]),[[0,2,62],[0,2,59],[0,2,55],[2.5,.5,55],[3,.5,60],[3.5,.5,59],[3.5,.5,55]]);
  assert.ok(bars[1].notes.filter(n=>n.beat===0).every(n=>n.tieIn));
  assert.ok(bars[2].notes.filter(n=>n.beat===0).every(n=>n.tieIn));
  assert.equal(bars[3].notes[0].tieIn,true);
  assert.ok(bars[4].notes.filter(n=>n.beat===2).every(n=>n.tieIn));
  const timeline=audioHarness().scoreTimeline(bars,[0,1,2,3,4]);
  assert.deepEqual(timeline.events.filter(n=>n.beat===3.5).map(n=>n.duration),[2.5,2.5,2.5]);
  // Starting at the tied-to bar still has a sustaining event available to the audio clock.
  assert.equal(timeline.events.filter(n=>n.beat<4&&n.beat+n.duration>4).length,3);
  const [boxes,text,paths,width]=fixture;
  const fresh=notation.readNotationMeasures(boxes,text,paths.filter(p=>!p.curved),width,4,'4/4');
  assert.ok(fresh[1].notes.every(n=>!n.tieIn),'equal pitches without a curve must be attacked again');
});
test('a mismatched neighbouring staff cannot supply a missing TAB duration',()=>{
  const [boxes,text,paths,width]=require('./fixtures/adult-tied-tab.json');
  const changed=text.filter(t=>!(t.text==='\ue0a3'&&t.x>120&&t.x<130&&t.y+t.height>630&&t.y+t.height<670));
  assert.ok(notation.readNotationMeasures([boxes[1]],changed,paths,width)[0].issue);
});
test('empty staves consume the printed meter, while unknown ink and incomplete notes still fail',()=>{
  for(const tab of [false,true]){
    const s=score(tab),empty=s.read(3);
    assert.equal(empty.issue,undefined);assert.deepEqual(empty.notes,[]);assert.deepEqual(empty.rests,[{beat:0,duration:3,x:.5}]);
    s.text.push(glyph(0xe083,40,110),glyph(0xe088,40,130));
    const threeEighths=s.read();assert.equal(threeEighths.beats,1.5);assert.equal(threeEighths.rests[0].duration,1.5);
    s.paths.push(rect(100,110,8,8));assert.ok(s.read().issue,'unrecognized drawn notation is not empty');
  }
  const unknown=score(true);unknown.text.push(glyph(0xe0ff,100,130));assert.ok(unknown.read().issue);
  const partial=score(true);partial.add(100);assert.ok(partial.read().issue);
  const noClef=score();noClef.text=[];noClef.add(100);assert.ok(noClef.read().issue);
});
test('audio advances silently through an empty bar and plays the next bar at its beat',async()=>{
  const blank=score(true).read(3),next=score(true);[70,160,250,340].forEach(x=>next.add(x));
  const h=audioHarness(),timeline=h.scoreTimeline([blank,next.read()],[0,1]),clock=new h.ScoreAudioClock();
  assert.deepEqual(timeline.starts,[0,3]);assert.equal(timeline.events[0].beat,3);
  await clock.play(timeline.events,0,7,120,1,0,'guitar',false,h.tick);assert.equal(h.sources.length,0);
  h.advance(1.25);assert.equal(h.sources.length,0);assert.ok(clock.beat>2);
  h.advance(1.5);assert.equal(h.sources.length,1);assert.ok(Math.abs(h.sources[0].at-1.53)<1e-8);
  h.advance(1.55);assert.ok(clock.beat>=3);assert.equal(h.ticks.at(-1)[1],false);
});

test('separated ledger lines do not turn a vocal staff into an extra guitar part',()=>{
  const vocal=score(),tab=score(true);
  const paths=[...vocal.paths,...tab.paths.map(p=>path(p.points.map(q=>[q.x,q.y+200]),p.filled,p.curved))];
  // Duplicated drawing operations must not inflate coverage either.
  for(let copy=0;copy<10;copy++)for(const x of [60,160,260,360])paths.push(path([[x,150],[x+20,150]]));
  assert.deepEqual(notation.notationStaves(paths,500).map(s=>s.lines.length),[5,6]);
  const bars=notation.readNotationMeasures([{pixelLeft:30,pixelRight:450,staffTop:100,staffBottom:350,spacing:10}],vocal.text,paths,500);
  assert.equal(bars[0].parts.length,1);assert.equal(bars[0].kind,'tab');assert.equal(bars[0].issue,undefined);
});
test('a guitar staff remains six strings when fret numbers split its lines into short segments',()=>{
  const paths=[];
  for(let row=0;row<6;row++)for(let x=0;x<500;x+=10)paths.push(path([[x,100+row*10],[x+3.5,100+row*10]]));
  const staves=notation.notationStaves(paths,500);
  assert.equal(staves.length,1);assert.deepEqual(staves[0].lines,[100,110,120,130,140,150]);
  const bar=notation.readNotationMeasures([{pixelLeft:30,pixelRight:450,staffTop:100,staffBottom:150,spacing:10}],[],paths,500)[0];
  assert.equal(bar.voice,'guitar');assert.equal(bar.parts.length,1);
});

test('short strokes beside a full staff line cannot turn five lines into a bass TAB',()=>{
  const s=score();s.paths.push(path([[200,109.7],[210,109.7]]));
  assert.deepEqual(notation.notationStaves(s.paths,500).map(s=>s.lines),[[100,110,120,130,140]]);
});

test('Adult bar 13 keeps its two-beat tied chord when the companion staff has a grace note',()=>{
  const bars=notation.readNotationMeasures(...require('./fixtures/adult-grace-tie.json'),4,'4/4');
  assert.ok(bars.every(b=>!b.issue));
  const b=bars[1];
  assert.deepEqual(b.notes.filter(n=>!n.grace).map(n=>[n.beat,n.duration,n.midi]),[[0,2,62],[0,2,59],[0,2,55],[2,.5,62],[2,.5,59],[2,.5,55],[2.5,.5,55],[3,.5,60],[3.5,.5,59]]);
  assert.ok(b.notes.filter(n=>n.beat===0||n.beat===2).every(n=>n.tieIn));
  assert.deepEqual(b.notes.filter(n=>n.grace).map(n=>[n.beat,n.midi]),[[3.42,58]]);
  assert.ok(b.notes.every(n=>!n.bend),'a curved tie must not bend the sustained pitch');
  const timeline=audioHarness().scoreTimeline(bars,[0,1,2]);
  assert.equal(timeline.events.filter(n=>n.beat===3.5&&n.duration===3).length,3);
  assert.equal(timeline.events.filter(n=>n.beat===4||n.beat===6).length,0,'the tied chord is sustained without reattacks');
});
test('curves need an explicit bend amount before changing TAB pitch',()=>{
  for(const amount of [null,'½','full']){
    const s=score(true);['4','6','8','9'].forEach((n,i)=>s.add(70+i*90,n));
    s.paths.push(path([[74,150],[80,140],[94,130],[104,130]],true,true));
    s.text.push({...glyph(0xe08a,40,120),fontFamily:'TEST+Maestro'});
    if(amount)s.text.push(glyph(amount,85,80,12,10));
    const r=s.read();assert.equal(r.issue,undefined);assert.equal(r.notes[0].bend,amount==='full'?2:amount?1:undefined);
  }
});

test('Adult bars 15 and 16 keep displaced chord heads on one beat and sustain the tied chord',()=>{
  const bars=notation.readNotationMeasures(...require('./fixtures/adult-grace-tie.json'),4,'4/4'),fifteen=bars[3],sixteen=bars[4];
  assert.equal(fifteen.issue,undefined);assert.equal(sixteen.issue,undefined);
  assert.deepEqual(fifteen.notes.map(n=>[n.beat,n.duration,n.midi]),[[0,2,57],[0,2,53],[0,2,48],[2.5,.5,50],[3,.5,51],[3.5,.5,64],[3.5,.5,62],[3.5,.5,56],[3.5,.5,52]]);
  assert.deepEqual(fifteen.rests.map(n=>[n.beat,n.duration]),[[2,.5]]);
  assert.deepEqual(sixteen.notes.map(n=>[n.beat,n.duration,n.midi]),[[0,1,64],[0,1,62],[0,1,56],[0,1,52],[1.5,.5,67],[1.5,.5,62],[1.5,.5,56],[1.5,.5,52],[2,2,67],[2,2,62],[2,2,56],[2,2,52]]);
  assert.deepEqual(sixteen.rests.map(n=>[n.beat,n.duration]),[[1,.5]]);
  const timeline=audioHarness().scoreTimeline([fifteen,sixteen],[0,1]);
  assert.equal(timeline.events.filter(n=>n.beat===3.5&&n.duration===1.5).length,4);
  assert.equal(timeline.events.filter(n=>n.beat===5.5&&n.duration===2.5).length,4);
});

test('Adult bar 32 reads its own triplet once and repeats the preceding chord on the three slashes',()=>{
  const [boxes,text,paths,width]=require('./fixtures/adult-tuplet.json');
  for(const labels of [text,[...text].reverse()]){
    const bars=notation.readNotationMeasures(boxes,labels,paths,width,4,'4/4'),bar=bars[1];
    assert.ok(bars.every(b=>!b.issue));
    assert.deepEqual(bar.rests.map(r=>[r.beat,r.duration]),[[1,.5]]);
    for(let i=0;i<3;i++){
      const notes=bar.notes.filter(n=>Math.abs(n.beat-(2+i/3))<1e-8);
      assert.deepEqual(notes.map(n=>n.midi).sort((a,b)=>a-b),[52,56,62,67]);
      assert.ok(notes.every(n=>Math.abs(n.duration-1/3)<1e-8));
    }
    const last=bar.notes.filter(n=>Math.abs(n.beat-3)<1e-8);
    assert.equal(last.length,4);assert.ok(last.every(n=>n.duration===1));
  }
});
test('a neighbouring staff triplet cannot supply a missing TAB triplet label',()=>{
  const [boxes,text,paths,width]=require('./fixtures/adult-tuplet.json');
  const missing=text.filter(t=>!(t.text==='3'&&t.y+t.height>1550));
  assert.ok(notation.readNotationMeasures(boxes,missing,paths,width,4,'4/4')[1].issue);
});

test('vertical chord dots count once, while horizontal double dots retain their full duration',()=>{
  const s=score();s.text.splice(0,s.text.length,glyph(0xe050,5,120),glyph(0xe0a3,70,120),glyph(0xe0a3,70,130),glyph(0xe1e7,84,115,3),glyph(0xe1e7,84,125,3),glyph(0xe1e7,84,135,3),glyph(0xe4e5,300,120));
  s.paths.push(path([[80,85],[80,130]]));
  const r=s.read();assert.equal(r.issue,undefined);assert.deepEqual(r.notes.map(n=>n.duration),[3,3]);
  const doubled=score();doubled.text.splice(0,doubled.text.length,glyph(0xe050,5,120),glyph(0xe0a3,70,120),glyph(0xe1e7,84,115,3),glyph(0xe1e7,90,115,3),glyph(0xe4e6,300,120));
  doubled.paths.push(path([[80,85],[80,120]]));assert.equal(doubled.read().notes[0].duration,3.5);
});
test('remaining Adult rhythm cases use explicit dots, bracketed tuplets and their matching standard staff',()=>{
  const bars=require('./fixtures/adult-rhythm-details.json').flatMap(p=>notation.readNotationMeasures(...p,4,'4/4'));
  assert.equal(bars.length,10);assert.ok(bars.every(b=>!b.issue),JSON.stringify(bars.map(b=>b.issue)));
  const [fiftySeven,eightyThree,eightyFive,ninetyFour,ninetySix,ninetyEight,ninetyNine,oneOhOne,oneOhTwo,oneOhFive]=bars;
  assert.deepEqual(fiftySeven.notes.filter(n=>n.beat===0).map(n=>n.duration),[3,3,3]);
  assert.deepEqual(fiftySeven.notes.slice(-2).map(n=>[n.beat,n.duration]),[[3,.5],[3.5,.5]]);
  assert.equal(eightyFive.notes[0].duration,2);
  assert.ok(Math.abs(eightyThree.notes[0].duration-1/3)<1e-8);assert.ok(Math.abs(eightyThree.notes[1].duration-2/3)<1e-8);
  assert.ok(ninetyFour.parts[1].rests.some(r=>Math.abs(r.duration-1/3)<1e-8));
  const lastPart=ninetySix.parts[1];assert.ok([...lastPart.notes,...lastPart.rests].every(n=>Math.abs(n.duration-1/3)<1e-8));
  assert.equal(ninetyEight.parts[1].notes[0].duration,1.5);assert.ok(ninetyEight.parts[1].rests.some(r=>Math.abs(r.duration-1/3)<1e-8));
  assert.ok(ninetyNine.parts[1].notes.every(n=>n.midi===83),'triplet numeral 3 is not a low-string fret');
  assert.equal(oneOhOne.parts[1].notes[0].duration,2);assert.equal(oneOhFive.parts[1].notes[0].duration,2);assert.equal(oneOhFive.parts[1].rests[0].duration,2);
  assert.ok(oneOhTwo.parts[1].notes.length>0);
});

test('Summer reads large frets, muted notes, rhythmic slashes and the two-bar repeat without silent placeholders',()=>{
  const fixture=require('./fixtures/summer-notation.json');
  const decode=pages=>{let previous=[];return pages.flatMap(p=>{const bars=notation.readNotationMeasures(...p,4,'4/4',previous);previous=[...previous,...bars].slice(-2);return bars;});};
  const opening=decode(fixture.opening);
  assert.equal(opening.length,17);assert.ok(opening.every(b=>!b.issue&&b.parts.length===2));
  const notes=bar=>bar.parts[0].notes.map(n=>[n.beat,n.duration,n.midi,!!n.muted,!!n.tieIn]);
  assert.deepEqual(opening[0].parts[0].notes.map(n=>n.midi),[48,50,54,50,54,50,48,50]);
  assert.equal(opening[1].parts[0].notes.filter(n=>n.muted).length,2);
  for(const [copy,source]of [[2,0],[3,1],[4,2],[5,3],[11,9],[12,10],[13,11],[14,12]])assert.deepEqual(notes(opening[copy]),notes(opening[source]));
  assert.equal(opening[9].parts[1].notes.length,32);assert.deepEqual(opening[10].parts[1].notes.map(n=>[n.beat,n.duration,n.midi]),opening[9].parts[1].notes.map(n=>[n.beat,n.duration,n.midi]));
  const chord=opening[15].parts[1].notes;
  assert.ok(chord.every(n=>n.duration===.5));assert.equal(chord.filter(n=>n.midi===43).length,8);assert.equal(chord.filter(n=>n.muted).length,8);
  const short=decode([fixture.shortStems]);assert.ok(short.every(b=>!b.issue));
  assert.deepEqual([...new Map(short[0].parts[1].notes.map(n=>[n.beat,n.duration]))],[[0,1],[1,.5],[1.5,.5],[2,1],[3,.5],[3.5,.5]]);
  const across=decode(fixture.pageRepeat);assert.ok(across.every(b=>!b.issue));assert.deepEqual(notes(across[4]),notes(across[2]));assert.deepEqual(notes(across[5]),notes(across[3]));
  const withoutHistory=notation.readNotationMeasures(...fixture.pageRepeat[1],4,'4/4');assert.ok(withoutHistory[0].issue,'a repeat must not invent its missing source');
  const rest=decode([fixture.halfRest])[3];assert.equal(rest.issue,undefined);assert.deepEqual(rest.parts[0].rests.map(r=>[r.beat,r.duration]),[[2,2]]);
});

test('wide TAB spacing keeps normal frets rhythmic and identifies actual reduced-size grace notes',()=>{
  const [page]=require('./fixtures/magic-carpet-notation.json');
  const bars=notation.readNotationMeasures(...page);
  assert.equal(bars.length,9);assert.ok(bars.every(b=>!b.issue&&b.parts.length===2));
  assert.ok(bars[1].notes.every(n=>!n.grace));
  const rhythm=part=>[...new Map(part.notes.filter(n=>!n.grace).map(n=>[n.beat,n.duration]))];
  assert.deepEqual(rhythm(bars[1].parts[0]),Array.from({length:8},(_,i)=>[i/2,.5]));
  assert.deepEqual(rhythm(bars[2].parts[0]),[[0,.5],[.5,.5],[1,.5],[1.5,.5],[2,.5],[2.5,.5],[3,1]],'the short stem at beat 3 is a quarter note');
  const grace=bars[2].parts[1].notes.filter(n=>n.grace);
  assert.equal(grace.length,1);assert.equal(grace[0].beat,1.92);assert.equal(grace[0].duration,.05);
});

test('Maestro private-use two-bar repeats replay both guitars rather than becoming silent measures',()=>{
  const [page]=require('./fixtures/magic-carpet-notation.json');
  const bars=notation.readNotationMeasures(...page);
  const notes=bar=>bar.parts.map(p=>p.notes.map(n=>[n.beat,n.duration,n.midi,!!n.tieIn,!!n.grace]));
  for(const [copy,source] of [[3,1],[4,2],[5,3],[6,4]])assert.deepEqual(notes(bars[copy]),notes(bars[source]));
  const missing=notation.readNotationMeasures([page[0][3]],...page.slice(1));
  assert.ok(missing[0].issue,'a repeat without its source must not turn into a rest');
});

test('explicit half-step-down tuning changes TAB pitches and persists across page boundaries',()=>{
  const [page,nextPage]=require('./fixtures/magic-carpet-notation.json');
  const standard=[page[0],page[1].filter(t=>!t.text.includes('Half Step Down Tuning')),...page.slice(2)];
  const normal=notation.readNotationMeasures(...standard), lowered=notation.readNotationMeasures(...page);
  for(let i=0;i<lowered.length;i++){
    assert.equal(lowered[i].tuningOffset,-1);
    assert.deepEqual(lowered[i].notes.map(n=>n.midi),normal[i].notes.map(n=>n.midi-1));
    assert.deepEqual(lowered[i].notes.map(n=>[n.beat,n.duration]),normal[i].notes.map(n=>[n.beat,n.duration]));
  }
  const next=notation.readNotationMeasures(...nextPage,4,'4/4',lowered.slice(-2));
  const normalNext=notation.readNotationMeasures(...nextPage,4,'4/4',normal.slice(-2));
  assert.ok(next.every(b=>!b.issue&&b.tuningOffset===-1));assert.ok(next[0].notes.length>0);
  assert.deepEqual(next[0].notes.map(n=>n.midi),normalNext[0].notes.map(n=>n.midi-1));
  assert.equal(notation.readNotationMeasures(...standard)[0].tuningOffset,undefined,'a new score does not inherit tuning');
});
