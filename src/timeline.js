// Interactive Ghibli-palette timeline clipper: supports start/end trim handles
// AND dragging inside the track to select a middle section for ripple-cut or local pitch shift.
import {pitches} from './model.js';

const DEG_MAP=[0,0,1,2,2,3,3,4,4,5,6,6];

export function createTimeline(canvas,onChange){
 const ctx=canvas.getContext('2d');
 let w=0,h=0,clip=null,trimStart=0,trimEnd=0,sel=null,playhead=null,drag=null;
 const padX=16,rulerH=22;

 const timeToX=t=>{
   const dur=Math.max(0.1,clip?.duration||1);
   return padX+(t/dur)*Math.max(1,w-padX*2);
 };
 const xToTime=x=>{
   const dur=Math.max(0.1,clip?.duration||1);
   const ratio=Math.max(0,Math.min(1,(x-padX)/Math.max(1,w-padX*2)));
   return +(ratio*dur).toFixed(2);
 };

 function setClip(nextClip,keepTrim=false){
   clip=nextClip;
   const dur=clip?.duration||0;
   if(!keepTrim||trimEnd<=0||trimEnd>dur){
     trimStart=0;trimEnd=dur;
   }else{
     trimStart=Math.max(0,Math.min(trimStart,dur-0.1));
     trimEnd=Math.max(trimStart+0.1,Math.min(trimEnd,dur));
   }
   sel=null;playhead=null;
   draw();
   onChange?.({trimStart,trimEnd,sel});
 }

 function setTrim(a,b,notify=true){
   if(!clip)return;
   const dur=clip.duration;
   trimStart=Math.max(0,Math.min(dur-0.1,Math.min(a,b)));
   trimEnd=Math.max(trimStart+0.1,Math.min(dur,Math.max(a,b)));
   draw();
   if(notify)onChange?.({trimStart,trimEnd,sel});
 }

 function clearSelection(notify=true){
   sel=null;draw();
   if(notify)onChange?.({trimStart,trimEnd,sel});
 }

 function draw(){
   if(!w||!h)return;
   ctx.clearRect(0,0,w,h);

   // Warm cream paper background
   ctx.fillStyle='#fbf6e8';
   ctx.fillRect(0,0,w,h);
   ctx.fillStyle='#f2ead6';
   ctx.fillRect(0,0,w,rulerH);
   ctx.strokeStyle='#e3d7bc';
   ctx.lineWidth=1;
   ctx.beginPath();ctx.moveTo(0,rulerH);ctx.lineTo(w,rulerH);ctx.stroke();

   if(!clip){
     ctx.font='600 13px "PingFang SC",sans-serif';
     ctx.fillStyle='#867c68';ctx.textAlign='center';ctx.textBaseline='middle';
     ctx.fillText('导入音频、MIDI 或选择示例后，可在此拖动截取片段或裁剪中间段落',w/2,(h+rulerH)/2);
     return;
   }

   const dur=Math.max(0.1,clip.duration);
   const trackTop=rulerH+6,trackH=Math.max(30,h-rulerH-12);

   // Time ruler ticks
   const rawStep=dur/8;
   const steps=[0.5,1,2,5,10,15,30,60,120];
   const tickStep=steps.find(s=>s>=rawStep)||120;
   ctx.font='700 10.5px ui-rounded,ui-monospace,monospace';
   ctx.fillStyle='#7d7462';ctx.textAlign='center';ctx.textBaseline='middle';
   for(let t=0;t<=dur+1e-6;t+=tickStep){
     const x=timeToX(t);
     ctx.strokeStyle='#dfd3b7';
     ctx.beginPath();ctx.moveTo(x,rulerH-5);ctx.lineTo(x,h);ctx.stroke();
     const mm=Math.floor(t/60),ss=(t%60).toFixed(tickStep<1?1:0).padStart(tickStep<1?4:2,'0');
     ctx.fillText(mm>0?mm+':'+ss:t.toFixed(tickStep<1?1:0)+'s',x,rulerH/2);
   }

   // Audio waveform silhouette (when audio imported)
   if(clip.peaks?.length){
     const midY=trackTop+trackH/2,ampH=trackH*0.42;
     ctx.fillStyle='rgba(116, 174, 126, 0.28)';
     const barW=Math.max(1.2,(w-padX*2)/clip.peaks.length);
     for(let i=0;i<clip.peaks.length;i++){
       const x=padX+i*((w-padX*2)/clip.peaks.length);
       const bh=Math.max(1.5,clip.peaks[i]*ampH);
       ctx.fillRect(x,midY-bh,barW*0.85,bh*2);
     }
   }

   // Pitch note blocks
   if(clip.notes?.length){
     const midis=clip.notes.map(n=>n.midi);
     const lo=Math.min(...midis)-2,hi=Math.max(lo+12,Math.max(...midis)+2);
     const split=clip.kind==='piano';
     if(split){ctx.fillStyle='#928979';ctx.fillRect(padX,trackTop+trackH/2,w-2*padX,1)}
     for(const n of clip.notes){
       const x0=timeToX(n.startSec),x1=Math.max(x0+3,timeToX(n.startSec+n.durSec));
       const norm=(n.midi-lo)/(hi-lo);
       const y=split?trackTop+n.hand*trackH/2+trackH/2-6-norm*(trackH/2-12):trackTop+trackH-8-norm*(trackH-16);
       const pc=((n.midi%12)+12)%12,deg=DEG_MAP[pc];
       ctx.fillStyle=split?(n.hand?'#dfaf6d':'#6bb8a5'):pitches[deg][2];
       ctx.beginPath();
       ctx.roundRect(x0,y-4,x1-x0,8,3.5);
       ctx.fill();
       ctx.strokeStyle='rgba(72,58,38,0.22)';
       ctx.lineWidth=0.8;ctx.stroke();
     }
   }

   // Middle selection band (for cutting or adjusting a middle section)
   if(sel&&sel[1]-sel[0]>0.04){
     const sx0=timeToX(sel[0]),sx1=timeToX(sel[1]);
     ctx.fillStyle='rgba(236, 133, 86, 0.2)';
     ctx.fillRect(sx0,rulerH,sx1-sx0,h-rulerH);
     ctx.strokeStyle='#d97242';
     ctx.lineWidth=1.6;
     ctx.setLineDash([4,3]);
     ctx.strokeRect(sx0,rulerH+1,sx1-sx0,h-rulerH-2);
     ctx.setLineDash([]);
   }

   // Dimmed trim curtains outside [trimStart, trimEnd]
   const tx0=timeToX(trimStart),tx1=timeToX(trimEnd);
   ctx.fillStyle='rgba(128, 116, 92, 0.24)';
   if(tx0>padX)ctx.fillRect(0,rulerH,tx0,h-rulerH);
   if(tx1<w-padX)ctx.fillRect(tx1,rulerH,w-tx1,h-rulerH);

   // Active trim frame & tactile handles
   ctx.strokeStyle='#55ad6d';
   ctx.lineWidth=2;
   ctx.strokeRect(tx0,rulerH+1,Math.max(2,tx1-tx0),h-rulerH-2);

   for(const x of [tx0,tx1]){
     ctx.fillStyle='#55ad6d';
     ctx.beginPath();ctx.roundRect(x-5,rulerH+trackH/2-14,10,28,5);ctx.fill();
     ctx.fillStyle='#fffdf6';
     ctx.fillRect(x-1,rulerH+trackH/2-6,2,12);
   }

   // Playhead needle
   if(playhead!==null&&playhead>=0&&playhead<=dur){
     const px=timeToX(playhead);
     ctx.strokeStyle='#db6a3b';ctx.lineWidth=2;
     ctx.beginPath();ctx.moveTo(px,rulerH);ctx.lineTo(px,h);ctx.stroke();
   }
 }

 function localX(e){return e.clientX-canvas.getBoundingClientRect().left}

 canvas.onpointerdown=e=>{
   if(!clip||e.button!==0)return;
   const x=localX(e),tx0=timeToX(trimStart),tx1=timeToX(trimEnd);
   let mode='select';
   if(Math.abs(x-tx0)<11)mode='start';
   else if(Math.abs(x-tx1)<11)mode='end';
   const t=xToTime(x);
   drag={mode,t0:t,moved:false};
   if(mode==='select')sel=null;
   canvas.setPointerCapture(e.pointerId);
   draw();
 };

 canvas.onpointermove=e=>{
   if(!clip)return;
   const x=localX(e),tx0=timeToX(trimStart),tx1=timeToX(trimEnd);
   if(!drag){
     canvas.style.cursor=Math.abs(x-tx0)<11||Math.abs(x-tx1)<11?'ew-resize':'crosshair';
     return;
   }
   const t=xToTime(x);
   if(Math.abs(t-drag.t0)>0.03)drag.moved=true;
   if(drag.mode==='start'){
     trimStart=Math.max(0,Math.min(trimEnd-0.15,t));
   }else if(drag.mode==='end'){
     trimEnd=Math.min(clip.duration,Math.max(trimStart+0.15,t));
   }else if(drag.moved){
     const a=Math.max(0,Math.min(drag.t0,t)),b=Math.min(clip.duration,Math.max(drag.t0,t));
     sel=b-a>=0.06?[a,b]:null;
   }
   draw();
   onChange?.({trimStart,trimEnd,sel});
 };

 canvas.onpointerup=()=>{
   if(!drag)return;
   if(drag.mode==='select'&&!drag.moved)sel=null;
   drag=null;draw();
   onChange?.({trimStart,trimEnd,sel});
 };
 canvas.onpointercancel=()=>{drag=null;draw()};

 new ResizeObserver(()=>{
   const r=canvas.parentElement.getBoundingClientRect();
   w=Math.max(240,r.width);h=Math.max(108,r.height);
   const d=devicePixelRatio||1;
   canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
   ctx.setTransform(d,0,0,d,0,0);
   draw();
 }).observe(canvas.parentElement);

 return {
   setClip,
   setTrim,
   clearSelection,
   setPlayhead(t){playhead=t;draw()},
   getState:()=>({clip,trimStart,trimEnd,sel}),
   draw
 };
}
