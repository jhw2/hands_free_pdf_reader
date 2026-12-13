const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),ts=require('typescript');
const source=ts.createSourceFile('page.tsx',fs.readFileSync('app/score-sync/page.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let restore,switchMode;
function visit(n){
  if(ts.isVariableDeclaration(n)&&n.name.getText(source)==='switchMode')switchMode=n.initializer.getText(source);
  if(ts.isCallExpression(n)&&n.expression.getText(source)==='useEffect'&&n.arguments[0]?.getText(source).includes('getItem("score-sync:practice-mode")'))restore=n.arguments[0].getText(source);
  ts.forEachChild(n,visit);
}visit(source);
function bind(fn,env){const js=ts.transpileModule(`const run=${fn}`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;return new Function(...Object.keys(env),js+';return run;')(...Object.values(env));}
function harness(saved,blocked=false){
  let mode='youtube',stopCount=0;const storage=new Map(saved==null?[]:[['score-sync:practice-mode',saved]]);
  const env={window:{get localStorage(){if(blocked)throw Error('storage blocked');return {getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};}},modeRef:{current:mode},setMode:value=>{mode=value;},mode,activeIndex:0,cancelCountdown(){},desiredPlayingRef:{current:false},scoreAudio:{stop(){stopCount++;},select(){}},playerRef:{current:null},playerReadyRef:{current:false},setPlaying(){},setError(){},offset:0,playbackOrder:[0],bpm:120,beatsPerMeasure:4,setTime(){},lastSelectedTargetRef:{current:0}};
  return {storage,env,restore:()=>bind(restore,env)(),choose(next){env.mode=mode;bind(switchMode,env)(next);},get mode(){return mode;},get stopCount(){return stopCount;}};
}
test('the last selected mode is restored after a fresh mount in either direction',()=>{
  const first=harness();first.restore();assert.equal(first.mode,'youtube');
  first.choose('score');assert.equal(first.storage.get('score-sync:practice-mode'),'score');assert.equal(first.env.modeRef.current,'score');
  const reload=harness(first.storage.get('score-sync:practice-mode'));reload.restore();assert.equal(reload.mode,'score');assert.equal(reload.stopCount,0);
  reload.choose('youtube');const next=harness(reload.storage.get('score-sync:practice-mode'));next.restore();assert.equal(next.mode,'youtube');
});
test('absent and invalid preferences keep the default mode',()=>{
  for(const saved of [null,'','invalid','{"mode":"score"}']){const h=harness(saved);h.restore();assert.equal(h.mode,'youtube');assert.equal(h.env.modeRef.current,'youtube');}
});
test('blocked storage does not prevent mode changes',()=>{
  const h=harness(null,true);assert.doesNotThrow(()=>h.restore());assert.doesNotThrow(()=>h.choose('score'));assert.equal(h.mode,'score');assert.equal(h.env.modeRef.current,'score');
});
test('reselecting the current mode saves it without interrupting playback',()=>{
  const h=harness();h.choose('youtube');assert.equal(h.storage.get('score-sync:practice-mode'),'youtube');assert.equal(h.stopCount,0);
});
