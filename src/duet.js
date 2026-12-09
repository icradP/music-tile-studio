// A backing part is a beat-domain score. No mode schedules extra audio outside
// the simulator. The original input and the primary part are never mutated.
import {EPS,groupOnsets} from './model-core.js';
import {measuresOf} from './phrase-index.js';
import {autoChordsForScore,CHORD_DEFS} from './chord-track.js';

export const DUET_MODES=Object.freeze({
 source:['原谱还原','沿用输入的旋律、伴奏与各自的起音。单旋律不额外配音。'],
 thirds:['自动三度和声','按旋律配自然音阶三度，接近八度边界时改向下或向上取音。'],
 arpeggio:['自动分解和弦','每小节按旋律推测和弦，副轨按低、高、中、高的顺序独立起音。'],
 octave:['八度增强','给落在整拍或至少长半拍的 Do 叠加另一八度。已有两个 Do 时不再加音。'],
 echo:['延迟回声','副轨按选定拍数延迟复奏。末音的回声也保留。'],
 alternate:['交替演奏','在相邻旋律起音之间插入一个和弦音，增加起音密度。'],
 mixed:['智能混合','按句尾长音、休止、旋律密度和重复乐句选择副轨写法。']
});
const num=n=>Math.round(n*1e8)/1e8;
function phrases(bars,groups){
 const list=[];let i=0;
 for(let j=0;j<bars.length;j++){
   const b=bars[j],last=groups.filter(g=>g[0].beat>=b.beat-EPS&&g[0].beat<b.end-EPS).at(-1);
   if(j-i<3&&j!==bars.length-1&&last&&Math.max(...last.map(n=>n.length))<1.5&&b.end-Math.max(...last.map(n=>n.beat+n.length))<.75)continue;
   list.push({first:bars[i].bar,last:b.bar,start:bars[i].beat,end:b.end});i=j+1;
 }
 return list;
}
export function beatValue(value){
 const m=/^(\d+(?:\.\d+)?|\.\d+)(?:\/(\d+))?$/.exec(String(value??'').trim());
 if(!m)return NaN;const n=Number(m[1])/Number(m[2]||1);return Number.isFinite(n)&&n>0&&n<=512?n:NaN;
}
export function arrangeDuet(original,melody,mode='source',opts={}){
 if(!Object.hasOwn(DUET_MODES,mode))throw Error('未知双轨模式');
 if(mode==='source')return {score:original,backing:null,sections:[],mode};
 const delay=beatValue(opts.delay??.5),step=beatValue(opts.step??.5);
 const bad=reason=>({mode,backing:[],sections:[],score:{...melody,notes:[],errors:[...melody.errors,reason]}});
 if(['echo','mixed'].includes(mode)&&!Number.isFinite(delay))return bad('回声延迟需要正数拍值，可填 0.3 或 3/10。');
 if(['arpeggio','mixed'].includes(mode)){
   if(!Number.isFinite(step))return bad('分解间隔需要正数拍值，可填 1/3 或 0.5。');
   if(melody.beats/step>8192)return bad('此间隔将生成超过 8192 个副轨时点，请缩短选段或增大间隔。');
 }
 const lead=melody.notes,groups=groupOnsets(lead),bars=measuresOf(melody);
 const names=autoChordsForScore(melody).split('|').map(s=>s.trim());
 const chords=bars.map((b,i)=>({...b,name:names[i]||'C',tones:(CHORD_DEFS[names[i]]||CHORD_DEFS.C).tones.slice().sort((a,b)=>a-b)}));
 const chordAt=beat=>chords.find(b=>beat>=b.beat-EPS&&beat<b.end-EPS)??chords.at(-1);
 const sections=mode==='mixed'?phrases(bars,groups):[{start:0,end:melody.beats,first:bars[0].bar,last:bars.at(-1).bar}];
 const seen=new Set(),backing=[];let beats=melody.beats;
 const add=(pitch,beat,length,originBeat,kind,chord)=>{
   if(!(length>EPS))return;
   const n={pitch,beat:num(beat),length:num(length),part:'副轨·'+DUET_MODES[kind][0],kind,originBeat:num(originBeat),...(chord?{chord}:{})};
   backing.push(n);beats=Math.max(beats,n.beat+n.length);
 };
 for(const section of sections){
   const {start,end}=section,gs=groups.filter(g=>g[0].beat>=start-EPS&&g[0].beat<end-EPS);
   let kind=mode,why='';
   if(mode==='mixed'){
     const key=JSON.stringify(gs.map(g=>[num(g[0].beat-start),g.map(n=>[n.pitch,num(n.length)])]));
     const density=gs.length/Math.max(1,end-start),long=gs.some(g=>g.some(n=>n.length>=1.5));
     if(!gs.length){kind='source';why='整句休止'}
     else if(seen.has(key)){kind='echo';why='前面出现过相同节奏和音高'}
     else if(density>1.25){kind='octave';why='旋律较密，仅强调 Do'}
     else if(long||density<.8){kind='arpeggio';why='长音或较大的起音间隔可容纳分解和弦'}
     else if(gs.length>=3&&new Set(gs.map(g=>g.at(-1).pitch)).size<=2){kind='alternate';why='重复音之间加入应答'}
     else{kind='thirds';why='旋律连贯，副轨同步走三度'}
     seen.add(key);
   }
   Object.assign(section,{kind,why});
   if(kind==='arpeggio'){
     for(const bar of chords.filter(b=>b.beat>=start-EPS&&b.beat<end-EPS)){
       // Leave a completely resting measure silent. Inside a sounding measure,
       // the second staff has its own beats even under a sustained melody note.
       if(!lead.some(n=>n.beat<bar.end-EPS&&n.beat+n.length>bar.beat+EPS))continue;
       for(let b=bar.beat,k=0;b<bar.end-EPS;b+=step,k++){
         const t=bar.tones[[0,2,1,2][k%4]];add(t,b,Math.min(step,bar.end-b),bar.beat,kind,bar.name);
       }
     }
     continue;
   }
   let previous=null;
   for(let i=0;i<gs.length;i++){
     const g=gs[i],main=g.reduce((a,b)=>a.pitch>b.pitch?a:b),at=main.beat,used=new Set(g.map(n=>n.pitch));
     if(kind==='thirds'){
       const choices=[main.pitch-2,main.pitch+2].filter(p=>p>=0&&p<=7&&!used.has(p));
       if(previous!==null)choices.sort((a,b)=>Math.abs(a-previous)-Math.abs(b-previous));
       if(choices.length){previous=choices[0];add(previous,at,main.length,at,kind)}
     }else if(kind==='octave'){
       if(used.has(0)!==used.has(7)){const n=g.find(n=>n.pitch===0||n.pitch===7);if(n.length>=.5-EPS||Math.abs(at-Math.round(at))<EPS)add(7-n.pitch,at,n.length,at,kind)}
     }else if(kind==='echo'){
       for(const n of g){
         const t=n.beat+delay,limit=mode==='mixed'&&end<melody.beats-EPS?end:Infinity;
         if(t<limit-EPS)add(n.pitch,t,Math.min(n.length,limit-t),n.beat,kind);
       }
     }else if(kind==='alternate'){
       const gap=Math.min((gs[i+1]?.[0].beat??end)-at,main.length,1);
       if(gap<=EPS)continue;
       const bar=chordAt(at),places=bar.tones.filter(p=>!used.has(p)),pitch=places[i%Math.max(1,places.length)]??main.pitch;
       add(pitch,at+gap/2,gap/2,at,kind,bar.name);
     }
   }
 }
 backing.sort((a,b)=>a.beat-b.beat||a.pitch-b.pitch);
 const combined=[...lead.map(n=>({...n,part:n.part||'主旋律',role:'lead'})),...backing.map(n=>({...n,role:'backing'}))].sort((a,b)=>a.beat-b.beat);
 const notes=[];
 for(const g of groupOnsets(combined)){
   const at=new Map();
   for(const {role,...n} of g){
     const member={role,part:n.part,pitch:n.pitch,beat:n.beat,length:n.length,...(n.kind?{kind:n.kind,originBeat:n.originBeat}:{})};
     const old=at.get(n.pitch);
     if(old){old.parts.push(member);if(!old.part.includes(n.part))old.part+='＋'+n.part;old.length=Math.max(old.length,n.length)}
     else{const q={...n,id:notes.length+1,parts:[member]};notes.push(q);at.set(n.pitch,q)}
   }
 }
 const measures=measuresOf({...melody,beats:num(beats),measures:bars});
 const arrangement={mode,name:DUET_MODES[mode][0],...(mode==='echo'||mode==='mixed'?{delay}:{}),...(mode==='arpeggio'||mode==='mixed'?{step}:{}),sections};
 return {mode,backing,sections,score:{...melody,notes,measures,beats:num(beats),arrangement}};
}
