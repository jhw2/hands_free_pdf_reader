import type { PDFPageProxy } from "pdfjs-dist";

export type ScoreNote = { beat: number; duration: number; midi: number; x: number; tieIn?: boolean; bend?: number; muted?: boolean; grace?: boolean; harmonic?: boolean; part?: number; string?: number; voice?: "guitar" | "bass"; notatedBeat?: number };
export type NotationMeasure = { kind: "drums" | "tab" | "pitched" | "unknown"; beats: number; meter?: string; tuningOffset?: number; inferredRhythm?: boolean; parts?: NotationMeasure[]; notes: ScoreNote[]; rests?: {beat:number;duration:number;x:number}[]; voice?: "guitar" | "bass"; issue?: string };
export type NotationText = { text: string; x: number; y: number; width: number; height: number; fontFamily?: string };
type Point = { x: number; y: number };
export type NotationPath = { points: Point[]; curved: boolean; filled: boolean; left: number; right: number; top: number; bottom: number };
type Box = { pixelLeft: number; pixelRight: number; staffTop: number; staffBottom: number; spacing: number };
type Staff = { lines: number[]; spacing: number; left: number; right: number };

// Legacy Finale PDFs use Maestro's character encoding rather than SMuFL.
const maestroGlyphs: Record<string, number> = { "&":0xe050,"?":0xe062,"/":0xe069,"c":0xe08a,"C":0xe08b,"#":0xe262,"n":0xe261,"b":0xe260,
  "∑":0xe4e3,"Ó":0xe4e4,"\uf0ee":0xe4e4,"Œ":0xe4e5,"‰":0xe4e6,"≈":0xe4e7,"œ":0xe0a4,"˙":0xe0a3,"w":0xe0a2,"¿":0xe0a9,"\uf0c0":0xe0a9,"Û":0xf0f3,".":0xe1e7,"j":0xe240,"J":0xe241 };
export const isLegacyMaestro = (font = "") => /(?:^|\+)Maestro(?:Wide)?$/.test(font);

export function readNotationGlyphs(operators: Awaited<ReturnType<PDFPageProxy["getOperatorList"]>>, viewport: number[], pdfjs: Pick<typeof import("pdfjs-dist"), "OPS" | "Util">, fonts: Record<string,string> = {}): NotationText[] {
  const {OPS,Util}=pdfjs;const result:NotationText[]=[];let matrix=[...viewport], text=[1,0,0,1,0,0], line=[...text], size=1, scale=1, charSpace=0, wordSpace=0, rise=0, leading=0, font="";
  const stack:number[][]=[];
  for(let i=0;i<operators.fnArray.length;i++){
    const op=operators.fnArray[i],a=operators.argsArray[i];
    if(op===OPS.save||op===OPS.paintFormXObjectBegin||op===OPS.beginGroup){stack.push([...matrix]);if(op===OPS.paintFormXObjectBegin&&a[0])matrix=Util.transform(matrix,a[0]);}
    else if(op===OPS.restore||op===OPS.paintFormXObjectEnd||op===OPS.endGroup)matrix=stack.pop()??matrix;
    else if(op===OPS.transform)matrix=Util.transform(matrix,a);
    else if(op===OPS.beginText){text=[1,0,0,1,0,0];line=[...text];}
    else if(op===OPS.setFont){size=a[1];font=fonts[a[0]] ?? "";}
    else if(op===OPS.setHScale)scale=a[0]/100;
    else if(op===OPS.setCharSpacing)charSpace=a[0];
    else if(op===OPS.setWordSpacing)wordSpace=a[0];
    else if(op===OPS.setTextRise)rise=a[0];
    else if(op===OPS.setLeading)leading=a[0];
    else if(op===OPS.nextLine){line[4]-=leading*line[2];line[5]-=leading*line[3];text=[...line];}
    else if(op===OPS.setTextMatrix){text=Array.from(a.length===1 && a[0]?.length===6 ? a[0] : a);line=[...text];}
    else if(op===OPS.moveText || op===OPS.setLeadingMoveText){if(op===OPS.setLeadingMoveText)leading=-a[1];line[4]+=a[0]*line[0]+a[1]*line[2];line[5]+=a[0]*line[1]+a[1]*line[3];text=[...line];}
    else if(op===OPS.showText){
      let word: NotationText | undefined;
      const flush = () => {
        if(word && /^(?:\(?\d{1,2}\)?|[xX]|<\d{1,2}>)$/.test(word.text))result.push(word);
        word=undefined;
      };
      for(const glyph of a[0]){
        if(typeof glyph==='number'){const advance=-glyph*size/1000*scale;text[4]+=advance*text[0];text[5]+=advance*text[1];continue;}
        const advance=(glyph.width*size/1000+charSpace+(glyph.isSpace?wordSpace:0))*scale;
        const legacy=isLegacyMaestro(font);
        const code=legacy ? maestroGlyphs[glyph.unicode] ?? (/^\d$/.test(glyph.unicode) ? 0xe080+Number(glyph.unicode) : glyph.unicode?.codePointAt(0)) : glyph.unicode?.codePointAt(0);
        const m=Util.transform(matrix,text), height=Math.hypot(m[2],m[3])*Math.abs(size);
        const item={text:glyph.unicode ?? "",x:m[4]+m[2]*rise,y:m[5]+m[3]*rise-height,height,fontFamily:font || undefined,width:Math.abs(glyph.width*size/1000*scale)*Math.hypot(m[0],m[1])};
        if(legacy || code>=0xe000 && code<=0xf8ff){
          flush();result.push({...item,text:String.fromCodePoint(code),fontFamily:legacy ? font : "SMuFL"});
        } else if(!item.text.trim())flush();
        else {
          if(item.text==="<")flush();
          // Preserve multi-digit frets, but split positioned notes that PDF text extraction joins.
          if(word && (item.x-word.x-word.width>height*.35 || Math.abs(item.y-word.y)>height*.2))flush();
          if(word){word.text+=item.text;word.width=item.x+item.width-word.x;}
          else word={...item};
          if(item.text===">")flush();
        }
        text[4]+=advance*text[0];text[5]+=advance*text[1];
      }
      flush();
    }
  }
  return result;
}

// Decode before PDF.js render replaces the numeric paths with Path2D objects.
export function readNotationPaths(operators: Awaited<ReturnType<PDFPageProxy["getOperatorList"]>>, viewport: number[], pdfjs: Pick<typeof import("pdfjs-dist"), "OPS" | "Util">): NotationPath[] {
  const { OPS, Util } = pdfjs;
  let matrix = [...viewport];
  const stack: number[][] = [], result: NotationPath[] = [];
  for (let i = 0; i < operators.fnArray.length; i++) {
    const op = operators.fnArray[i], args = operators.argsArray[i];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin || op === OPS.beginGroup) {
      stack.push([...matrix]);
      if (op === OPS.paintFormXObjectBegin && args[0]) matrix = Util.transform(matrix, args[0]);
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd || op === OPS.endGroup) matrix = stack.pop() ?? matrix;
    else if (op === OPS.transform) matrix = Util.transform(matrix, args);
    else if (op === OPS.constructPath && [OPS.stroke, OPS.fill, OPS.eoFill].includes(args[0])) {
      for (const data of args[1] ?? []) {
        if (!data || typeof data.length !== "number") continue;
        let points: Point[] = [], curved = false;
        const flush = () => {
          if (points.length >= 2) result.push({ points, curved, filled: args[0] !== OPS.stroke,
            left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)),
            top: Math.min(...points.map(p => p.y)), bottom: Math.max(...points.map(p => p.y)) });
          points = []; curved = false;
        };
        for (let j = 0; j < data.length;) {
          const command = data[j++];
          if (command === 0) flush();
          if (command === 4) continue;
          const count = command === 2 ? 3 : command === 3 ? 2 : 1;
          if (command === 2 || command === 3) curved = true;
          for (let k = 0; k < count; k++) {
            const x = data[j++], y = data[j++];
            points.push({ x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] });
          }
        }
        flush();
      }
    }
  }
  return result;
}

export function notationStaves(paths: NotationPath[], width: number): Staff[] {
  const rows: { y: number; left: number; right: number }[] = [];
  for (const p of paths) {
    if (!p.curved && p.bottom - p.top < 1.5 && p.right - p.left > width * .001) rows.push({ y: (p.top + p.bottom) / 2, left: p.left, right: p.right });
  }
  const merged: (typeof rows[number] & {segments: [number,number][]})[] = [];
  for (const r of rows.sort((a,b)=>a.y-b.y)) {
    const last = merged.at(-1);
    if (last && Math.abs(last.y-r.y)<1.5) {
      // Short rest/ledger strokes near a staff line must not move its vertical position.
      if(r.right-r.left>Math.max(...last.segments.map(([left,right])=>right-left)))last.y=r.y;
      last.left = Math.min(last.left,r.left); last.right = Math.max(last.right,r.right); last.segments.push([r.left,r.right]);
    }
    else merged.push({...r,segments:[[r.left,r.right]]});
  }
  const unique = merged.filter(r=>{
    // Scattered ledger lines must not become a sixth staff line by spanning their empty gaps.
    let covered=0, end=-Infinity;
    for(const [left,right] of r.segments.sort((a,b)=>a[0]-b[0])){
      covered+=Math.max(0,right-Math.max(left,end));end=Math.max(end,right);
    }
    return covered>width*.3;
  });
  const staves: Staff[] = [];
  for (let i = 0; i < unique.length - 3;) {
    const spacing = unique[i+1].y - unique[i].y;
    let n = 2;
    while (n < 6 && unique[i+n] && Math.abs(unique[i+n].y - unique[i].y - n*spacing) < Math.max(.8,spacing*.08)) n++;
    if (n < 4 || spacing < 3 || spacing > width*.025) { i++; continue; }
    const slice = unique.slice(i,i+n);
    staves.push({ lines: slice.map(r=>r.y), spacing, left: Math.max(...slice.map(r=>r.left)), right: Math.min(...slice.map(r=>r.right)) });
    i += n;
  }
  return staves;
}

const noteheads = new Map([[0xe0a2,4],[0xe0a3,2],[0xe0a4,1],[0xe0a7,4],[0xe0a8,2],[0xe0a9,1],[0xe0b3,1]]);
const rests = new Map([[0xe4e3,4],[0xe4e4,2],[0xe4e5,1],[0xe4e6,.5],[0xe4e7,.25],[0xe4e8,.125]]);
const accidental = new Map([[0xe260,-1],[0xe261,0],[0xe262,1]]);

// Guitar Pro can export rests as outlines, with no corresponding text glyph.
const outlinedRests = [
  { duration: .5, points: 55, aspect: .581, height: 1.13, samples: [[.542,.158],[0,.207],[.291,.318],[.579,.282],[.672,.285],[.291,.998],[.96,.146],[.96,.019],[.542,.181]] },
  { duration: .25, points: 96, aspect: .471, height: 1.83, samples: [[.65,.1],[.4,.196],[.741,.165],[.422,.486],[.088,.546],[.444,.551],[.194,.985],[.997,.032],[.65,.115]] },
  { duration: 1, points: 103, aspect: .36, height: 2, samples: [[.286,.549],[.409,.66],[.498,1],[.442,.914],[.944,.793],[.721,.652],[.855,.269],[.104,.041],[.104,.469]] },
];

type Outline = { points: number; aspect: number; height: number; samples: number[][] };
function matchesOutline(path: NotationPath, spacing: number, outline: Outline) {
  if (!path.curved || !path.filled) return false;
  const width = path.right-path.left, height = path.bottom-path.top;
  if (path.points.length !== outline.points || Math.abs(width/height-outline.aspect)>.03 || Math.abs(height/spacing-outline.height)>.15) return false;
  return outline.samples.every(([x,y],i) => {
    const point = path.points[Math.round(i*(path.points.length-1)/(outline.samples.length-1))];
    return Math.abs((point.x-path.left)/width-x)<.025 && Math.abs((point.y-path.top)/height-y)<.025;
  });
}

function outlinedRestDuration(path: NotationPath, spacing: number) {
  return outlinedRests.find(rest=>matchesOutline(path,spacing,rest))?.duration ?? null;
}

const outlinedTimeFour: Outline = { points:74, aspect:.858, height:1.33, samples:[[.795,.649],[.491,.445],[.733,.032],[.393,0],[.007,.667],[.479,.85],[.377,1],[.795,.906],[.965,.649]] };
function printedMeter(box: Box, staff: Staff, text: NotationText[], paths: NotationPath[]) {
  const sp=staff.spacing, top=staff.lines[0], bottom=staff.lines.at(-1)!;
  const nearby=text.filter(t=>t.x>=box.pixelLeft && t.x<Math.min(box.pixelRight,box.pixelLeft+sp*16) && t.y+t.height>=top-sp && t.y+t.height<=bottom+sp);
  const common=nearby.find(t=>[0xe08a,0xe08b].includes(t.text.codePointAt(0)!));
  if(common)return common.text.codePointAt(0)===0xe08a ? "4/4" : "2/2";
  const digits=nearby.flatMap(t=>{
    const code=t.text.codePointAt(0)!;
    const value=code>=0xe080 && code<=0xe089 ? String(code-0xe080) : /^\d{1,2}$/.test(t.text) && t.height>=sp*2 ? t.text : null;
    return value===null ? [] : [{value,x:t.x,y:t.y+t.height,width:t.width}];
  });
  for(const p of paths)if(p.left>=box.pixelLeft && p.right<Math.min(box.pixelRight,box.pixelLeft+sp*6) && p.top>=top && p.bottom<=bottom && matchesOutline(p,sp,outlinedTimeFour))digits.push({value:"4",x:p.left,y:p.bottom,width:p.right-p.left});
  const rows: typeof digits[]=[];
  for(const digit of digits.sort((a,b)=>a.y-b.y)){
    const row=rows.find(r=>Math.abs(r[0].y-digit.y)<sp*.25);
    if(row)row.push(digit);else rows.push([digit]);
  }
  for(let i=0;i<rows.length-1;i++){
    const a=rows[i].sort((a,b)=>a.x-b.x), b=rows[i+1].sort((a,b)=>a.x-b.x);
    const n=Number(a.map(d=>d.value).join("")), d=Number(b.map(d=>d.value).join(""));
    if(n>=1 && n<=32 && [2,4,8,16,32].includes(d) && Math.abs(a[0].x-b[0].x)<sp*.8 && b[0].y-a[0].y>=sp && b[0].y-a[0].y<=sp*3.5)return `${n}/${d}`;
  }
  return undefined;
}

function beamCount(paths: NotationPath[], x: number, tip: number, spacing: number) {
  const centers: number[] = [];
  for (const p of paths) {
    if (!p.filled || p.curved || p.right-p.left < spacing*.35 || x < p.left-1 || x > p.right+1) continue;
    const at = Math.max(p.left+.1, Math.min(p.right-.1,x));
    const ys: number[] = [];
    p.points.forEach((a,i) => {
      const b = p.points[(i+1)%p.points.length];
      if (Math.abs(a.x-b.x) < .01 || at < Math.min(a.x,b.x) || at > Math.max(a.x,b.x)) return;
      ys.push(a.y+(b.y-a.y)*(at-a.x)/(b.x-a.x));
    });
    if (ys.length < 2) continue;
    const top = Math.min(...ys), bottom = Math.max(...ys), center = (top+bottom)/2;
    if (bottom-top > spacing*.16 && bottom-top < spacing*.7 && Math.abs(center-tip)<spacing*2
      && !centers.some(y=>Math.abs(y-center)<spacing*.25)) centers.push(center);
  }
  return centers.some(y=>Math.abs(y-tip)<spacing*.45) ? centers.length : 0;
}

export function readNotationMeasures(boxes: Box[], text: NotationText[], paths: NotationPath[], width: number, fallbackBeats = 4, initialMeter?: string, initialPrevious?: NotationMeasure | NotationMeasure[]): NotationMeasure[] {
  const staves=notationStaves(paths,width), legacy=text.some(t=>isLegacyMaestro(t.fontFamily));
  const history=initialPrevious ? Array.isArray(initialPrevious) ? initialPrevious.slice(-2) : [initialPrevious] : [];
  const tuningOffset=text.some(t=>/^\s*<?\s*half[ -]+step[ -]+down[ -]+tuning\s*>?\s*$/i.test(t.text)) ? -1 : history.at(-1)?.tuningOffset ?? 0;
  let meter=initialMeter;
  return boxes.map(box=>{
    const previous=history.at(-1), twoBack=history.at(-2);
    const candidates=staves.filter(s=>s.lines[0]>=box.staffTop-box.spacing && s.lines.at(-1)!<=box.staffBottom+box.spacing);
    const tabs=candidates.filter(s=>s.lines.length===6 || s.lines.length===4);
    // TAB is the playable guitar part; an accompanying vocal/standard staff is not an extra guitar.
    const parts=tabs.length ? tabs : candidates;
    meter=candidates.map(staff=>printedMeter(box,staff,text,paths)).find(Boolean) ?? meter;
    const decode=(staff: Staff,part: number,anchors?: {x:number;beat:number}[],rhythmOnly=false): NotationMeasure=>{
      const i=staves.indexOf(staff), lower= i ? staves[i-1].lines.at(-1)!+staff.spacing*.5 : -Infinity;
      const upper=i+1<staves.length ? staves[i+1].lines[0]-staff.spacing*.5 : Infinity;
      const partText=text.filter(t=>t.y+t.height>=lower && t.y+t.height<upper);
      const partPaths=paths.filter(p=>p.top>=lower && p.bottom<upper);
      const above=staves[i-1];
      const companion=!rhythmOnly && tabs.includes(staff) && above?.lines.length===5 && candidates.includes(above) ? decode(above,part,undefined,true) : undefined;
      return readStaffMeasures([{...box,staffTop:staff.lines[0],staffBottom:staff.lines.at(-1)!,spacing:staff.spacing}],partText,partPaths,width,fallbackBeats,meter,previous?.parts?.[part] ?? (parts.length===1 ? previous : undefined),anchors,rhythmOnly,companion,legacy,twoBack?.parts?.[part] ?? (parts.length===1 ? twoBack : undefined),tuningOffset)[0];
    };
    const results=parts.map((staff,part)=>decode(staff,part));
    const anchors=results.filter(r=>!r.issue).flatMap(r=>[...r.notes.filter(n=>!n.grace).map(n=>({...n,beat:n.notatedBeat ?? n.beat})),...(r.rests??[]).filter(n=>n.duration<r.beats)]);
    for(let part=0;part<results.length;part++)if(results[part].issue && anchors.length)results[part]=decode(parts[part],part,anchors);
    const first=results[0] ?? {kind:"unknown" as const,beats:fallbackBeats,notes:[],issue:"오선이나 TAB 줄을 읽지 못했어요."};
    const issue=results.find(r=>r.issue)?.issue ?? (results.some(r=>r.beats!==first.beats) ? "파트별 박자표가 서로 맞지 않아요." : undefined);
    const result:NotationMeasure={...first,parts:results,notes:issue ? [] : results.flatMap((r,part)=>r.notes.map(n=>({...n,part,voice:r.voice}))).sort((a,b)=>a.beat-b.beat),rests:results.flatMap(r=>r.rests??[]),...(issue ? {issue} : {})};
    history.push(result);if(history.length>2)history.shift();return result;
  });
}

function readStaffMeasures(boxes: Box[], text: NotationText[], paths: NotationPath[], width: number, fallbackBeats = 4, initialMeter?: string, previous?: NotationMeasure, anchors?: {x:number;beat:number}[], rhythmOnly=false, companion?: NotationMeasure, legacy=false, twoBack?: NotationMeasure, tuningOffset=0): NotationMeasure[] {

  const staves = notationStaves(paths,width);
  const symbols = text.filter(t=>t.text.trim()).map(t=>({ ...t, code: t.text.codePointAt(0)!, baseline: t.y+t.height }));
  const clefs = symbols.filter(t=>[0xe050,0xe062,0xe069,0xe06a].includes(t.code));
  let meter=initialMeter;
  return boxes.map(box => {
    const result: NotationMeasure = { kind: "unknown", beats:fallbackBeats, notes: [] };
    const fail = (issue: string) => ({ ...result, notes: [], issue });
    const candidates = staves.filter(s=>s.lines[0] >= box.staffTop-box.spacing && s.lines.at(-1)! <= box.staffBottom+box.spacing);
    const tab = candidates.find(s=>s.lines.length===6 || s.lines.length===4);
    const staff = tab ?? candidates[0];
    if (!staff) return fail("오선이나 TAB 줄을 읽지 못했어요.");
    meter=printedMeter(box,staff,text,paths) ?? meter;
    const [numerator,denominator]=meter?.split("/").map(Number) ?? [];
    const beats=meter ? numerator*4/denominator : fallbackBeats;
    result.beats=beats;if(meter)result.meter=meter;
    const sp = staff.spacing, top = staff.lines[0], bottom = staff.lines.at(-1)!;
    const clef = clefs.filter(c=>Math.abs(c.baseline-(top+bottom)/2)<sp*4 && c.x <= box.pixelRight).at(-1);
    result.kind = tab ? "tab" : clef && [0xe069,0xe06a].includes(clef.code) ? "drums" : clef ? "pitched" : "unknown";
    if(tab){result.voice=tab.lines.length===4 ? "bass" : "guitar";if(tuningOffset)result.tuningOffset=tuningOffset;}
    const inBar = symbols.filter(t=>t.x+t.width/2 >= box.pixelLeft+sp*.05 && t.x+t.width/2 < box.pixelRight-sp*.05 && t.baseline >= top-sp*(rhythmOnly ? 6 : 4) && t.baseline <= bottom+sp*(rhythmOnly ? 6 : 4));
    const localPaths = paths.filter(p=>p.right >= box.pixelLeft && p.left < box.pixelRight && p.bottom >= top-sp*5 && p.top <= bottom+sp*5);
    const maestro=!!tab && (legacy || symbols.some(t=>isLegacyMaestro(t.fontFamily)));
    const repeatTwo=maestro ? symbols.find(t=>(t.text==="«" || t.code===0xf0c7) && isLegacyMaestro(t.fontFamily) && t.baseline>=top && t.baseline<=bottom
      && Math.min(Math.abs(t.x+t.width/2-box.pixelLeft),Math.abs(t.x+t.width/2-box.pixelRight))<sp*.6) : undefined;
    if(repeatTwo || inBar.some(t=>t.code===0xf0d4 && isLegacyMaestro(t.fontFamily))){
      const source=repeatTwo ? twoBack : previous;
      if(!source || source.issue || source.beats!==beats)return fail("앞 마디의 연주를 읽지 못해 반복할 수 없어요.");
      const continuation=repeatTwo && Math.abs(repeatTwo.x+repeatTwo.width/2-box.pixelLeft)<sp*.6;
      return {...result,notes:source.notes.map(n=>({...n,tieIn:n.beat===0 && !continuation ? undefined : n.tieIn})),rests:source.rests?.map(r=>({...r}))};
    }
    // Unrecognised notation must not become a plausible but incorrect performance.
    const curves=localPaths.filter(p=>p.curved && p.right-p.left>sp*2.3 && p.bottom-p.top>sp*.1 && p.top>top-sp*3);
    if (!rhythmOnly && !tab && curves.length) return fail("붙임줄이나 주법 표기를 아직 정확히 읽을 수 없어요.");
    const tieCurves=[...curves,...localPaths.filter(p=>p.curved && p.filled && p.right-p.left>sp && p.bottom-p.top>sp*.1 && p.bottom-p.top<sp*1.2)];
    const bends=curves.filter(p=>p.bottom-p.top>sp);
    if(!rhythmOnly && !maestro && bends.length && !inBar.some(t=>/^(?:½|1\/2|full)$/.test(t.text.trim()))) return fail("붙임줄이나 주법 표기를 아직 정확히 읽을 수 없어요.");
    if (inBar.some(t=>/^[357]$/.test(t.text) && (!maestro || t.text!=="3" || t.height<sp*1.35) && t.baseline<top-sp && t.x>box.pixelLeft+sp*2 && t.height<sp*1.5)) return fail("잇단음표를 아직 정확히 읽을 수 없어요.");
    const stems = localPaths.filter(p=>!p.curved && p.right-p.left < sp*.25 && p.bottom-p.top > sp*.8 && p.bottom-p.top < sp*12
      && (p.bottom-p.top>sp*1.4 || maestro && (p.top<top && p.bottom>top || p.top<bottom && p.bottom>bottom) || beamCount(localPaths,p.left,p.top,sp)>0 || beamCount(localPaths,p.left,p.bottom,sp)>0));
    const harmonics=new Map<typeof symbols[number],number>(), annotations=new Set<typeof symbols[number]>();
    if(tab)for(const mark of inBar.filter(t=>/^<\d{1,2}>$/.test(t.text))){
      const ownStem=stems.some(p=>p.bottom>bottom+sp*.7 && Math.abs(p.left-mark.x-mark.width/2)<sp*.25);
      const base=ownStem ? undefined : inBar.filter(t=>/^\d{1,2}$/.test(t.text) && Math.abs(t.baseline-mark.baseline)<sp*.4
        && mark.x-t.x-t.width>=-sp*.1 && mark.x-t.x-t.width<sp*.65).sort((a,b)=>b.x-a.x)[0];
      const node=Number(mark.text.slice(1,-1))-(base ? Number(base.text) : 0);
      const interval=({5:24,7:19,12:12,19:19,24:24} as Record<number,number>)[node];
      if(interval===undefined)return fail("하모닉스 표기를 아직 정확히 읽을 수 없어요.");
      harmonics.set(base ?? mark,interval);if(base)annotations.add(mark);
    }
    // Compare frets with this staff's printed size; TAB line spacing varies independently.
    const fretHeights=tab ? symbols.filter(t=>/^\d{1,2}$/.test(t.text) && !/italic|oblique/i.test(t.fontFamily ?? "") && t.x>=staff.left && t.x<staff.right
      && t.baseline-t.height*.3>=top-sp*.35 && t.baseline-t.height*.3<=bottom+sp*.35).map(t=>t.height) : [];
    const regularFretHeight=Math.max(0,...fretHeights);
    type Event = { x: number; y: number; duration: number; midi: number | null; voice: number; stem?: NotationPath; tieIn?: boolean; bend?: number; muted?: boolean; harmonic?: boolean; string?: number; slash?: boolean; grace?: boolean; tip?: number };
    const events: Event[] = [];
    let unknown = false;
    const relevant = inBar.filter(t=>rests.has(t.code) || (tab ? ([0xe0a9,0xf0f3].includes(t.code) && maestro) || !annotations.has(t) && !(t.height>sp*1.35 && /^[36]$/.test(t.text) && /italic|oblique/i.test(t.fontFamily ?? "")) && /^(?:\(?\d{1,2}\)?|[xX]|<\d{1,2}>)$/.test(t.text) && t.baseline-t.height*.3>=top-sp*.35 && t.baseline-t.height*.3<=bottom+sp*.35 : noteheads.has(t.code)));
    if(result.kind==="unknown" && relevant.length)return fail("악보 종류를 확정하지 못했어요.");
    for (const s of relevant) {
      const tieIn=!!tab && /[()]/.test(s.text);
      if (rests.has(s.code)) {
        const dots = inBar.filter(t=>t.code===0xe1e7 && t.x>s.x+s.width && t.x<s.x+s.width+sp*1.5 && Math.abs(t.baseline-s.baseline)<sp);
        events.push({ x:s.x, y:s.baseline, duration:(s.code===0xe4e3 ? beats : rests.get(s.code)!)*(2-1/2**dots.length), midi:null, voice:0 });
        continue;
      }
      if (s.height < sp*2.8 && !tab) {
        // Grace notes do not consume the main rhythm used to recover omitted TAB durations.
        if(rhythmOnly && isLegacyMaestro(s.fontFamily))continue;
        unknown = true; continue;
      }
      const x = s.x+s.width/2;
      const y = tab && ![0xe0a9,0xf0f3].includes(s.code) ? s.baseline-s.height*.3 : s.baseline;
      if(tieIn && !curves.some(p=>Math.abs(p.right-s.x)<sp && Math.abs(p.top-y)<sp)) { unknown=true; continue; }
      const stem = stems.filter(p=>tab
        ? Math.abs((p.left+p.right)/2-x)<sp*.65 && (maestro ? p.top>=top-sp*6 && p.bottom<=bottom+sp*6 : p.top>=top && p.bottom>bottom+sp*.7 && p.bottom<bottom+sp*4)
        : Math.min(Math.abs(p.left-s.x),Math.abs(p.left-s.x-s.width))<sp*.3 && y>=p.top-sp*.5 && y<=p.bottom+sp*.5)
        .sort((a,b)=>(maestro ? 2*(Math.max(top-a.bottom,a.top-bottom,0)-Math.max(top-b.bottom,b.top-bottom,0)) : 0)+Math.abs((a.left+a.right)/2-x)-Math.abs((b.left+b.right)/2-x))[0];
      // A separate short stem below a TAB staff denotes a half note, not a whole note.
      const halfStem = tab && !stem ? localPaths.find(p=>!p.curved && p.right-p.left<sp*.25
        && p.bottom-p.top>sp*.8 && p.bottom-p.top<sp*1.2 && p.top>bottom+sp && p.bottom<bottom+sp*3
        && Math.abs((p.left+p.right)/2-x)<sp*.65) : undefined;
      let duration = tab ? halfStem ? 2 : stem ? 1 : 4 : noteheads.get(s.code)!;
      if (!stem && !halfStem && duration<4) { unknown = true; continue; }
      // Seconds in a chord can put noteheads on both sides of one shared stem.
      const attached=!tab && stem ? relevant.filter(t=>noteheads.has(t.code) && t.height>=sp*2.8
        && Math.min(Math.abs(stem.left-t.x),Math.abs(stem.left-t.x-t.width))<sp*.3 && t.baseline>=stem.top-sp*.5 && t.baseline<=stem.bottom+sp*.5) : [];
      const direction = attached.length ? (Math.min(...attached.map(t=>t.baseline))-stem!.top >= stem!.bottom-Math.max(...attached.map(t=>t.baseline)) ? 1 : -1) : tab && maestro && stem ? (stem.top<top-sp*.5 ? 1 : stem.bottom>bottom+sp*.5 ? -1 : Math.abs(stem.bottom-y)<Math.abs(stem.top-y) ? 1 : -1) : tab || (stem && (stem.left+stem.right)/2<x) ? -1 : 1;
      if (stem && duration===1) {
        const sx = (stem.left+stem.right)/2, tip = direction===1 ? stem.top : stem.bottom;
        const beams = beamCount(localPaths,sx,tip,sp);
        const flags = inBar.filter(t=>t.code>=0xe240 && t.code<=0xe249 && Math.abs(t.x-sx)<sp*.5 && Math.abs(t.baseline-(isLegacyMaestro(s.fontFamily) || maestro ? direction*sp : 0)-tip)<(isLegacyMaestro(s.fontFamily) || maestro ? sp*.4 : sp));
        const drawnFlags = tab ? localPaths.filter(p=>p.curved && p.right-p.left<sp*2 && p.right-p.left>sp*.3 && Math.abs(p.left-sx)<sp*.4 && Math.abs(p.bottom-tip)<sp*.3 && p.bottom-p.top>sp) : [];
        duration = 1 / 2**Math.max(beams, flags.length ? Math.floor((flags[0].code-0xe240)/2)+1 : drawnFlags.length);
      }
      const dots = inBar.filter(t=>t.code===0xe1e7 && t.x>s.x+s.width && t.x<s.x+s.width+sp*1.5 && Math.abs(t.baseline-y)<sp*.6)
        .filter((dot,i,dots)=>!dots.slice(0,i).some(other=>Math.abs(dot.x-other.x)<sp*.25));
      const dotStem = stem ?? halfStem;
      if(tab && dotStem) for(const p of localPaths) if(p.filled && p.curved && p.right-p.left>sp*.08 && p.right-p.left<sp*.35 && p.bottom-p.top<sp*.35
        && p.left>dotStem.left && p.left<dotStem.left+sp
        && (Math.abs(p.top-dotStem.bottom)<sp*.4 || duration<1 && Math.abs(p.top-(dotStem.bottom-Math.log2(1/duration)*sp*.55))<sp*.4)) dots.push({} as typeof dots[number]);
      if (dots.length > 2) unknown = true;
      if (dots.length) duration *= 2-1/2**dots.length;
      let midi: number, string: number | undefined;
      if (tab) {
        string = Math.round((y-top)/sp); const tuning = staff.lines.length===6 ? [64,59,55,50,45,40] : [43,38,33,28];
        const fret=[0xe0a9,0xf0f3].includes(s.code) || /^[xX]$/.test(s.text) || s.text.startsWith("<") ? 0 : Number(s.text.replace(/[()]/g,""));
        if (string<0 || string>=tuning.length || Math.abs(y-top-string*sp)>sp*.35 || fret>24) { unknown = true; continue; }
        midi = tuning[string]+tuningOffset+fret+(harmonics.get(s) ?? 0);
      } else {
        const step = Math.round((bottom-y)/(sp/2));
        if (Math.abs(bottom-y-step*sp/2)>sp*.2) { unknown = true; continue; }
        if (result.kind === "drums") {
          const cross = [0xe0a7,0xe0a8,0xe0a9,0xe0b3].includes(s.code);
          const openHat = symbols.some(t=>t.code===0xe5e7 && Math.abs(t.x-s.x)<sp && t.baseline<y && t.baseline>y-sp*5);
          // shortcut: conventional drum positions; custom percussion legends need an explicit mapping.
          midi = cross ? (s.code===0xe0b3 || openHat ? 46 : step>=10 ? 49 : step===9 ? 42 : step===8 ? 51 : -1)
            : ({1:36,3:45,4:47,5:38,6:48,7:50} as Record<number,number>)[step] ?? -1;
          if (midi<0) { unknown = true; continue; }
        } else if(rhythmOnly) midi=0;
        else {
          // Start with explicit treble/bass clefs; altered/key-signature notes require further recognition.
          if (symbols.some(t=>accidental.has(t.code) && t.x<box.pixelRight && t.baseline>=top-sp && t.baseline<=bottom+sp)) { unknown = true; continue; }
          const diatonic = (clef!.code===0xe062 ? 18 : 30)+step;
          midi = 12+Math.floor(diatonic/7)*12+[0,2,4,5,7,9,11][((diatonic%7)+7)%7];
        }
      }
      const bend=tab && inBar.some(t=>/^(?:½|1\/2|full)$/.test(t.text.trim())) && bends.some(p=>Math.abs(p.left-x)<sp && Math.abs(p.bottom-y)<sp) ? (inBar.some(t=>t.text.trim()==="full") ? 2 : 1) : undefined;
      events.push({ x:rhythmOnly && stem ? (stem.left+stem.right)/2-direction*s.width/2 : x, y, duration, midi, voice: tab || rhythmOnly ? -1 : direction, stem, tip:stem && (direction===1 ? stem.top : stem.bottom), ...(maestro && (s.code===0xe0a9 ? s.height<sp*3.6 : /^\d+$/.test(s.text) && s.height<regularFretHeight*.9) ? {grace:true} : {}), ...(tieIn ? {tieIn:true} : {}), ...(bend ? {bend} : {}), ...(tab && (/^[xX]$/.test(s.text) || s.code===0xe0a9) ? {muted:true} : {}), ...(string!==undefined ? {string} : {}), ...(s.code===0xf0f3 ? {slash:true} : {}), ...(harmonics.has(s) ? {harmonic:true} : {}) });
    }
    if(tab) for(const p of localPaths) {
      if(!p.filled || p.left<box.pixelLeft || p.right>box.pixelRight)continue;
      const outlined = p.top>top+sp*.5 && p.bottom<bottom ? outlinedRestDuration(p,sp) : null;
      const smallBlock = p.right-p.left>=sp*.4 && p.right-p.left<=sp && p.bottom-p.top>=sp*.15 && p.bottom-p.top<=sp*.5;
      // Guitar Pro TAB half rests sit on the third line; whole rests hang from the second.
      const half=smallBlock && Math.abs(p.bottom-staff.lines[2])<sp*.12;
      const whole=smallBlock && Math.abs(p.top-staff.lines[1])<sp*.12;
      const duration = outlined ?? (half ? 2 : whole ? beats : null);
      if(duration===null)continue;
      const dots=localPaths.filter(d=>d.filled && d.curved && d.right-d.left<sp*.35 && d.right-d.left>sp*.08 && d.bottom-d.top<sp*.35 && d.left>p.right && d.left<p.right+sp*1.5 && d.top>p.top-sp*.6 && d.bottom<p.bottom+sp*.6);
      if(dots.length>2){unknown=true;continue;}
      events.push({x:(p.left+p.right)/2,y:p.top,duration:duration*(2-1/2**dots.length),midi:null,voice:0});
    }
    // Only borrow omitted TAB durations when the complete note/rest pattern matches its adjacent staff.
    const recoverTabDurations=()=>{
      if(!maestro || !companion || companion.issue)return;
      const span=box.pixelRight-box.pixelLeft;
      const matches=(e:Event,n:{x:number})=>Math.abs(e.x-box.pixelLeft-n.x*span)<sp*.8;
      const notes=events.filter(e=>e.midi!==null && !e.grace), silent=events.filter(e=>e.midi===null);
      const paired=notes.length===companion.notes.length && silent.length===(companion.rests?.length??0)
        && notes.every(e=>companion.notes.filter(n=>matches(e,n)).length===notes.filter(n=>Math.abs(e.x-n.x)<sp*.65).length)
        && companion.notes.every(n=>notes.some(e=>matches(e,n)))
        && silent.every(e=>companion.rests?.some(n=>matches(e,n)&&Math.abs(e.duration-n.duration)<.001));
      if(paired)for(const e of notes){
        const aligned=companion.notes.filter(n=>matches(e,n));
        if(e.duration===1 && e.stem && [1.5,2,3,4].includes(aligned[0].duration) && aligned.every(n=>n.duration===aligned[0].duration))e.duration=aligned[0].duration;
      }
    }
    recoverTabDurations();
    if(!unknown && !events.length){
      const marks=inBar.some(t=>t.code>=0xe000 && t.code<=0xf8ff && ![0xe050,0xe062,0xe069,0xe06a,0xe08a,0xe08b].includes(t.code) && !(t.code>=0xe080&&t.code<=0xe089));
      const ink=localPaths.some(p=>p.left>box.pixelLeft+sp*.5 && p.right<box.pixelRight-sp*.5 && p.bottom>=top-sp && p.top<=bottom+sp
        && (p.curved || p.bottom-p.top>sp*.3 && p.right-p.left>sp*.3 || p.right-p.left<sp*.25 && p.bottom-p.top<bottom-top-sp));
      if(!marks && !ink)return {...result,rests:[{beat:0,duration:beats,x:.5}]};
    }
    if (result.kind === "unknown") return fail("악보 종류를 확정하지 못했어요.");
    if (unknown || !events.length) return fail("음표나 쉼표를 정확히 읽지 못했어요.");
    const voices = [...new Set(events.filter(e=>e.midi!==null).map(e=>e.voice))];
    if (voices.length>1 && events.some(e=>e.midi===null)) return fail("겹친 리듬의 쉼표 위치를 확정하지 못했어요.");
    for (const voice of voices.length ? voices : [0]) {
      const groups: Event[][] = [];
      for (const e of events.filter(e=>!e.grace && (e.voice===voice || e.midi===null)).sort((a,b)=>a.x-b.x)) {
        const last = groups.at(-1);
        if (last && Math.abs(last[0].x-e.x)<sp*.65 && e.midi!==null && last[0].midi!==null) last.push(e);
        else groups.push([e]);
      }
      if(maestro || rhythmOnly){

        const candidates: {index:number;extra:number}[]=[];
        const linked=(a:Event,b:Event)=>a.stem && b.stem && localPaths.some(p=>beamCount([p],a.stem!.left,a.tip!,sp)>0 && beamCount([p],b.stem!.left,b.tip!,sp)>0);
        const bracketArms=(label: typeof symbols[number])=>localPaths.filter(p=>!p.curved && !p.filled && p.bottom-p.top>sp*.2 && p.bottom-p.top<sp
            && p.right-p.left>sp*.2 && Math.abs((p.top+p.bottom)/2-(label.baseline-label.height*.4))<sp
            && p.points.some((a,i)=>i>0 && Math.abs(a.x-p.points[i-1].x)<sp*.1 && Math.abs(a.y-p.points[i-1].y)>sp*.2));
        const tuplets=symbols.filter(t=>!relevant.includes(t) && /^[36]$/.test(t.text) && t.x>=box.pixelLeft && t.x<box.pixelRight && t.height>sp*1.35 && t.height<sp*2 && (rhythmOnly || t.baseline<top || t.baseline>bottom) && (groups.some(g=>g[0].tip!==undefined && Math.abs(g[0].tip-t.baseline)<sp*3 && Math.abs(g[0].x-t.x-t.width/2)<sp*5) || bracketArms(t).length>=2 && groups.some(g=>g[0].tip!==undefined && Math.abs(g[0].tip-t.baseline)<sp*5 && Math.abs(g[0].x-t.x-t.width/2)<sp*5)));
        const used=new Set<number>(), applied:{label: typeof symbols[number];start:number;end:number}[]=[];
        const windowsFor=(label: typeof symbols[number])=>{
          const count=Number(label.text), windows:{start:number;end:number;distance:number}[]=[];
          for(let start=0;start+count<=groups.length;start++){
            const run=groups.slice(start,start+count).map(g=>g[0]);
            if(run.some((e,i)=>e.midi===null || e.duration!==run[0].duration || e.tip===undefined || Math.abs(e.tip-label.baseline)>sp*3 || i>0&&!linked(run[i-1],e)))continue;
            const begins=start===0 || used.has(start-1) || !linked(groups[start-1][0],run[0]), ends=start+count===groups.length || !linked(run.at(-1)!,groups[start+count][0]);
            if(!begins && !ends)continue;
            const center=(run[0].x+run.at(-1)!.x)/2, distance=Math.abs(label.x+label.width/2-center);
            if(label.x>=run[0].x-sp && label.x<=run.at(-1)!.x+sp)windows.push({start,end:start+count,distance});
          }
          const arms=bracketArms(label);
          for(const left of arms.filter(p=>p.right<=label.x+sp*.25 && p.right>label.x-sp*1.5)){
            for(const right of arms.filter(p=>p.left>=label.x+label.width-sp*.25 && p.left<label.x+label.width+sp*1.5 && Math.abs(p.top-left.top)<sp*.3)){
              const start=groups.findIndex(g=>g[0].x>=left.left-sp*.65), end=groups.findIndex(g=>g[0].x>right.right+sp*.65);
              const stop=end<0 ? groups.length : end, run=groups.slice(start,stop).map(g=>g[0]);
              if(start<0 || run.length<2 || Math.abs(run[0].x-left.left)>sp || Math.abs(run.at(-1)!.x-right.right)>sp*(run.at(-1)!.midi===null ? 1.5 : 1))continue;
              const unit=Math.min(...run.map(e=>e.duration));
              if(Math.abs(run.reduce((sum,e)=>sum+e.duration,0)/unit-count)>.001)continue;
              if(!windows.some(w=>w.start===start&&w.end===stop))windows.push({start,end:stop,distance:Math.abs(label.x+label.width/2-(run[0].x+run.at(-1)!.x)/2)});
            }
          }
          return windows.sort((a,b)=>a.distance-b.distance);
        };
        for(const label of tuplets){
          if(applied.some(a=>a.label.text===label.text && Math.abs(a.label.x-label.x)<sp*1.5 && Math.abs(a.label.height-label.height)>sp*.1
            && windowsFor(label).some(w=>w.start===a.start&&w.end===a.end)))continue;
          const windows=windowsFor(label).filter(w=>!groups.slice(w.start,w.end).some((_,i)=>used.has(w.start+i)));
          // The matching standard staff may print the same tuplet above this TAB's stems.
          if(!windows.length && tuplets.some(other=>other!==label && other.text===label.text && Math.abs(other.x-label.x)<sp
            && Math.abs(other.baseline-label.baseline)>sp*3 && windowsFor(other).length))continue;
          if(!windows.length || windows[1] && Math.abs(windows[0].distance-windows[1].distance)<sp*.25)return fail("잇단음표를 아직 정확히 읽을 수 없어요.");
          applied.push({label,start:windows[0].start,end:windows[0].end});
          for(let i=windows[0].start;i<windows[0].end;i++){used.add(i);for(const e of groups[i])e.duration*=2/3;}
        }
        for(let start=0;start<groups.length;){
          let end=start+1;while(end<groups.length && linked(groups[end-1][0],groups[end][0]))end++;
          const run=groups.slice(start,end).map(g=>g[0]), longest=Math.max(...run.map(e=>e.duration));
          const index=run.findIndex(e=>e.duration===longest);
          // shortcut: legacy TAB may suppress dots; infer only a unique dotted rhythm within a shared beam and meter.
          if(maestro && !run.some((_,i)=>used.has(start+i)) && run.length>1 && longest<1 && run.filter(e=>e.duration===longest).length===1 && Math.abs(run.reduce((sum,e)=>sum+e.duration,0)-longest*1.5)<.001)candidates.push({index:start+index,extra:longest/2});
          start=end;
        }
        const missing=beats-groups.reduce((sum,g)=>sum+g[0].duration,0);
        if(missing>0 && candidates.length<=12){
          const solutions:number[][]=[];
          for(let bits=1;bits<2**candidates.length && solutions.length<2;bits++){
            const chosen=candidates.filter((_,i)=>bits&(1<<i));
            if(Math.abs(chosen.reduce((sum,c)=>sum+c.extra,0)-missing)<.001)solutions.push(chosen.map(c=>c.index));
          }
          if(solutions.length===1){for(const index of solutions[0])for(const e of groups[index])e.duration*=1.5;result.inferredRhythm=true;}
        }
      }
      recoverTabDurations();
      let beat = 0;
      const priorNotes=previous?.issue ? [] : previous?.notes.filter(n=>!n.grace) ?? [];
      const priorChord=priorNotes.filter(n=>n.beat===Math.max(...priorNotes.map(n=>n.beat)));
      let lastChord: Event[] | undefined=priorChord.some(n=>!n.muted) ? priorChord.map(n=>({...n,x:0,y:0,voice:-1,tieIn:false})) : undefined;
      for (let index=0;index<groups.length;index++) {
        let group=groups[index];
        // Finale TAB can omit duration dots/half-note heads. Only resolve these from an aligned, decoded part.
        if(maestro && anchors && group.every(e=>e.midi!==null && e.duration===1 && e.stem && e.stem.bottom-e.stem.top<sp*1.8)){
          const anchor=(x:number)=>{const matches=anchors.filter(a=>Math.abs(box.pixelLeft+a.x*(box.pixelRight-box.pixelLeft)-x)<sp*.8);return matches.length && matches.every(a=>Math.abs(a.beat-matches[0].beat)<.001) ? matches[0].beat : undefined;};
          const start=anchor(group[0].x), end=index+1<groups.length ? anchor(groups[index+1][0].x) : beats;
          if(start!==undefined && end!==undefined && Math.abs(start-beat)<.001 && [1,2,3,4].includes(end-start))group=group.map(e=>({...e,duration:end-start}));
        }
        if (group.some(e=>Math.abs(e.duration-group[0].duration)>.001)) return fail("동시에 연주하는 음의 길이가 불확실해요.");
        if(group.some(e=>e.slash)){
          if(group.length!==1 || !lastChord)return fail("반복해서 칠 코드의 음을 읽지 못했어요.");
          const slash=group[0];group=lastChord.map(e=>({...e,x:slash.x,duration:slash.duration,stem:slash.stem,tieIn:false}));
        } else if(group.every(e=>e.midi!==null) && group.some(e=>!e.muted))lastChord=group;
        for (const e of group) {
          const x=(e.x-box.pixelLeft)/(box.pixelRight-box.pixelLeft);
          const prior=maestro && e.midi!==null ? result.notes.findLast(n=>n.midi===e.midi && n.string===e.string && Math.abs(n.beat+n.duration-beat)<.001) : undefined;
          if(prior && tieCurves.some(c=>Math.abs(c.left-(box.pixelLeft+prior.x*(box.pixelRight-box.pixelLeft)))<sp*1.2 && Math.abs(c.right-e.x)<sp*1.2 && Math.min(Math.abs(c.top-e.y),Math.abs(c.bottom-e.y))<sp))e.tieIn=true;
          const incoming=maestro && beat===0 && !previous?.issue && previous?.notes.some(n=>n.midi===e.midi && n.string===e.string && Math.abs(n.beat+n.duration-previous.beats)<.001);
          if(incoming && tieCurves.some(c=>c.left<e.x-sp && Math.abs(c.right-e.x)<sp*1.2 && Math.min(Math.abs(c.top-e.y),Math.abs(c.bottom-e.y))<sp))e.tieIn=true;
          if (e.midi!==null) result.notes.push({ beat, duration:e.duration, midi:e.midi, x, ...(e.tieIn?{tieIn:true}:{}), ...(e.bend?{bend:e.bend}:{}), ...(e.muted?{muted:true}:{}), ...(e.harmonic?{harmonic:true}:{}), ...(e.string!==undefined ? {string:e.string} : {}) });
          else (result.rests??=[]).push({beat,duration:e.duration,x});
        }
        beat += group[0].duration;
      }
      if (Math.abs(beat-beats)>.01) return fail("읽어낸 음표와 쉼표의 길이가 한 마디 박자와 맞지 않아요.");
    }
    for(const grace of events.filter(e=>e.grace)){
      const target=result.notes.filter(n=>n.x>(grace.x-box.pixelLeft)/(box.pixelRight-box.pixelLeft)).sort((a,b)=>a.x-b.x)[0];
      if(!target)return fail("음표나 쉼표를 정확히 읽지 못했어요.");
      const beat=Math.max(0,target.beat-.08);
      if(target.beat===0)for(const n of result.notes.filter(n=>n.beat===0)){n.notatedBeat=0;n.beat=.08;n.duration=Math.max(.01,n.duration-.08);}
      result.notes.push({beat,duration:.05,midi:grace.midi!,x:(grace.x-box.pixelLeft)/(box.pixelRight-box.pixelLeft),string:grace.string,muted:grace.muted,grace:true});
    }
    if(result.kind==="drums") for(const grace of inBar.filter(t=>t.code===0xe560 || t.code===0xe561)) {
      const x=(grace.x-box.pixelLeft)/(box.pixelRight-box.pixelLeft);
      const target=result.notes.filter(n=>n.x>x && (n.x-x)*(box.pixelRight-box.pixelLeft)<sp*3).sort((a,b)=>a.x-b.x)[0];
      if(!target)return fail("음표나 쉼표를 정확히 읽지 못했어요.");
      const beat=Math.max(0,target.beat-.08);
      if(target.beat===0){target.beat=.08;target.duration=Math.max(.01,target.duration-.08);}
      result.notes.push({beat,duration:.05,midi:target.midi,x,grace:true});
    }
    result.notes.sort((a,b)=>a.beat-b.beat);
    return result;
  });
}
