import {formatTicks} from './note-duration.js';
// Song importer (Audio PCM pitch transcription, Standard MIDI File parser, and score clips)
// plus non-destructive timeline trim, middle-section splice/pitch-adjust, and Jianpu converter.
import {pitches,tileMidi} from './model.js';
import {chooseTileKey,projectNoteSequence} from './score-fit.js';

const WHITE_TO_DEG=new Map([[0,0],[2,1],[4,2],[5,3],[7,4],[9,5],[11,6]]);
const SNAP_DEG=[0,0,1,2,2,3,3,4,4,5,6,6];

export function computePeaks(samples,bins=420){
 if(!samples?.length)return [];
 const step=Math.max(1,Math.floor(samples.length/bins)),out=[];
 for(let i=0;i<samples.length;i+=step){
   let peak=0;const end=Math.min(samples.length,i+step);
   for(let j=i;j<end;j++){const v=Math.abs(samples[j]);if(v>peak)peak=v}
   out.push(Math.min(1,peak));
 }
 return out;
}

// Pure-JS YIN fundamental pitch & onset transcription on mono PCM Float32Array
export function transcribeAudioSamples(samples,sampleRate){
 const duration=samples.length/sampleRate;
 const peaks=computePeaks(samples,420);
 if(duration<0.08)return {kind:'audio',duration,bpm:100,notes:[],peaks,slices:[[0,duration]]};

 // Downsample to ~11025 Hz for fast O(N) YIN pitch tracking across multi-minute songs
 const factor=Math.max(1,Math.round(sampleRate/11025));
 const sr=sampleRate/factor;
 const len=Math.floor(samples.length/factor);
 const buf=new Float32Array(len);
 for(let i=0;i<len;i++){
   let s=0;const base=i*factor;
   for(let k=0;k<factor&&base+k<samples.length;k++)s+=samples[base+k];
   buf[i]=s/factor;
 }

 const win=512,half=256,hop=192;
 const minLag=Math.max(6,Math.floor(sr/1060)),maxLag=Math.min(half-2,Math.ceil(sr/75));
 const diff=new Float32Array(maxLag+2);
 const frames=[];

 // Peak normalize RMS threshold
 let globalPeak=1e-5;
 for(let i=0;i<len;i++){const a=Math.abs(buf[i]);if(a>globalPeak)globalPeak=a}
 const gateRms=globalPeak*0.045;

 for(let pos=0;pos+win<=len;pos+=hop){
   let e=0;
   for(let j=0;j<win;j++){const v=buf[pos+j];e+=v*v}
   const rms=Math.sqrt(e/win);
   const time=pos/sr;
   if(rms<gateRms){frames.push({time,rms,midi:-1});continue}

   diff[0]=1;
   let running=0,bestTau=-1;
   for(let tau=1;tau<=maxLag;tau++){
     let sum=0;
     for(let j=0;j<half;j++){
       const d=buf[pos+j]-buf[pos+j+tau];
       sum+=d*d;
     }
     running+=sum;
     diff[tau]=running>1e-12?sum*tau/running:1;
   }
   for(let tau=minLag;tau<=maxLag-1;tau++){
     if(diff[tau]<0.24&&diff[tau]<=diff[tau-1]&&diff[tau]<diff[tau+1]){
       bestTau=tau;break;
     }
   }
   if(bestTau<0){
     let minVal=0.34;
     for(let tau=minLag;tau<=maxLag-1;tau++){
       if(diff[tau]<minVal){minVal=diff[tau];bestTau=tau}
     }
   }
   if(bestTau<0){frames.push({time,rms,midi:-1});continue}
   const s0=diff[bestTau-1],s1=diff[bestTau],s2=diff[bestTau+1];
   const denom=2*(2*s1-s2-s0);
   const refined=bestTau+(Math.abs(denom)>1e-9?(s2-s0)/denom:0);
   const freq=sr/refined;
   const midi=Math.round(69+12*Math.log2(freq/440));
   frames.push({time,rms,midi:midi>=36&&midi<=96?midi:-1});
 }

 // 5-frame median smoothing on voiced pitches
 const hopSec=hop/sr;
 const smoothed=frames.map((f,i)=>{
   if(f.midi<0)return -1;
   const winVals=[];
   for(let k=-2;k<=2;k++){const m=frames[i+k]?.midi;if(m>0)winVals.push(m)}
   winVals.sort((a,b)=>a-b);
   return winVals[winVals.length>>1]??f.midi;
 });

 const notes=[];
 let cur=null;
 for(let i=0;i<frames.length;i++){
   const m=smoothed[i],t=frames[i].time,rms=frames[i].rms;
   const prevRms=i>0?frames[i-1].rms:0;
   const reattack=cur&&m===cur.midi&&t-cur.startSec>0.12&&prevRms>0&&rms>prevRms*1.75;
   if(m<0){
     if(cur){if(cur.durSec>=0.07)notes.push(cur);cur=null}
     continue;
   }
   if(!cur||m!==cur.midi||reattack){
     if(cur&&cur.durSec>=0.07)notes.push(cur);
     cur={startSec:t,durSec:hopSec,midi:m};
   }else{
     cur.durSec=t+hopSec-cur.startSec;
   }
 }
 if(cur&&cur.durSec>=0.07)notes.push(cur);

 const bpm=estimateBpm(notes);
 return {kind:'audio',duration,bpm,notes,peaks,slices:[[0,duration]]};
}

export function estimateBpm(notes){
 if(notes.length<3)return 108;
 const bins=new Float32Array(180);
 for(let i=1;i<notes.length;i++){
   const dt=notes[i].startSec-notes[i-1].startSec;
   if(dt<0.14||dt>2.4)continue;
   for(const mult of [0.5,1,2]){
     const cand=Math.round(60/(dt*mult));
     if(cand>=68&&cand<=156){
       for(let d=-2;d<=2;d++){
         const b=cand+d;
         if(b>=68&&b<=156)bins[b]+=(mult===1?1:0.55)*(1-Math.abs(d)*0.28);
       }
     }
   }
 }
 let best=108,bestVal=0;
 for(let b=68;b<=156;b++)if(bins[b]>bestVal){bestVal=bins[b];best=b}
 return best;
}

// Standard MIDI File (.mid / .midi) binary parser
export function parseMidiBuffer(arrayBuffer,{whole=false}={}){
 const view=new DataView(arrayBuffer);
 const str=(o,n)=>String.fromCharCode(...new Uint8Array(arrayBuffer,o,n));
 if(view.byteLength<14||str(0,4)!=='MThd')throw Error('不是有效的 MIDI 文件');
 const numTracks=view.getUint16(10),division=view.getUint16(12);
 if(view.getUint16(8)===2)throw Error('此 MIDI 各轨不共享时间轴，请先导出同步双轨');
 if(!division||division&0x8000)throw Error('暂不支持 SMPTE 时间码 MIDI');
 let offset=8+view.getUint32(4);

 const tempos=[],meters=[],rawNotes=[];let lastTick=0;
 for(let tr=0;tr<numTracks;tr++){
   if(offset+8>view.byteLength)throw Error('MIDI 文件不完整，缺少声明的音轨');
   const id=str(offset,4),len=view.getUint32(offset+4);
   offset+=8;
   const end=offset+len;if(end>view.byteLength)throw Error('MIDI 音轨被截断');
   if(id!=='MTrk'){offset=end;continue}
   let p=offset,tick=0,running=0;
   const open=new Map();
   const readVar=()=>{
     let v=0;
     while(p<end){const b=view.getUint8(p++);v=(v<<7)|(b&0x7f);if(!(b&0x80))break}
     return v;
   };
   while(p<end){
     tick+=readVar();
     if(p>=end)break;
     let status=view.getUint8(p);
     if(status<0x80){status=running}else{p++;if(status<0xf0)running=status}
     const type=status&0xf0,ch=status&0x0f;
     if(type===0x90||type===0x80){
       const note=view.getUint8(p++),vel=view.getUint8(p++);
       const key=ch+':'+note;
       if(type===0x90&&vel>0){
         if(ch!==9){if(!open.has(key))open.set(key,[]);open.get(key).push(tick)}
       }else if(open.has(key)){
         const q=open.get(key),t0=q.shift();if(!q.length)open.delete(key);
         if(tick>t0)rawNotes.push({t0,t1:tick,midi:note,ch,tr});
       }
     }else if(type===0xa0||type===0xb0||type===0xe0){p+=2}
     else if(type===0xc0||type===0xd0){p+=1}
     else if(status===0xff){
       const meta=view.getUint8(p++),mlen=readVar();
       if(meta===0x51&&mlen===3&&p+3<=end){
         const us=(view.getUint8(p)<<16)|(view.getUint8(p+1)<<8)|view.getUint8(p+2);
         if(us>0)tempos.push({tick,us});
       }
       if(meta===0x58&&mlen>=2&&p+mlen<=end){
         const len=view.getUint8(p)*4/(2**view.getUint8(p+1));if(len>=.125&&len<=128)meters.push({beat:tick/division,len});
       }
       p+=mlen;
     }else if(status===0xf0||status===0xf7){const size=readVar();p+=size}
     else break;
   }
   lastTick=Math.max(lastTick,tick);offset=end;
 }

 tempos.sort((a,b)=>a.tick-b.tick);
 if(!tempos.length||tempos[0].tick>0)tempos.unshift({tick:0,us:500000});
 const tickToSec=t=>{
   let sec=0;
   for(let i=0;i<tempos.length;i++){
     const cur=tempos[i],next=tempos[i+1];
     if(t<=cur.tick)break;
     const span=Math.min(t,next?next.tick:t)-cur.tick;
     sec+=(span/division)*(cur.us/1e6);
   }
   return sec;
 };

 const bpm=Math.max(30,Math.min(240,Math.round(6e7/tempos[0].us*10)/10));
 const timed=rawNotes.map(n=>{
   const s0=tickToSec(n.t0),s1=tickToSec(n.t1);
   return {startSec:s0,durSec:Math.max(0.05,s1-s0),midi:n.midi,ch:n.ch,tr:n.tr};
 }).sort((a,b)=>a.startSec-b.startSec||b.midi-a.midi);

 const duration=Math.max(.05,tickToSec(lastTick));
 const notes=rawNotes.slice().sort((a,b)=>a.t0-b.t0||a.tr-b.tr||a.midi-b.midi);
 const tracks=[...new Set(notes.map(n=>n.tr))].sort((a,b)=>a-b),channels=[...new Set(notes.map(n=>n.ch))].sort((a,b)=>a-b);
 const byChannel=tracks.length===1&&channels.length>1,parts=byChannel?channels:tracks;
 let maxEnd=-1,poly=false;
 for(const n of notes){if(n.t0<maxEnd)poly=true;maxEnd=Math.max(maxEnd,n.t1)}
 let pianoDocument=null;
 if(parts.length>=2||poly||whole){
   if(!notes.length||notes.length>50000||lastTick/division>20000)throw Error('选段过长，请先导出较短的 MIDI 片段');
   const measures=[],meterChanges=new Map(meters.map(m=>[m.beat,m.len])),changes=[...meterChanges].sort((a,b)=>a[0]-b[0]);
   const beats=lastTick/division;let at=0,mi=0,barLen=4;
   while(at<beats-1e-8){
     while(mi<changes.length&&changes[mi][0]<=at+1e-8)barLen=changes[mi++][1];
     const end=Math.min(beats,at+barLen,changes[mi]?.[0]??Infinity);
     measures.push({bar:measures.length+1,label:String(measures.length+1),beat:at,end});at=end;
   }
   // Some exporters put EOT exactly one tick beyond the barline. Retain the
   // audible tail without inventing a whole additional measure in the UI.
   if(measures.length>1&&measures.at(-1).end-measures.at(-1).beat<=1/division+1e-8&&notes.at(-1).t0/division<measures.at(-1).beat){
     const tail=measures.pop();measures.at(-1).end=tail.end;
   }
   let labels,warnings,events;
   if(parts.length===2){
     labels=parts.map(p=>'MIDI '+(byChannel?'通道 ':'轨 ')+(p+1));
     warnings=['按 MIDI 中的轨或通道分声部，手别未标注。'];
     let bi=0;events=notes.map(n=>{const beat=n.t0/division;while(bi+1<measures.length&&beat>=measures[bi].end-1e-8)bi++;
       return {hand:parts.indexOf(byChannel?n.ch:n.tr),voice:String(n.ch+1),midi:n.midi,beat,length:(n.t1-n.t0)/division,bar:bi,label:String(bi+1)};
     });
   }else if(parts.length>2){
     // Oh-Sheet inspired multi-track reduction: score tracks for melodic salience -> RH (0), merge harmony & bass -> LH (1)
     const reduced=reduceMultiTrackMidi(notes,parts,byChannel,division,measures);
     labels=reduced.labels;warnings=[reduced.warning];events=reduced.events;
   }else{
     // Single-track polyphonic MIDI: Cluster-and-Separate voice streams into RH melody (0) & LH bass/harmony (1)
     const separated=separatePolyphonicTrack(notes,division,measures,poly);
     labels=separated.labels;warnings=separated.warnings;events=separated.events;
   }
   if(!meters.length)warnings.push('未标拍号，按四拍分节。');
   if(new Set(tempos.map(t=>t.us)).size>1)warnings.push('多段速度统一按当前 BPM。');
   pianoDocument={format:'midi',labels,notes:events,measures,beats,bpm:Math.round(6e7/tempos[0].us*10)/10,warnings};
 }
 return {kind:'midi',duration,bpm,notes:timed,peaks:[],slices:[[0,duration]],pianoDocument};

}

// Multi-track MIDI -> Two-hand reduction (inspired by Oh-Sheet arrange.py):
// Identifies the primary melodic track by register, monophonic clarity, and measure coverage;
// routes remaining harmonic & bass tracks to the second voice with near-duplicate dedup.
function reduceMultiTrackMidi(notes,parts,byChannel,division,measures){
 const totalBars=Math.max(1,measures.length);
 let bestPart=parts[0],bestScore=-Infinity;
 for(const pid of parts){
   const pNotes=notes.filter(n=>(byChannel?n.ch:n.tr)===pid);
   if(!pNotes.length)continue;
   let wSum=0,pSum=0;
   const onsetBuckets=new Set(),barsCovered=new Set();
   for(const n of pNotes){
     const beat=n.t0/division,dur=Math.max(0.05,(n.t1-n.t0)/division);
     wSum+=dur;pSum+=n.midi*dur;
     onsetBuckets.add(Math.round(beat*16));
     barsCovered.add(Math.floor(beat/4));
   }
   const meanPitch=pSum/Math.max(0.05,wSum);
   const polyRatio=pNotes.length/Math.max(1,onsetBuckets.size);
   const coverage=Math.min(1,barsCovered.size/totalBars);
   const regScore=meanPitch<48?-24:meanPitch>92?-8:(16-Math.abs(meanPitch-69)*0.35);
   const monoScore=(2.3-Math.min(2.3,polyRatio))*6.5;
   const covScore=coverage*14.0;
   const score=regScore+monoScore+covScore;
   if(score>bestScore){bestScore=score;bestPart=pid}
 }
 const rawEvents=[];
 let bi=0;
 for(const n of notes){
   const beat=n.t0/division,length=Math.max(0.02,(n.t1-n.t0)/division);
   while(bi+1<measures.length&&beat>=measures[bi].end-1e-8)bi++;
   const isLead=(byChannel?n.ch:n.tr)===bestPart;
   rawEvents.push({hand:isLead?0:1,voice:isLead?'1':'2',midi:n.midi,beat,length,bar:bi,label:measures[bi].label});
 }
 // Deduplicate overlapping identical pitches within 0.05 beat on merged accompaniment hand
 const rh=rawEvents.filter(e=>e.hand===0);
 const lhRaw=rawEvents.filter(e=>e.hand===1).sort((a,b)=>a.midi-b.midi||a.beat-b.beat);
 const lh=[];
 for(const e of lhRaw){
   const prev=lh.at(-1);
   if(prev&&prev.midi===e.midi&&Math.abs(e.beat-prev.beat)<=0.05){
     prev.length=Math.max(prev.length,e.beat+e.length-prev.beat);
   }else lh.push(e);
 }
 const events=[...rh,...lh].sort((a,b)=>a.beat-b.beat||a.hand-b.hand||a.midi-b.midi);
 const leadIdx=parts.indexOf(bestPart)+1;
 return {
   labels:['主旋律（'+(byChannel?'通道 ':'轨 ')+leadIdx+'）','合并伴奏与低音（'+(parts.length-1)+' 轨）'],
   warning:'已自动从 '+parts.length+' 个 MIDI 声部中分离主旋律与低音和声。',
   events
 };
}

// Single-track polyphonic MIDI -> Two-hand Cluster-and-Separate (inspired by Oh-Sheet voice_gnn.py)
function separatePolyphonicTrack(notes,division,measures,isPoly){
 if(!isPoly){
   let bi=0;
   const events=notes.map(n=>{
     const beat=n.t0/division;while(bi+1<measures.length&&beat>=measures[bi].end-1e-8)bi++;
     return {hand:0,voice:'1',midi:n.midi,beat,length:Math.max(0.02,(n.t1-n.t0)/division),bar:bi,label:measures[bi].label};
   });
   return {labels:['MIDI 单轨旋律','未提供第二轨'],warnings:['单轨单音 MIDI。'],events};
 }
 let bi=0;
 const items=notes.map(n=>{
   const beat=n.t0/division;while(bi+1<measures.length&&beat>=measures[bi].end-1e-8)bi++;
   return {midi:n.midi,beat,length:Math.max(0.02,(n.t1-n.t0)/division),bar:bi,label:measures[bi].label};
 }).sort((a,b)=>a.beat-b.beat||b.midi-a.midi);

 // 1. Cluster notes into contiguous voice streams
 const streams=[];
 for(const it of items){
   let bestS=null,bestCost=10.5;
   for(const s of streams){
     const last=s.notes.at(-1);
     const lastEnd=last.beat+last.length;
     if(it.beat<last.beat+0.02)continue; // simultaneous chord member belongs to another stream
     const gap=Math.max(0,it.beat-lastEnd);
     if(gap>4.5)continue;
     const cost=Math.abs(it.midi-last.midi)*1.0+gap*3.6;
     if(cost<bestCost){bestCost=cost;bestS=s}
   }
   if(bestS)bestS.notes.push(it);
   else streams.push({notes:[it],centroid:0});
 }
 // 2. Compute duration-weighted pitch centroid for each stream & physiological split [55..65]
 for(const s of streams){
   let w=0,p=0;
   for(const it of s.notes){const d=Math.max(0.1,it.length);w+=d;p+=it.midi*d}
   s.centroid=p/Math.max(0.1,w);
 }
 const sortedC=streams.map(s=>s.centroid).sort((a,b)=>a-b);
 const median=sortedC[Math.floor(sortedC.length/2)]??60;
 const splitPitch=Math.max(55,Math.min(65,median));

 for(const s of streams){
   const hand=s.centroid>=splitPitch?0:1;
   for(const it of s.notes)it.hand=hand;
 }
 // Ensure if all streams fell on one side, simultaneous chords split skyline -> RH (0) and lower tones -> LH (1)
 if(!items.some(x=>x.hand===0)||!items.some(x=>x.hand===1)){
   let idx=0;
   while(idx<items.length){
     let j=idx+1;while(j<items.length&&Math.abs(items[j].beat-items[idx].beat)<0.03)j++;
     items[idx].hand=0;
     for(let k=idx+1;k<j;k++)items[k].hand=1;
     idx=j;
   }
 }
 const events=items.map(it=>({hand:it.hand,voice:String(it.hand+1),midi:it.midi,beat:it.beat,length:it.length,bar:it.bar,label:it.label}))
   .sort((a,b)=>a.beat-b.beat||a.hand-b.hand||a.midi-b.midi);
 return {
   labels:['主旋律声部（自动分离）','低音与和声（自动分离）'],
   warnings:['单轨复音 MIDI 已按音流聚类自动分离为左右手双声部。'],
   events
 };
}

export function clipFromScore(score,bpm=116.4){
 const secPerBeat=60/Math.max(20,bpm);
 const notes=[];
 const rawNotes=score?.notes||[];
 const hasBacking=rawNotes.some(n=>/伴奏|和弦|试配|副轨/.test(n.part||'')||n.parts?.some(p=>p.role==='backing'));
 for(const n of rawNotes){
   const startSec=n.beat*secPerBeat;
   const durSec=Math.max(0.08,(n.length||1)*secPerBeat);
   const midi=tileMidi[n.pitch]??60;
   if(!hasBacking){
     notes.push({startSec,durSec,midi,hand:0});
     continue;
   }
   const pStr=n.part||'主旋律';
   const inLead=n.parts?n.parts.some(p=>p.role==='lead'):pStr.includes('主旋律');
   const inBack=n.parts?n.parts.some(p=>p.role==='backing'):/伴奏|和弦|试配|副轨/.test(pStr);
   if(inLead||!inBack)notes.push({startSec,durSec,midi,hand:0});
   if(inBack)notes.push({startSec,durSec,midi,hand:1});
 }
 const duration=Math.max(0.4,(score?.beats||4)*secPerBeat);
 return {kind:'score',duration,bpm,notes,peaks:[],slices:[[0,duration]]};
}

// Ripple-delete a middle time interval [cutStart, cutEnd], stitching before & after seamlessly
export function cutMiddleRange(clip,cutStart,cutEnd){
 const a=Math.max(0,Math.min(cutStart,cutEnd)),b=Math.min(clip.duration,Math.max(cutStart,cutEnd));
 const cut=b-a;
 if(cut<0.05||cut>=clip.duration-0.05)return clip;
 const notes=[];
 for(const n of clip.notes){
   const nEnd=n.startSec+n.durSec;
   if(nEnd<=a+1e-6){notes.push({...n})}
   else if(n.startSec>=b-1e-6){notes.push({...n,startSec:n.startSec-cut})}
   else if(n.startSec<a-0.04){notes.push({...n,durSec:a-n.startSec})}
 }
 let peaks=clip.peaks;
 if(peaks?.length){
   const i0=Math.floor(a/clip.duration*peaks.length),i1=Math.ceil(b/clip.duration*peaks.length);
   peaks=[...peaks.slice(0,i0),...peaks.slice(i1)];
 }
 // Map spliced audio playback slices back to original AudioBuffer time ranges
 const slices=[];
 let acc=0;
 for(const [s0,s1] of clip.slices||[[0,clip.duration]]){
   const len=s1-s0,segStart=acc,segEnd=acc+len;
   acc=segEnd;
   if(segEnd<=a+1e-6||segStart>=b-1e-6){slices.push([s0,s1]);continue}
   if(segStart<a-1e-6)slices.push([s0,s0+(a-segStart)]);
   if(segEnd>b+1e-6)slices.push([s0+(b-segStart),s1]);
 }
 return {...clip,duration:Math.max(0.2,clip.duration-cut),notes,peaks,slices};
}

// Erase notes inside [selStart, selEnd] into a musical rest without shifting subsequent beats
export function silenceMiddleRange(clip,selStart,selEnd){
 const a=Math.max(0,Math.min(selStart,selEnd)),b=Math.min(clip.duration,Math.max(selStart,selEnd));
 if(b-a<0.03)return clip;
 const notes=[];
 for(const n of clip.notes){
   const nEnd=n.startSec+n.durSec;
   if(nEnd<=a+1e-6||n.startSec>=b-1e-6)notes.push({...n});
   else if(n.startSec<a-0.04)notes.push({...n,durSec:a-n.startSec});
 }
 let peaks=clip.peaks;
 if(peaks?.length){
   peaks=peaks.slice();
   const i0=Math.max(0,Math.floor(a/clip.duration*peaks.length));
   const i1=Math.min(peaks.length,Math.ceil(b/clip.duration*peaks.length));
   for(let i=i0;i<i1;i++)peaks[i]=0;
 }
 return {...clip,notes,peaks};
}

// Physical crop to [keepStart, keepEnd], shifting kept notes & audio slices to start at 0s
export function cropClipRange(clip,keepStart,keepEnd){
 const a=Math.max(0,Math.min(keepStart,keepEnd)),b=Math.min(clip.duration,Math.max(keepStart,keepEnd));
 const span=b-a;
 if(span<0.05)return clip;
 const notes=clip.notes
   .filter(n=>n.startSec+n.durSec>a+1e-6&&n.startSec<b-1e-6)
   .map(n=>{
     const s=Math.max(a,n.startSec),e=Math.min(b,n.startSec+n.durSec);
     return {...n,startSec:Math.max(0,s-a),durSec:Math.max(0.04,e-s)};
   });
 let peaks=clip.peaks;
 if(peaks?.length){
   const i0=Math.max(0,Math.floor(a/clip.duration*peaks.length));
   const i1=Math.min(peaks.length,Math.ceil(b/clip.duration*peaks.length));
   peaks=peaks.slice(i0,Math.max(i0+1,i1));
 }
 const slices=[];
 let acc=0;
 for(const [s0,s1] of clip.slices||[[0,clip.duration]]){
   const len=s1-s0,segStart=acc,segEnd=acc+len;
   acc=segEnd;
   const lo=Math.max(a,segStart),hi=Math.min(b,segEnd);
   if(hi>lo+1e-6)slices.push([s0+(lo-segStart),s0+(hi-segStart)]);
 }
 return {...clip,duration:Math.max(0.15,span),notes,peaks,slices:slices.length?slices:[[0,Math.max(0.15,span)]]};
}

// Lossless dual-staff / polyphonic pianoDocument editor for timeline ripple-cut, crop, silence, pitch-shift & single-note repair
export function rebuildPianoDocFromNotes(templateDoc,rawNotes,totalBeats,barLen=4){
 const original=templateDoc.format==='studio-score';
 const beats=original?totalBeats:Math.max(0.25,+totalBeats.toFixed(6));
 const step=Math.max(0.5,barLen||4);
 // Correcting one pitch must not replace a pickup or a meter change with 4/4.
 const measures=original&&beats===templateDoc.beats?templateDoc.measures.slice():[];
 let at=measures.at(-1)?.end??0;
 while(at<beats-1e-7){
   const end=Math.min(beats,+(at+step).toFixed(6));
   measures.push({bar:measures.length+1,label:String(measures.length+1),beat:at,end});
   at=end;
 }
 if(!measures.length)measures.push({bar:1,label:'1',beat:0,end:beats});
 const sorted=rawNotes
   .filter(n=>original?n.length>0&&n.beat<beats:n.length>1e-5&&n.beat<beats-1e-6)
   .map(n=>original?{...n,beat:Math.max(0,n.beat),length:n.beat+n.length<=beats?n.length:beats-n.beat}:
     {...n,beat:Math.max(0,+n.beat.toFixed(6)),length:Math.max(0.04,+Math.min(n.length,beats-n.beat).toFixed(6))})
   .sort((a,b)=>a.beat-b.beat||(a.hand??0)-(b.hand??0)||a.midi-b.midi);
 let bi=0;
 const notes=sorted.map(n=>{
   while(bi+1<measures.length&&n.beat>=measures[bi].end-1e-7)bi++;
   return {
     hand:n.hand??0,
     voice:n.voice||String((n.hand??0)+1),
     midi:Math.max(original?0:21,Math.min(original?127:108,Math.round(n.midi))),
     beat:n.beat,
     length:n.length,
     bar:bi,
     label:measures[bi].label,
     offset:+(n.beat-measures[bi].beat).toFixed(6)
   };
 });
 return {
   ...templateDoc,
   playOrder:null,
   writtenMeasures:undefined,
   beats,
   measures,
   notes
 };
}

export function editPianoDocByTime(doc,firstBar,lastBar,bpm,op,aSec=0,bSec=0,extra=null){
 if(!doc?.measures?.length)return doc;
 const original=doc.format==='studio-score';
 const f=Math.max(1,Math.min(doc.measures.length,firstBar||1));
 const l=Math.max(f,Math.min(doc.measures.length,lastBar||doc.measures.length));
 const fromBeat=doc.measures[f-1].beat,toBeat=doc.measures[l-1].end,sliceBeats=Math.max(0.25,toBeat-fromBeat);
 const barLen=Math.max(1,doc.measures[f-1].end-doc.measures[f-1].beat||4);
 const beatRate=Math.max(20,bpm||doc.bpm||100)/60;
 const aBeat=Math.max(0,Math.min(sliceBeats,Math.min(aSec,bSec)*beatRate));
 const bBeat=Math.max(aBeat,Math.min(sliceBeats,Math.max(aSec,bSec)*beatRate));

 const local=doc.notes
   .filter(n=>n.beat>=fromBeat-1e-7&&n.beat<toBeat-1e-7)
   .map(n=>({
     hand:n.hand??0,
     voice:n.voice||String((n.hand??0)+1),
     midi:n.midi,
     beat:n.beat-fromBeat,
     length:Math.min(n.length,toBeat-n.beat)
   }));

 if(op==='cut'){
   const cut=bBeat-aBeat;
   if(cut<0.02||cut>=sliceBeats-0.02)return doc;
   const next=[];
   for(const n of local){
     const end=n.beat+n.length;
     if(end<=aBeat+1e-6)next.push(n);
     else if(n.beat>=bBeat-1e-6)next.push({...n,beat:n.beat-cut});
     else if(n.beat<aBeat-0.04)next.push({...n,length:aBeat-n.beat});
   }
   return rebuildPianoDocFromNotes(doc,next,Math.max(0.25,sliceBeats-cut),barLen);
 }
 if(op==='crop'){
   const span=bBeat-aBeat;
   if(span<0.04)return doc;
   const next=local
     .filter(n=>n.beat+n.length>aBeat+1e-6&&n.beat<bBeat-1e-6)
     .map(n=>{
       const s=Math.max(aBeat,n.beat),e=Math.min(bBeat,n.beat+n.length);
       return {...n,beat:s-aBeat,length:e-s};
     });
   return rebuildPianoDocFromNotes(doc,next,Math.max(0.25,span),barLen);
 }
 if(op==='silence'){
   if(bBeat-aBeat<0.02)return doc;
   const next=[];
   for(const n of local){
     const end=n.beat+n.length;
     if(end<=aBeat+1e-6||n.beat>=bBeat-1e-6)next.push(n);
     else if(n.beat<aBeat-0.04)next.push({...n,length:aBeat-n.beat});
   }
   return rebuildPianoDocFromNotes(doc,next,sliceBeats,barLen);
 }
 if(op==='shiftPitch'){
   const semi=Number(extra)||0;
   if(bBeat-aBeat<0.02||!semi)return doc;
   const next=local.map(n=>{
     const mid=n.beat+Math.min(n.length,0.25)*0.5;
     return (mid>=aBeat-1e-4&&mid<=bBeat+1e-4)?{...n,midi:Math.max(original?0:21,Math.min(original?127:108,n.midi+semi))}:n;
   });
   return rebuildPianoDocFromNotes(doc,next,sliceBeats,barLen);
 }
 if(op==='syncNotes'&&Array.isArray(extra)){
   const next=extra.map(cn=>({
     hand:cn.hand??0,
     voice:String((cn.hand??0)+1),
     midi:cn.midi,
     beat:Math.max(0,cn.startSec*beatRate),
     length:original?cn.durSec*beatRate:Math.max(0.05,cn.durSec*beatRate)
   }));
   const maxEnd=next.reduce((m,n)=>Math.max(m,n.beat+n.length),sliceBeats);
   return rebuildPianoDocFromNotes(doc,next,maxEnd,barLen);
 }
 return doc;
}

// Local pitch adjustment (e.g. ±12 octave or ±1 semitone) on a selected middle interval
export function shiftRangePitch(clip,selStart,selEnd,semitones){
 const a=Math.min(selStart,selEnd),b=Math.max(selStart,selEnd);
 if(b-a<0.02||!semitones)return clip;
 const notes=clip.notes.map(n=>{
   const mid=n.startSec+Math.min(n.durSec,0.2)*0.5;
   if(mid>=a-1e-4&&mid<=b+1e-4){
     return {...n,midi:Math.max(24,Math.min(96,n.midi+semitones))};
   }
   return {...n};
 });
 return {...clip,notes};
}

export function bestTransposeForWhiteKeys(notes){
 if(!notes.length)return 0;
 let bestShift=0,bestScore=-Infinity;
 for(let shift=-6;shift<=6;shift++){
   let score=0;
   for(const n of notes){
     const m=n.midi+shift,pc=((m%12)+12)%12;
     const w=Math.max(0.1,n.durSec);
     if(WHITE_TO_DEG.has(pc))score+=w*2.2;
     else score-=w*1.5;
     if(m>=60&&m<=72)score+=w*0.55;
   }
   score-=Math.abs(shift)*0.04;
   if(score>bestScore){bestScore=score;bestShift=shift}
 }
 return bestShift;
}

function midiToTilePitch(midi){
 const pc=((midi%12)+12)%12;
 const deg=WHITE_TO_DEG.has(pc)?WHITE_TO_DEG.get(pc):SNAP_DEG[pc];
 if(deg===0&&midi>=69)return 7; // High Do 1'
 return deg;
}

export function convertClipToJianpu(clip,options={}){
 const trimStart=Math.max(0,options.trimStart??0);
 const trimEnd=Math.min(clip.duration,options.trimEnd??clip.duration);
 const bpm=Math.max(20,Math.min(400,Number(options.bpm||clip.bpm||108)));
 const source=options.grid===undefined||options.grid==='source';
 const ppq=source?960:Math.round(1/([1,.5,.25,.125,.0625].includes(Number(options.grid))?Number(options.grid):.5));

 const picked=clip.notes
   .filter(n=>n.startSec+n.durSec>trimStart&&n.startSec<trimEnd)
   .map(n=>{
     const s=Math.max(trimStart,n.startSec);
     const e=Math.min(trimEnd,n.startSec+n.durSec);
     return {startSec:s-trimStart,durSec:e-s,midi:n.midi};
   });

 if(!picked.length)return {text:'',shift:0,noteCount:0,truncated:false};
 const lead=source?0:picked[0].startSec;
 picked.forEach(n=>{n.startSec=Math.max(0,n.startSec-lead)});

 const beatFactor=bpm/60;
 const totalTicks=Math.round((trimEnd-trimStart)*beatFactor*ppq);
 const hasDualVoice=options.preservePolyphony&&clip.notes.some(n=>n.hand===1);
 const pickHand=h=>clip.notes
   .filter(n=>(n.hand??0)===h&&n.startSec+n.durSec>trimStart&&n.startSec<trimEnd)
   .map(n=>{const s=Math.max(trimStart,n.startSec),e=Math.min(trimEnd,n.startSec+n.durSec);return {startSec:Math.max(0,s-trimStart-lead),durSec:e-s,midi:n.midi,hand:h}});

 const trOpt=options.transpose;
 const isPhrase=trOpt==='phrase';
 const isAuto=isPhrase||trOpt==='auto'||trOpt===undefined;
 const manual=isAuto?null:(Number(trOpt)||0);
 const keyPool=(hasDualVoice?[...pickHand(0),...pickHand(1)]:picked).map(n=>({
   midi:n.midi,
   hand:n.hand??0,
   beat:n.startSec*beatFactor,
   length:Math.max(0.05,n.durSec*beatFactor),
   bar:Math.floor(n.startSec*beatFactor/4)
 }));
 const key=chooseTileKey(keyPool,0,manual,{mode:isPhrase?'phrase':'playable'});
 const shift=key.shift;

 // Format helper supporting optional simultaneous dyads (1+3) per track
 function formatVoiceEvents(voiceNotes,totalTicks,hand=0){
   const seqInput=voiceNotes.map(n=>({
     midi:n.midi,
     hand,
     beat:n.startSec*beatFactor,
     length:Math.max(0.05,n.durSec*beatFactor),
     bar:Math.floor(n.startSec*beatFactor/4)
   }));
   const projected=projectNoteSequence(seqInput,key,true);
   const byGrid=new Map();
   for(let idx=0;idx<voiceNotes.length;idx++){
     const n=voiceNotes[idx];
     const tick=Math.round(n.startSec*beatFactor*ppq),dur=Math.max(1,Math.round(n.durSec*beatFactor*ppq));
     const pitch=projected.items[idx]?.pitch??midiToTilePitch(n.midi+shift);
     if(options.preservePolyphony){
       let g=byGrid.get(tick);
       if(!g)byGrid.set(tick,g={tick,dur,pitches:new Set()});
       g.dur=Math.max(g.dur,dur);
       if(g.pitches.size<2)g.pitches.add(pitch);
     }else{
       const prev=byGrid.get(tick);
       if(!prev||dur>prev.dur||(dur===prev.dur&&pitch>prev.pitch))byGrid.set(tick,{tick,dur,pitch});
     }
   }
   const events=[...byGrid.values()].sort((a,b)=>a.tick-b.tick),tokens=[];
   let at=0,emitted=0,truncated=false;
   function append(symbol,ticks){
     while(ticks>0){
       if(tokens.length>=509){truncated=true;return}
       if(at>0&&at%(4*ppq)===0)tokens.push('|');
       const step=Math.min(ticks,4*ppq-at%(4*ppq));tokens.push(formatTicks(symbol,step,ppq));
       at+=step;ticks-=step;if(symbol!=='0')symbol='-';
     }
   }
   for(const [i,n] of events.entries()){
     append('0',n.tick-at);if(truncated)break;
     const span=events[i+1]?events[i+1].tick-n.tick:n.dur;
     const sym=n.pitches?[...n.pitches].sort((a,b)=>a-b).map(p=>pitches[p][0]).join('+'):pitches[n.pitch][0];
     append(sym,Math.min(span,n.dur));if(truncated)break;
     emitted+=n.pitches?n.pitches.size:1;
   }
   if(source&&!truncated)append('0',totalTicks-at);
   while(tokens.at(-1)==='|')tokens.pop();
   const bars=[];let curBar=[];
   for(const t of tokens){
     if(t==='|'){bars.push(curBar.join(' '));curBar=[]}
     else curBar.push(t);
   }
   if(curBar.length)bars.push(curBar.join(' '));
   const lines=[];
   for(let i=0;i<bars.length;i+=4)lines.push(bars.slice(i,i+4).join(' | '));
   return {text:lines.join('\n'),noteCount:emitted,truncated,pivotFolds:projected.pivotFolds};
 }

 if(hasDualVoice){
   const leadRes=formatVoiceEvents(pickHand(0),totalTicks,0);
   const accNotes=pickHand(1);
   const accRes=accNotes.length?formatVoiceEvents(accNotes,totalTicks,1):{text:'',noteCount:0,truncated:false,pivotFolds:0};
   return {
     text:leadRes.text,
     accompanimentText:accRes.text,
     hasAccompaniment:true,
     shift,
     ...(key.sections?.length>1?{keySections:key.sections}:{}),
     pivotFolds:leadRes.pivotFolds+accRes.pivotFolds,
     noteCount:leadRes.noteCount+accRes.noteCount,
     truncated:leadRes.truncated||accRes.truncated,
     bpm
   };
 }

 const monoRes=formatVoiceEvents(picked,totalTicks,0);
 return {text:monoRes.text,shift,...(key.sections?.length>1?{keySections:key.sections}:{}),pivotFolds:monoRes.pivotFolds,noteCount:monoRes.noteCount,truncated:monoRes.truncated,bpm};
}
