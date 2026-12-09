import {formatTicks} from './note-duration.js';
// Song importer (Audio PCM pitch transcription, Standard MIDI File parser, and score clips)
// plus non-destructive timeline trim, middle-section splice/pitch-adjust, and Jianpu converter.
import {pitches,tileMidi} from './model.js';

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
 if(parts.length>2)throw Error('此 MIDI 含 '+parts.length+' 个演奏声部，请仅导出要铺砖的两轨。');
 if(parts.length===2||poly||whole){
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
   const labels=parts.map(p=>'MIDI '+(byChannel?'通道 ':'轨 ')+(p+1));
   const warnings=['按 MIDI 中的轨或通道分声部，手别未标注。'];
   if(!meters.length)warnings.push('未标拍号，按四拍分节。');
   if(new Set(tempos.map(t=>t.us)).size>1)warnings.push('多段速度统一按当前 BPM。');
   let bi=0;const events=notes.map(n=>{const beat=n.t0/division;while(bi+1<measures.length&&beat>=measures[bi].end-1e-8)bi++;
     return {hand:parts.indexOf(byChannel?n.ch:n.tr),voice:String(n.ch+1),midi:n.midi,beat,length:(n.t1-n.t0)/division,bar:bi,label:String(bi+1)};
   });
   pianoDocument={format:'midi',labels,notes:events,measures,beats,bpm:Math.round(6e7/tempos[0].us*10)/10,warnings};
 }
 return {kind:'midi',duration,bpm,notes:timed,peaks:[],slices:[[0,duration]],pianoDocument};

}

export function clipFromScore(score,bpm=116.4){
 const secPerBeat=60/Math.max(20,bpm);
 const notes=(score?.notes||[]).map(n=>({
   startSec:n.beat*secPerBeat,
   durSec:Math.max(0.08,(n.length||1)*secPerBeat),
   midi:tileMidi[n.pitch]??60
 }));
 const duration=Math.max(1,(score?.beats||4)*secPerBeat);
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

 const shift=options.transpose==='auto'||options.transpose===undefined
   ?bestTransposeForWhiteKeys(picked)
   :Number(options.transpose)||0;

 // Quantize onto beat grid
 const beatFactor=bpm/60;
 const byGrid=new Map();
 for(const n of picked){
   const tick=Math.round(n.startSec*beatFactor*ppq),dur=Math.max(1,Math.round(n.durSec*beatFactor*ppq));
   const pitch=midiToTilePitch(n.midi+shift),prev=byGrid.get(tick);
   if(!prev||dur>prev.dur||(dur===prev.dur&&pitch>prev.pitch))byGrid.set(tick,{tick,dur,pitch});
 }
 const events=[...byGrid.values()].sort((a,b)=>a.tick-b.tick),tokens=[];
 let at=0,emitted=0,truncated=false;
 function append(symbol,ticks){
   while(ticks>0){
     if(tokens.length>=509){truncated=true;return}
     if(at>0&&at%(4*ppq)===0)tokens.push('|');
     const n=Math.min(ticks,4*ppq-at%(4*ppq));tokens.push(formatTicks(symbol,n,ppq));
     at+=n;ticks-=n;if(symbol!=='0')symbol='-';
   }
 }
 for(const [i,n] of events.entries()){
   append('0',n.tick-at);if(truncated)break;
   const span=events[i+1]?events[i+1].tick-n.tick:n.dur;
   append(pitches[n.pitch][0],Math.min(span,n.dur));if(truncated)break;
   emitted++;
 }
 if(source&&!truncated)append('0',Math.round((trimEnd-trimStart)*beatFactor*ppq)-at);
 while(tokens.at(-1)==='|')tokens.pop();

 // Format neatly with line breaks every 4 measures
 const bars=[];let curBar=[];
 for(const t of tokens){
   if(t==='|'){bars.push(curBar.join(' '));curBar=[]}
   else curBar.push(t);
 }
 if(curBar.length)bars.push(curBar.join(' '));
 const lines=[];
 for(let i=0;i<bars.length;i+=4)lines.push(bars.slice(i,i+4).join(' | '));
 return {text:lines.join('\n'),shift,noteCount:emitted,truncated,bpm};
}
