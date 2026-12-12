import {projectTile,projectNoteSequence} from './score-fit.js';
import {performanceOrder} from './performed-score.js';
// Score time is in quarter notes. Preserve each staff/voice before any game adaptation.
import {tileMidi,pitches} from './model-core.js';
const eps=1e-7,stepPc={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
const children=(el,name)=>Array.from(el?.children||[]).filter(n=>n.localName===name);
const child=(el,name)=>children(el,name)[0];
const val=(el,name)=>child(el,name)?.textContent?.trim();
const num=(el,name)=>Number(val(el,name));
const noteNames=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
export const midiName=m=>noteNames[m%12]+(Math.floor(m/12)-1);
function xml(text){
 const doc=new DOMParser().parseFromString(text,'application/xml');
 if(doc.querySelector('parsererror'))throw Error('MusicXML 文档格式错误');
 return doc;
}
export function parsePianoXml(text,{melodyOnly=false}={}){
 if(text.length>32*1024*1024)throw Error('乐谱超过 32 MB，请先导出选段');
 const doc=xml(text),root=doc.documentElement,allParts=children(root,'part');
 // The first part of a song or choral score normally carries its sung melody.
 // Keep ordinary piano imports strict and preserve both staves of a single part.
 const parts=melodyOnly?allParts.slice(0,1):allParts;
 if(root.localName!=='score-partwise'||!parts.length||parts.length>2)throw Error('请选择双谱表钢琴谱，或只含两个单谱表声部的 partwise MusicXML');
 const notes=[],measures=[],warnings=new Set(),tempos=new Set(),widths=[],lists=parts.map(p=>children(p,'measure'));
 if(parts.length<allParts.length)warnings.add('已仅导入第一声部，未导入其他声部和伴奏。');
 if(!lists[0].length||lists.some(l=>l.length!==lists[0].length))throw Error('谱表小节数量不一致或乐谱为空');
 parts.forEach((part,pi)=>{
   let div=1,meter=4;const ties=new Map();
   lists[pi].forEach((m,bar)=>{
     let at=0,last=null,extent=0;
     const markTempo=v=>{if(Number.isFinite(v)&&v>0)tempos.add(v)};
     for(const e of m.children){
       switch(e.localName){
         case 'attributes':{
           if(child(e,'divisions')){div=num(e,'divisions');if(!(div>0))throw Error('无效的 divisions')}
           const t=child(e,'time');if(t){const beats=val(t,'beats')?.split('+').reduce((s,b)=>s+Number(b),0);const width=beats*4/num(t,'beat-type');if(width>0&&isFinite(width))meter=width}
           if(num(e,'staves')>(parts.length===1?2:1))throw Error('此文件包含额外谱表，请仅导出钢琴双谱表');
           if(child(e,'transpose')&&(num(child(e,'transpose'),'chromatic')||num(child(e,'transpose'),'octave-change')))throw Error('请将移调乐器导出为实际音高后再导入');
           break;
         }
         case 'backup':case 'forward':{
           const d=num(e,'duration')/div;if(!Number.isFinite(d)||d<0)throw Error('无效的声部时间移动');
           at+=d*(e.localName==='backup'?-1:1);last=null;
           if(at< -eps)throw Error('第 '+(bar+1)+' 小节的声部超出小节左边界');
           extent=Math.max(at,extent);break;
         }
         case 'sound':markTempo(Number(e.getAttribute('tempo')));break;
         case 'direction':{
           const sound=child(e,'sound');if(sound)markTempo(Number(sound.getAttribute('tempo')));
           // MusicXML pitch already carries the sounding octave; octave-shift is a printing direction.
           break;
         }
         case 'note':{
           if(child(e,'grace')){warnings.add('未展开倚音');break}
           const dur=num(e,'duration')/div,isChord=!!child(e,'chord'),start=isChord?last:at;
           if(start===null||!(dur>0)||!isFinite(dur))throw Error('第 '+(bar+1)+' 小节缺少有效起音或时值');
           if(!isChord){last=start;at+=dur}extent=Math.max(extent,start+dur);
           if(child(e,'rest'))break;
           const staff=Number(val(e,'staff')||1),p=child(e,'pitch'),pc=stepPc[val(p,'step')],midi=12*(num(p,'octave')+1)+pc+Number(val(p,'alter')||0);
           if((staff!==1&&staff!==2)||(parts.length===2&&staff!==1)||!Number.isInteger(midi)||midi<0||midi>127)throw Error('第 '+(bar+1)+' 小节含无法识别的谱表或音高');
           const hand=parts.length===2?pi:staff-1,voice=val(e,'voice')||'1',key=[hand,voice,midi].join('/');
           const types=new Set([...children(e,'tie'),...Array.from(e.querySelectorAll('notations > tied'))].map(t=>t.getAttribute('type')));
           const stop=types.has('stop')||types.has('continue'),begins=types.has('start')||types.has('continue');
           if(e.querySelector('ornaments'))warnings.add('装饰音只取已写出的音符');
           const n={hand,voice,midi,bar,offset:start,length:dur,label:m.getAttribute('number')||String(bar+1)};
           if(stop&&ties.has(key)){const first=ties.get(key);first.length+=dur;if(!begins)ties.delete(key)}
           else{notes.push(n);if(begins)ties.set(key,n)}
           break;
         }
       }
     }

     widths[bar]=Math.max(widths[bar]||0,m.getAttribute('implicit')==='yes'?extent:Math.max(meter,extent));
   });
 });
 if(!notes.length)throw Error('乐谱中没有可读取的音符');
 let end=0;for(const [i,w] of widths.entries()){measures.push({bar:i+1,label:lists[0][i].getAttribute('number')??String(i+1),beat:end,end:end+w});end+=w}
 if(tempos.size>1)warnings.add('多段速度统一按当前 BPM 试听与规划');
 notes.forEach(n=>{n.beat=measures[n.bar].beat+n.offset});
 notes.sort((a,b)=>a.beat-b.beat||a.hand-b.hand||a.midi-b.midi);
 const marks=lists[0].map(m=>({jump:!!m.querySelector('sound[segno], sound[dacapo], sound[dalsegno], sound[tocoda]')}));
 for(const [i,m] of lists[0].entries())for(const line of children(m,'barline')){
   const at=line.getAttribute('location')||'right';
   for(const r of children(line,'repeat')){
     if(r.getAttribute('direction')==='forward'){const j=at==='right'?i+1:i;if(marks[j])marks[j].forward=true}
     else{const j=at==='left'?i-1:i;if(marks[j])marks[j].backward=Number(r.getAttribute('times')||2)}
   }
   for(const e of children(line,'ending')){
     if(e.getAttribute('type')==='start'){const raw=e.getAttribute('number')||'';
       if(/^\d+(?:\s*,\s*\d+)*$/.test(raw))marks[i].ending=raw.split(',').map(Number);else marks[i].jump=true;
     }else marks[i].endEnding=true;
   }
 }
 const playOrder=performanceOrder(marks);
 if(!playOrder)warnings.add('复杂跳转未展开，按书写顺序播放。');
 return {playOrder,title:doc.querySelector('work-title, movement-title')?.textContent?.trim()||'钢琴谱',notes,measures,beats:end,bpm:[...tempos][0]||null,warnings:[...warnings]};
}

export function pianoSlice(doc,first=1,last=doc.measures.length,fit=null){
 if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>doc.measures.length)throw Error('请选择有效的小节范围');
 const from=doc.measures[first-1].beat,to=doc.measures[last-1].end,beats=to-from;
 const measures=doc.measures.slice(first-1,last).map(m=>({...m,beat:m.beat-from,end:m.end-from}));
 // An original score has no tile targets. In a subrange, include held notes
 // crossing the left barline, but never re-quantize full note lengths.
 if(doc.format==='studio-score'){
   const source=doc.notes.filter(n=>n.beat<to&&n.beat+n.length>from).map(n=>{
     const start=Math.max(from,n.beat);
     const length=start===n.beat&&n.beat+n.length<=to?n.length:Math.min(to,n.beat+n.length)-start;
     return {...n,beat:start-from,length,bar:Math.max(n.bar,first-1)};
   });
   return {notes:[],source,beats,measures,errors:[],folded:0,unsupported:0,merged:0,tileTranspose:0};
 }
 const source=doc.notes.filter(n=>n.beat>=from-eps&&n.beat<to-eps).map(n=>({...n,beat:n.beat-from,length:Math.min(n.length,to-n.beat)}));
 const notes=[],errors=[],unsupported=[],folded=[],byKey=new Map();let merged=0;
 const key=fit?.key||{shift:doc.tileTranspose||0},replaced=[];
 const allowReplace=fit?.mode==='playable'||fit?.mode==='phrase';
 const exactTiles=doc.format==='star-tile'&&source.every(n=>tileMidi.includes(n.midi))&&!key.shift&&!key.barShifts?.some(Boolean);
 const projected=fit&&!exactTiles?projectNoteSequence(source,key,allowReplace):{items:source.map(o=>projectTile(o.midi,key,false)),pivotFolds:0};
 const sliceSections=key.sections?.filter(s=>s.toBar>=first&&s.fromBar<=last).map(s=>({
   fromBar:Math.max(first,s.fromBar),
   toBar:Math.min(last,s.toBar),
   from:doc.measures[Math.max(first,s.fromBar)-1]?.label??String(Math.max(first,s.fromBar)),
   to:doc.measures[Math.min(last,s.toBar)-1]?.label??String(Math.min(last,s.toBar)),
   shift:s.shift
 }));
 const sliceShift=sliceSections?.[0]?.shift??key.barShifts?.[first-1]??key.shift;
 for(let idx=0;idx<source.length;idx++){
   const original=source[idx],mapped=projected.items[idx];
   if(!mapped){unsupported.push(original);continue}
   const {pitch,diff}=mapped,n=fit?{...original,tileMidi:tileMidi[pitch],alteration:diff,...(mapped.shift!==sliceShift?{shift:mapped.shift}:{})}:original;
   if(diff)replaced.push(n);
   if(mapped.folded)folded.push(n);
   const part=doc.labels?.[n.hand]??(n.hand===0?'上谱表':'下谱表'),k=Math.round(n.beat*1e7)+'/'+pitch,old=byKey.get(k);
   if(old){if(!old.part.includes(part))old.part+='＋'+part;old.length=Math.max(old.length,n.length);old.written.push(n);merged++}
   else{const q={id:notes.length+1,pitch,beat:n.beat,length:n.length,bar:n.bar+1,part,written:[n]};notes.push(q);byKey.set(k,q)}
 }
 if(unsupported.length)errors.push('所选小节有 '+unsupported.length+' 个黑键音，首处在第 '+unsupported[0].label+' 小节（'+midiName(unsupported[0].midi)+'）。可听原谱，当前八种音砖无法照谱摆放。');
 if(!source.length)errors.push('所选小节没有新起音。');
 return {notes,source,beats,measures,errors,...(doc.provenance?{scoreSource:{...doc.provenance,firstMeasure:measures[0].label,lastMeasure:measures.at(-1).label}}:{}),tileTranspose:sliceShift,...(fit?{adaptation:{mode:fit.mode,shift:sliceShift,...(sliceSections?.length>1?{keySections:sliceSections}:{}),...(projected.pivotFolds?{pivotFolds:projected.pivotFolds}:{}),sourceNotes:source.length,replaced:replaced.length,folded:folded.length,merged,unmapped:unsupported.length}}:{}),folded:folded.length,unsupported:unsupported.length,merged};
}
export function describeStaff(slice,hand){
 const byBar=new Map();
 for(const n of slice.source){if(n.hand!==hand)continue;let ns=byBar.get(n.bar+1);if(!ns)byBar.set(n.bar+1,ns=[]);ns.push(n)}
 return slice.measures.map(m=>{
   const groups=new Map();
   for(const n of byBar.get(m.bar)||[]){
     const at=+(n.beat-m.beat+1).toFixed(3);
     if(!groups.has(at))groups.set(at,[]);groups.get(at).push(midiName(n.midi)+'('+Number(n.length.toFixed(3))+')');
   }
   return '第 '+m.label+' 小节　'+([...groups].map(([at,ns])=>at+'拍 '+ns.join('+')).join('　')||'无新起音');
 }).join('\n');
}
export function describeAdaptedStaff(adaptedScore,measures,role='lead'){
 if(role==='backing'&&adaptedScore?.texture?.mode==='solo'){
   return '（纯主旋律模式：已静默全部伴奏与内声部，仅铺设上方单线条主旋律地砖）';
 }
 const bars=measures?.length?measures:(adaptedScore?.measures||[]);
 if(!bars.length)return '';
 const byBar=new Map();
 let mi=0;
 const sorted=[...(adaptedScore?.notes||[])].sort((a,b)=>a.beat-b.beat||a.pitch-b.pitch);
 for(const n of sorted){
   const match=role==='lead'
     ?(n.parts?n.parts.some(p=>p.role==='lead'):(n.written?n.written.some(w=>w.hand===0):true))
     :(n.parts?n.parts.some(p=>p.role==='backing'):(n.written?n.written.some(w=>w.hand===1):false));
   if(!match)continue;
   while(mi+1<bars.length&&n.beat>=bars[mi].end-1e-6)mi++;
   while(mi>0&&n.beat<bars[mi].beat-1e-6)mi--;
   const barKey=bars[mi].bar;
   let ns=byBar.get(barKey);if(!ns)byBar.set(barKey,ns=[]);ns.push(n);
 }
 return bars.map(m=>{
   const groups=new Map();
   for(const n of byBar.get(m.bar)||[]){
     const at=+(n.beat-m.beat+1).toFixed(3);
     if(!groups.has(at))groups.set(at,[]);
     const [deg,name]=pitches[n.pitch]||['?','?'];
     const mark=(n.parts?.some(p=>p.revoiced)||n.written?.some(w=>w.alteration))?'*':'';
     groups.get(at).push(deg+'·'+name+mark+'('+Number((n.length||0.5).toFixed(2))+')');
   }
   return '第 '+m.label+' 小节　'+([...groups].map(([at,ns])=>at+'拍 '+ns.join('+')).join('　')||'无新起音');
 }).join('\n');
}
export const referenceEvents=(slice,bpm,hand=null)=>slice.source.filter(n=>hand===null||n.hand===hand).map(n=>({midi:n.midi,time:n.beat*60/bpm,duration:n.length*60/bpm,hand:n.hand}));

// Read only the selected entries from standard MusicXML ZIP containers, in memory.
export async function readPianoFile(file,options){
 if(file.size>32*1024*1024)throw Error('请选择 32 MB 以内的 MusicXML 或 MXL');
 if(!file.name.toLowerCase().endsWith('.mxl'))return parsePianoXml(await file.text(),options);
 const bytes=new Uint8Array(await file.arrayBuffer()),v=new DataView(bytes.buffer),u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
 let e=bytes.length-22;while(e>=Math.max(0,bytes.length-65557)&&u32(e)!==0x06054b50)e--;
 if(e<0||u32(e)!==0x06054b50)throw Error('无效的 MXL 压缩文件');
 const files=new Map(),decoder=new TextDecoder();let p=u32(e+16);
 for(let i=0;i<u16(e+10);i++){
   if(u32(p)!==0x02014b50)throw Error('无效的 MXL 目录');
   const n=u16(p+28),name=decoder.decode(bytes.subarray(p+46,p+46+n));
   files.set(name,{at:u32(p+42),method:u16(p+10),size:u32(p+20),out:u32(p+24)});
   p+=46+n+u16(p+30)+u16(p+32);
 }
 async function read(name){
   const f=files.get(name);if(!f||f.out>32*1024**2||u32(f.at)!==0x04034b50)throw Error('MXL 内乐谱文件缺失或过大');
   const at=f.at+30+u16(f.at+26)+u16(f.at+28),data=bytes.subarray(at,at+f.size);
   if(f.method===0)return decoder.decode(data);
   if(f.method!==8)throw Error('不支持此 MXL 压缩方式');
   const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),chunks=[];let total=0;
   while(true){const r=await reader.read();if(r.done)break;total+=r.value.length;if(total>32*1024**2){await reader.cancel();throw Error('解压后的乐谱超过 32 MB')}chunks.push(r.value)}
   return new Blob(chunks).text();
 }
 const index=xml(await read('META-INF/container.xml')),target=index.querySelector('rootfile')?.getAttribute('full-path');
 return parsePianoXml(await read(target),options);
}
