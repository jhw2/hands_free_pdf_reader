"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { resolveMeasureLoop, type MeasureLoop } from "../../lib/score-loop";
import { startCountIn, stopCountIn } from "./count-in";
import type { NotationMeasure } from "./notation";
import { ScoreAudioClock, scoreTimeline, selectScorePart, type Voice } from "./score-audio";

export function useScoreAudio(sourceMeasures: NotationMeasure[], order: number[], bpm: number, count: number, active: boolean, onError: (error: string)=>void) {
  const [part,setPart]=useState<number|null>(null);
  const measures=useMemo(()=>selectScorePart(sourceMeasures,part),[sourceMeasures,part]);
  const partCount=sourceMeasures.reduce((count,m)=>Math.max(count,m.parts?.length ?? 1),0);
  const guitarParts=sourceMeasures.length>0 && sourceMeasures.every(m=>(m.parts ?? [m]).every(p=>p.kind==="tab" && p.voice!=="bass"));
  const timeline=useMemo(()=>scoreTimeline(measures,order),[measures,order]);
  const clock=useRef<ScoreAudioClock | null>(null);
  const position=useRef(0), running=useRef(false), request=useRef(0);
  const [beat,setBeat]=useState(0), [playing,setPlaying]=useState(false), [countdown,setCountdown]=useState<number|null>(null);
  const [rate,setRate]=useState(1), [voice,setVoice]=useState<Voice>("auto"), [metronome,setMetronome]=useState(false);
  const [loop,setLoop]=useState<MeasureLoop|null>(null), [repeat,setRepeat]=useState(false);
  const latest=useRef({timeline,measures,order,bpm,count,rate,voice,metronome,loop,repeat,active,onError});
  latest.current={timeline,measures,order,bpm,count,rate,voice,metronome,loop,repeat,active,onError};
  const stop=()=>{request.current++;if(clock.current && running.current)position.current=clock.current.beat;if(running.current)stopCountIn();running.current=false;clock.current?.stop();setPlaying(false);setCountdown(null);};
  const play=(from=position.current, countIn=true, continueAt?:number)=>{
    stop();const generation=request.current,c=latest.current;if(!c.active || !c.timeline.starts.length)return;
    if(from>=c.timeline.beats)from=c.loop ? c.timeline.starts[c.loop.startStep] : 0;
    const step=Math.max(0,c.timeline.starts.findLastIndex(start=>start<=from+.0001));
    const bar=c.measures[c.order[step]];
    if(!bar || bar.issue){c.onError(bar?.issue ?? "악보 소리를 읽지 못했어요.");return;}
    let stopStep=c.loop ? c.loop.endStep+1 : c.order.length;
    const invalid=c.order.findIndex((m,i)=>i>=step && i<stopStep && (!c.measures[m] || c.measures[m].issue));
    if(invalid>=0)stopStep=invalid;
    const end=c.timeline.starts[stopStep] ?? c.timeline.beats;
    position.current=from;setBeat(from);running.current=true;setPlaying(true);c.onError("");
    clock.current ??= new ScoreAudioClock();
    const delay=countIn ? c.count : 0;
    if(delay)startCountIn(delay);setCountdown(delay ? 1 : null);
    void clock.current.play(c.timeline.events,from,end,c.bpm,c.rate,delay,c.voice,c.metronome,(next,ended,nextStart)=>{
      if(!running.current || generation!==request.current)return;
      position.current=next;setBeat(next);setCountdown(clock.current!.remainingCount ? Math.min(delay, delay + 1 - clock.current!.remainingCount) : null);
      if(!ended)return;
      running.current=false;setPlaying(false);setCountdown(null);
      if(invalid>=0){c.onError(c.measures[c.order[invalid]]?.issue ?? "악보 소리를 읽지 못했어요.");return;}
      const current=latest.current;
      if(current.active && (current.loop || current.repeat))play(current.loop ? current.timeline.starts[current.loop.startStep] : 0,false,nextStart);
    },continueAt).catch(()=>{if(generation!==request.current)return;stop();latest.current.onError("악보 소리를 재생하지 못했어요. 재생 버튼을 다시 눌러 주세요.");});
  };
  const select=(index:number,autoplay=true)=>{
    stop();const c=latest.current;
    const step=c.order.indexOf(index);
    if(step<0){if(autoplay)c.onError("선택한 마디가 재생 순서에 없어요. 반복 설정을 확인해 주세요.");return;}
    const target=c.timeline.starts[step] ?? 0;
    if(c.loop && (step<c.loop.startStep || step>c.loop.endStep)){setLoop(null);latest.current.loop=null;}
    position.current=target;setBeat(target);if(autoplay)play(target);
  };
  const toggle=()=>{if(running.current)stop();else play(position.current);};
  const applyLoop=(start:number,end:number)=>{
    const c=latest.current, next=resolveMeasureLoop(c.order,start,end);
    if(!next || c.order.slice(next.startStep,next.endStep+1).some(m=>!c.measures[m] || c.measures[m].issue))return false;
    latest.current.loop=next;latest.current.repeat=false;setLoop(next);setRepeat(false);play(c.timeline.starts[next.startStep]);return true;
  };
  const changePart=(next:number|null)=>{
    if(next===part || next!==null && (!Number.isInteger(next) || next<0 || next>=partCount))return;
    const resume=running.current;stop();const c=latest.current;
    const nextMeasures=selectScorePart(sourceMeasures,next), nextTimeline=scoreTimeline(nextMeasures,c.order);
    const step=Math.max(0,c.timeline.starts.findLastIndex(start=>start<=position.current+.0001));
    const local=Math.max(0,position.current-(c.timeline.starts[step]??0));
    position.current=(nextTimeline.starts[step]??0)+Math.min(local,nextMeasures[c.order[step]]?.beats??0);
    c.measures=nextMeasures;c.timeline=nextTimeline;c.onError("");
    if(c.loop && c.order.slice(c.loop.startStep,c.loop.endStep+1).some(m=>!nextMeasures[m] || nextMeasures[m].issue)){c.loop=null;setLoop(null);}
    setPart(next);setBeat(position.current);
    if(resume)play(position.current,false);
  };
  const changeRate=(value:number)=>{if(!Number.isFinite(value)||value<.25||value>1)return;const resume=running.current;stop();setRate(value);latest.current.rate=value;if(resume)play(position.current,false);};
  useEffect(()=>{if(!active)stop();},[active]);
  useEffect(()=>{stop();position.current=0;latest.current.loop=null;setBeat(0);setLoop(null);},[sourceMeasures,order]);
  useEffect(()=>{setPart(null);if(latest.current.active)latest.current.onError("");},[sourceMeasures]);
  useEffect(()=>{if(running.current){stop();play(position.current,false);}},[bpm,voice,metronome]);
  useEffect(()=>()=>{running.current=false;clock.current?.dispose();stopCountIn();},[]);
  useEffect(()=>{
    if(!active)return;
    const key=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
      if(event.target instanceof HTMLElement && (event.target.isContentEditable||event.target.closest('input,textarea,select,a,summary,[role="dialog"],button:not([data-analytics-click="score_measure_click"])')))return;
      if(event.key!==" " && event.key!=="ArrowLeft" && event.key!=="ArrowRight")return;
      event.preventDefault();if(event.key===" "){if(!event.repeat)toggle();return;}
      const resume=running.current;stop();const c=latest.current;
      const target=Math.max(0,Math.min(c.timeline.beats,position.current+(event.key==="ArrowRight" ? 10 : -10)*c.bpm/60));
      if(c.loop && (target<c.timeline.starts[c.loop.startStep]||target>=(c.timeline.starts[c.loop.endStep+1]??c.timeline.beats))){setLoop(null);latest.current.loop=null;}
      position.current=target;setBeat(target);if(resume && (target<c.timeline.beats || c.repeat))play(target,false);
    };
    window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[active]);
  const loopMeasures=useMemo(()=>new Set(loop ? order.slice(loop.startStep,loop.endStep+1) : []),[order,loop]);
  const step=Math.max(0,timeline.starts.findLastIndex(start=>start<=beat+.0001));
  const measure=order[step] ?? 0;
  const localBeat=beat-(timeline.starts[step]??0);
  const note=[...(measures[measure]?.notes??[]),...(measures[measure]?.rests??[])].sort((a,b)=>a.beat-b.beat).findLast(n=>n.beat<=localBeat+.01);
  return {measures,part,partCount,guitarParts,changePart,playing,beat,step,measure,note,countdown,rate,voice,metronome,loop,loopMeasures,repeat,totalBeats:timeline.beats,select,toggle,stop,applyLoop,changeRate,setVoice,setMetronome,
    clearLoop:()=>{const resume=running.current;stop();setLoop(null);latest.current.loop=null;if(resume)play(position.current,false);},
    toggleRepeat:()=>{const next=!latest.current.repeat;setRepeat(next);latest.current.repeat=next;if(next && latest.current.loop){const resume=running.current;stop();setLoop(null);latest.current.loop=null;if(resume)play(position.current,false);}}};
}
