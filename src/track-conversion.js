// Keep a source-register line alongside its eight-key projection. No left-hand
// replacement or octave folding is committed back to the loaded file.
import {projectNoteSequence} from './score-fit.js';
import {EPS,tileMidi} from './model-core.js';
import {formatTicks,timedToken} from './note-duration.js';
export function melodyLine(input,beats){
 const sorted=input.map(n=>({...n})).sort((a,b)=>a.beat-b.beat||b.midi-a.midi||b.length-a.length);
 const result=[];let lastAt=-Infinity;
 for(const n of sorted){
   if(Math.abs(lastAt-n.beat)<EPS)continue;
   lastAt=n.beat;const prev=result.at(-1);
   if(prev&&prev.beat+prev.length>n.beat+EPS){
     if(n.midi<prev.midi)continue;
     prev.length=n.beat-prev.beat;
   }
   const length=Math.min(n.length,beats-n.beat);
   if(length>EPS)result.push({...n,length});
 }
 return result;
}
export function leadForConversion(input,template,shift=0,fit=null){
 const line=melodyLine(input,template.beats);let unsupported=0,replaced=0,folded=0;
 const allowReplace=fit?.mode==='playable'||fit?.mode==='phrase';
 const projected=fit?projectNoteSequence(line,fit.key,allowReplace):null;
 const notes=line.map((n,i)=>{
   const m=n.midi+shift,pc=(m%12+12)%12;
   let pitch=tileMidi.indexOf(m);if(pitch<0)pitch=tileMidi.findIndex(k=>k%12===pc);
   if(pitch===0&&m>=72)pitch=7;
   // Chromatic degrees used only to suggest backing. Geometry is disabled
   // whenever an actual melody note cannot be played by the eight tiles.
   if(pitch<0){unsupported++;pitch=[0,0,1,2,2,3,3,4,4,5,6,6][pc]}
   let written=n;
   if(fit){const v=projected.items[i];if(v){
     if(v.diff){if(tileMidi.findIndex(k=>k%12===pc)<0)unsupported--;replaced++}if(v.folded)folded++;
     pitch=v.pitch;written={...n,tileMidi:tileMidi[pitch],alteration:v.diff};
   }}
   return {id:i+1,pitch,beat:n.beat,length:n.length,bar:n.label??n.bar+1,part:'提取主旋律',written:[written]};
 });
 const errors=[...(template.inputErrors||[])];
 if(!line.length)errors.push('所选声部没有起音，可换另一轨。');
 if(unsupported)errors.push('提取的旋律有 '+unsupported+' 个音无法映射到白键。转换试听保留原音高，不能导出完整跑砖方案。');
 return {line,melody:{beats:template.beats,measures:template.measures,notes,errors,tileTranspose:shift,scoreSource:template.scoreSource,...(fit?{adaptation:{mode:fit.mode,shift,sourceNotes:line.length,replaced,folded,merged:0,unmapped:unsupported}}:{})},unsupported};
}
const names=['1','#1','2','#2','3','4','#4','5','#5','6','#6','7'];
export function degree(m){const oct=Math.floor(m/12)-5;return names[(m%12+12)%12]+(oct<0?',':"'").repeat(Math.abs(oct))}
export function numberedLine(notes,beats,measures=[]){
 // Text uses 960 ticks/beat; the audio and construction data retain the source
 // timing. Emit tied continuations at real measure boundaries, including rests.
 const ppq=960,round=n=>Math.round(n*ppq),end=round(beats),bars=new Set(measures.slice(1).map(m=>round(m.beat)));
 if(!bars.size&&!measures.length)for(let i=4*ppq;i<end;i+=4*ppq)bars.add(i);
 const cuts=[...bars].filter(b=>b>0&&b<end).sort((a,b)=>a-b).concat(end),result=[];let t=0,ci=0;
 function append(label,until){
   while(t<until){
     if(t===cuts[ci]){result.push('|');ci++}
     const to=Math.min(until,cuts[ci]??until);result.push(formatTicks(label,to-t,ppq));t=to;
     if(label!=='0')label='-';
   }
 }
 const groups=new Map();for(const n of notes){const at=round(n.beat);if(!groups.has(at))groups.set(at,[]);groups.get(at).push(n)}
 const gs=[...groups.entries()].sort((a,b)=>a[0]-b[0]);
 gs.forEach(([at,ns],i)=>{
   append('0',at);
   append([...new Set(ns.map(n=>degree(n.midi)))].join('+'),Math.min(end,gs[i+1]?.[0]??end,Math.max(at+1,round(ns[0].beat+ns[0].length))));
 });append('0',end);
 return result.join(' ');
}

// Portable editable numbered notation. Headers distinguish the two written
// tracks without splitting a polyphonic line by register on a later import.
export function writeNumberedFile(title,bpm,lead,backing=''){
 return ['星砖简谱 v1','曲名 '+title,'BPM '+bpm,'1=C4','[主旋律]',lead,...(backing?['[伴奏]',backing]:[])].join('\n')+'\n';
}
export function readNumberedFile(text,name='数字简谱'){
 const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/),tracks=[[],[]];let title=name,bpm=97,hand=0;
 for(let l of lines){l=l.trim();if(!l||l==='星砖简谱 v1'||l==='1=C4')continue;
   if(l.startsWith('曲名 ')){title=l.slice(3);continue}
   if(l.startsWith('BPM ')){bpm=Number(l.slice(4));if(!Number.isFinite(bpm)||bpm<=0)throw Error('BPM 无效');continue}
   if(l==='[主旋律]'||l==='[伴奏]'){hand=l==='[伴奏]'?1:0;continue}
   tracks[hand].push(l);
 }
 const notes=[],bounds=[[],[]],ends=[];
 tracks.forEach((ls,h)=>{let at=0,last=null;
   for(const [i,m] of [...ls.join(' ').normalize('NFKC').matchAll(/[^\s|｜]+|[|｜]/gu)].entries()){
     const t=m[0].replace(/[′’]/g,"'");if(t==='|'||t==='｜'){bounds[h].push(at);continue}
     const q=timedToken(t);if(!q)throw Error('第 '+(i+1)+' 个记号的时值无效');
     if(q.symbol==='-'){if(!last)throw Error('延音前缺少音符');for(const n of last)n.length+=q.length}
     else if(q.symbol==='0')last=null;
     else{last=q.symbol.split('+').map(part=>{
       const b=/^([#b]?)([1-7])([',]*)$/.exec(part);if(!b)throw Error('无法读取音符「'+part+'」');
       const midi=60+[0,2,4,5,7,9,11][+b[2]-1]+(b[1]==='#'?1:b[1]==='b'?-1:0)+12*([...b[3]].reduce((v,c)=>v+(c==="'"?1:-1),0));
       if(midi<0||midi>127)throw Error('音高超出 MIDI 音域');return {hand:h,voice:String(h+1),midi,beat:at,length:q.length};
     });notes.push(...last)}
     at+=q.length;
   }
   ends.push(at);
 });
 if(!notes.length)throw Error('文件没有可读取的音符');
 const beats=Math.max(...ends),written=bounds.find(b=>b.length),cuts=written?[...written]:[];
 if(!written)for(let beat=4;beat<beats-EPS;beat+=4)cuts.push(beat);
 // In exported files each staff shares the same bar boundaries.
 const stops=[...new Set(cuts.filter(b=>b>EPS&&b<beats-EPS))].sort((a,b)=>a-b).concat(beats);
 const measures=stops.map((end,i)=>({bar:i+1,label:String(i+1),beat:i?stops[i-1]:0,end}));
 notes.sort((a,b)=>a.beat-b.beat||a.hand-b.hand||a.midi-b.midi);let bi=0;
 for(const n of notes){while(bi+1<measures.length&&n.beat>=measures[bi].end-EPS)bi++;Object.assign(n,{bar:bi,label:measures[bi].label,offset:n.beat-measures[bi].beat})}
 return {title,bpm,beats,measures,notes,warnings:[],labels:tracks[1].length?['主旋律','伴奏']:['主旋律']};
}
