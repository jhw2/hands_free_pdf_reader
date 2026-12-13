import type { NotationMeasure, ScoreNote } from "./notation";

export type Voice = "auto" | "guitar" | "bass" | "piano";
export type AudioEvent = ScoreNote & { step: number; measure: number; kind: NotationMeasure["kind"]; voice?: Voice };
export function selectScorePart(measures: NotationMeasure[], part: number | null): NotationMeasure[] {
  if(part===null)return measures;
  return measures.map(measure=>{
    const selected=Number.isInteger(part) && part>=0 ? measure.parts?.[part] ?? (!measure.parts && part===0 ? measure : undefined) : undefined;
    if(!selected)return {kind:"unknown",beats:measure.beats,meter:measure.meter,notes:[],issue:"이 마디에서 선택한 파트를 찾지 못했어요."};
    return {...selected,notes:selected.notes.map(note=>({...note,part,voice:note.voice ?? selected.voice}))};
  });
}

export function scoreTimeline(measures: NotationMeasure[], order: number[]) {
  let beat = 0;
  const starts: number[] = [], events: AudioEvent[] = [];
  for (const [step,measure] of order.entries()) {
    starts.push(beat);
    const bar = measures[measure];
    if (bar && !bar.issue) for(const note of bar.notes){
      const onset=beat+note.beat;
      const previous=note.tieIn ? events.findLast(e=>e.midi===note.midi && e.part===note.part && e.string===note.string && Math.abs(e.beat+e.duration-onset)<.001) : undefined;
      if(previous)previous.duration+=note.duration;
      else events.push({...note, beat:onset, step, measure, kind:bar.kind, voice:note.voice ?? bar.voice});
    }
    beat += bar?.beats ?? 4;
  }
  return { starts, events:events.sort((a,b)=>a.beat-b.beat), beats:beat };
}

export function soundNote(context: BaseAudioContext, output: AudioNode, midi: number, seconds: number, when: number, voice: Voice, drum: boolean, bend = 0, muted = false, harmonic = false): AudioScheduledSourceNode[] {
  const gain = context.createGain(); gain.connect(output);
  const frequency = 440*2**((midi-69)/12);
  const duration = muted ? .06 : drum ? (midi===49 ? .7 : midi===46 || midi===51 ? .35 : .15) : Math.max(.04,seconds);
  gain.gain.setValueAtTime(0,when); gain.gain.linearRampToValueAtTime(drum ? .35 : .22,when+.003);
  gain.gain.exponentialRampToValueAtTime(.001,when+duration);
  const nodes: AudioScheduledSourceNode[] = [];
  if (muted || drum && [38,42,46,49,51].includes(midi)) {
    const buffer = context.createBuffer(1,Math.ceil(context.sampleRate*duration),context.sampleRate), data=buffer.getChannelData(0);
    for (let i=0;i<data.length;i++) data[i]=Math.random()*2-1;
    const source=context.createBufferSource(), filter=context.createBiquadFilter();
    source.buffer=buffer; filter.type=muted ? "bandpass" : "highpass"; filter.frequency.value=muted ? 700 : midi===38 ? 1200 : 6500;
    source.connect(filter); filter.connect(gain); source.start(when); source.stop(when+duration); nodes.push(source);
  }
  if (!muted && !drum && voice!=="piano" && !harmonic) {
    // A plucked delay line gives guitar/bass attacks without downloading third-party samples.
    const length=Math.ceil(context.sampleRate*duration), period=Math.max(2,Math.round(context.sampleRate/frequency));
    const buffer=context.createBuffer(1,length,context.sampleRate), data=buffer.getChannelData(0);
    for(let i=0;i<Math.min(period,length);i++) data[i]=Math.random()*2-1;
    for(let i=period;i<length;i++) data[i]=(voice==="bass" ? .4995 : .498)*(data[i-period]+data[i-period+1]);
    const source=context.createBufferSource();source.buffer=buffer;source.connect(gain);source.playbackRate.setValueAtTime(1,when);
    if(bend)source.playbackRate.exponentialRampToValueAtTime(2**(bend/12),when+duration*.5);
    source.start(when);source.stop(when+duration);nodes.push(source);
  } else if (!muted && (!drum || ![42,46,49,51].includes(midi))) {
    const source=context.createOscillator();source.type=drum || harmonic ? "sine" : "triangle";
    const pitch=drum ? midi===36 ? 110 : midi===38 ? 180 : 150+(midi-45)*30 : frequency;
    source.frequency.setValueAtTime(pitch,when);
    if(drum) source.frequency.exponentialRampToValueAtTime(midi===36 ? 42 : pitch*.55,when+duration);
    else if(bend) source.frequency.exponentialRampToValueAtTime(pitch*2**(bend/12),when+duration*.5);
    source.connect(gain);source.start(when);source.stop(when+duration);nodes.push(source);
  }
  let remaining=nodes.length;
  for(const node of nodes) node.onended=()=>{node.disconnect();if(--remaining===0)gain.disconnect();};
  return nodes;
}

export class ScoreAudioClock {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private started = 0;
  private origin = 0;
  private secondsPerBeat = .5;
  private timer: ReturnType<typeof setInterval> | null = null;
  private generation = 0;
  get beat() { return this.origin + Math.max(0,(this.context?.currentTime ?? 0)-this.started)/this.secondsPerBeat; }
  get remainingCount() { return Math.max(0,Math.ceil(this.started-.03-(this.context?.currentTime ?? 0))); }
  stop() {
    this.generation++;
    if(this.timer!==null) clearInterval(this.timer);
    this.timer=null;
    for(const source of this.sources)try{source.stop();}catch{/* Already ended. */}
    this.sources=[];
  }
  async play(events: AudioEvent[], start: number, end: number, bpm: number, rate: number, count: number, voice: Voice, metronome: boolean, tick: (beat: number, ended: boolean, nextStart?: number)=>void, continueAt?: number) {
    this.stop();const generation=this.generation;
    this.context ??= new AudioContext();
    const context=this.context;
    try { await context.resume(); } catch(error) { if(generation!==this.generation)return;throw error; }
    if(generation!==this.generation)return;
    if(context.state!=="running")throw new Error("audio-unavailable");
    this.output ??= context.createGain();this.output.disconnect();this.output.connect(context.destination);this.output.gain.value=.65;
    this.origin=start;this.secondsPerBeat=60/bpm/rate;this.started=continueAt ?? context.currentTime+count+.03;
    let cursor=0, click=Math.ceil(start);
    const pending=events.filter(e=>e.beat+e.duration>start && e.beat<end);
    const pump=()=>{
      const now=context.currentTime, until=now+.12;
      this.sources=this.sources.filter(source=>!(source as AudioScheduledSourceNode & { finished?:boolean }).finished);
      while(cursor<pending.length) {
        const e=pending[cursor], onset=Math.max(start,e.beat), at=this.started+(onset-start)*this.secondsPerBeat;
        if(at>until)break;
        cursor++;
        if(at<now-.08)continue;
        const duration=(Math.min(end,e.beat+e.duration)-onset)*this.secondsPerBeat;
        const nodes=soundNote(context,this.output!,e.midi,duration,Math.max(now,at),voice==="auto" ? e.voice ?? (e.kind==="tab" ? "guitar" : "piano") : voice,e.kind==="drums",e.bend,e.muted,e.harmonic);
        for(const node of nodes){const ended=node.onended;node.onended=event=>{(node as AudioScheduledSourceNode & {finished?:boolean}).finished=true;ended?.call(node,event);};}
        this.sources.push(...nodes);
      }
      while(metronome && click<end && this.started+(click-start)*this.secondsPerBeat<=until){
        const at=this.started+(click-start)*this.secondsPerBeat;
        if(at>=now-.08){
          const nodes=soundNote(context,this.output!,42,.04,Math.max(now,at),"auto",true);
          for(const node of nodes){const ended=node.onended;node.onended=event=>{(node as AudioScheduledSourceNode & {finished?:boolean}).finished=true;ended?.call(node,event);};}
          this.sources.push(...nodes);
        }
        click++;
      }
      const beat=this.beat;
      if(beat>=end){const nextStart=this.started+(end-start)*this.secondsPerBeat;this.stop();tick(end,true,nextStart);}
      else tick(beat,false);
    };
    pump();if(generation===this.generation)this.timer=setInterval(pump,25);
  }
  dispose(){this.stop();void this.context?.close();this.context=null;this.output=null;}
}
