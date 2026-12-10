// 1D Paper-Strip Music Box visualizer & spacing inspector (C4-C5 8-tooth comb).
// Shows punch holes, piano decay resonance tails, staggered pluck pairs, and playhead.
import {pitches} from './model.js';
import {measuresOf} from './phrase-index.js';

export function createMusicBoxStrip(canvas){
 if(!canvas)return null;
 const ctx=canvas.getContext('2d');
 let currentScore=null,currentCfg=null,playheadBeat=null,scrollBeat=0;
 let dragX=null,dragStartBeat=0;

 const MARGIN_LEFT=52,MARGIN_RIGHT=18,PAD_TOP=18,PAD_BOTTOM=18;

 function visibleSpanBeats(w){
   if(!currentScore)return 16;
   const total=Math.max(4,currentScore.beats||16);
   const targetPxPerBeat=26;
   const fitBeats=Math.max(8,(w-MARGIN_LEFT-MARGIN_RIGHT)/targetPxPerBeat);
   return Math.min(total,Math.max(8,fitBeats));
 }

 function clampScroll(w){
   if(!currentScore)return;
   const total=Math.max(4,currentScore.beats||16),vis=visibleSpanBeats(w);
   scrollBeat=Math.max(0,Math.min(Math.max(0,total-vis),scrollBeat));
 }

 function draw(){
   if(!canvas||canvas.offsetParent===null)return;
   const dpr=window.devicePixelRatio||1;
   const rect=canvas.getBoundingClientRect();
   const w=Math.max(260,Math.round(rect.width||640)),h=Math.max(108,Math.round(rect.height||124));
   if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
     canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
   }
   ctx.setTransform(dpr,0,0,dpr,0,0);
   ctx.clearRect(0,0,w,h);

   // Warm music-box punch-card paper background
   ctx.fillStyle='#fbf4e4';
   ctx.fillRect(0,0,w,h);
   ctx.strokeStyle='#e3d4b7';
   ctx.lineWidth=1;
   ctx.strokeRect(0.5,0.5,w-1,h-1);

   // Top & bottom paper sprocket feed dots
   ctx.fillStyle='#e5d7bc';
   for(let x=MARGIN_LEFT+8;x<w-10;x+=18){
     ctx.beginPath();ctx.arc(x,6.5,1.7,0,Math.PI*2);ctx.fill();
     ctx.beginPath();ctx.arc(x,h-6.5,1.7,0,Math.PI*2);ctx.fill();
   }

   const innerW=w-MARGIN_LEFT-MARGIN_RIGHT;
   const innerH=h-PAD_TOP-PAD_BOTTOM;
   const rowGap=innerH/7;
   const yOf=pitch=>PAD_TOP+(7-pitch)*rowGap;

   // Left comb header block
   ctx.fillStyle='#f3e8cf';
   ctx.fillRect(1,1,MARGIN_LEFT-4,h-2);
   ctx.strokeStyle='#dfd0b2';
   ctx.beginPath();ctx.moveTo(MARGIN_LEFT-3.5,1);ctx.lineTo(MARGIN_LEFT-3.5,h-1);ctx.stroke();

   // 8 horizontal C4-C5 comb tooth lines
   ctx.font='600 10.5px "Nunito", "PingFang SC", sans-serif';
   ctx.textBaseline='middle';
   for(let p=0;p<8;p++){
     const y=yOf(p),[deg,name,color]=pitches[p];
     ctx.strokeStyle=p===0||p===7?'#d5c3a1':'#e8dcc2';
     ctx.lineWidth=p===0||p===7?1.1:0.85;
     ctx.beginPath();ctx.moveTo(MARGIN_LEFT,y);ctx.lineTo(w-MARGIN_RIGHT,y);ctx.stroke();

     ctx.fillStyle=color;
     ctx.beginPath();ctx.arc(10,y,3.2,0,Math.PI*2);ctx.fill();
     ctx.fillStyle='#5b4d3b';
     ctx.fillText(deg+' '+name,17,y+0.5);
   }

   if(!currentScore?.notes?.length)return;
   clampScroll(w);
   const total=Math.max(4,currentScore.beats||16);
   const vis=visibleSpanBeats(w);
   const xOf=beat=>MARGIN_LEFT+((beat-scrollBeat)/vis)*innerW;

   ctx.save();
   ctx.beginPath();
   ctx.rect(MARGIN_LEFT-2,2,innerW+4,h-4);
   ctx.clip();

   // Measure lines & numbers
   const bars=currentScore.measures?.length?currentScore.measures:measuresOf(currentScore);
   ctx.font='500 9.5px "Nunito", sans-serif';
   for(const bar of bars){
     if(bar.beat<scrollBeat-4||bar.beat>scrollBeat+vis+1)continue;
     const bx=xOf(bar.beat);
     if(bx>=MARGIN_LEFT-1){
       ctx.strokeStyle='#d6c5a3';
       ctx.lineWidth=1;
       ctx.setLineDash([3,3]);
       ctx.beginPath();ctx.moveTo(bx,PAD_TOP-5);ctx.lineTo(bx,h-PAD_BOTTOM+5);ctx.stroke();
       ctx.setLineDash([]);
       ctx.fillStyle='#8c7a5f';
       ctx.fillText(String(bar.label??bar.bar),bx+3,PAD_TOP-6);
     }
   }

   // Staggered pluck connector threads (low tooth -> high melody tooth)
   const pairs=currentScore.texture?.stripAudit?.staggerPairs||[];
   ctx.strokeStyle='rgba(116, 158, 134, 0.65)';
   ctx.lineWidth=1.4;
   for(const pr of pairs){
     if(pr.leadBeat<scrollBeat-1||pr.pluckBeat>scrollBeat+vis+1)continue;
     const x1=xOf(pr.pluckBeat),y1=yOf(pr.pluckPitch);
     const x2=xOf(pr.leadBeat),y2=yOf(pr.leadPitch);
     ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
   }

   // Piano decay resonance tails + punch holes
   for(const n of currentScore.notes){
     if(n.beat+n.length<scrollBeat-1||n.beat>scrollBeat+vis+1)continue;
     const x=xOf(n.beat),y=yOf(n.pitch);
     const isLead=n.parts?n.parts.some(p=>p.role==='lead'):String(n.part||'').includes('主旋律');
     const isPluck=n.parts?.some(p=>p.boxKind==='pluck');
     const tailEnd=xOf(n.beat+Math.min(2.2,Math.max(0.45,n.length||0.8)));

     // Soft piano sustain halo
     const grad=ctx.createLinearGradient(x,y,Math.max(x+6,tailEnd),y);
     grad.addColorStop(0,isLead?'rgba(214, 104, 72, 0.28)':'rgba(90, 145, 120, 0.26)');
     grad.addColorStop(1,'rgba(251, 244, 228, 0)');
     ctx.strokeStyle=grad;
     ctx.lineWidth=isLead?4.4:3.6;
     ctx.lineCap='round';
     ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(Math.max(x+5,tailEnd),y);ctx.stroke();

     // Physical paper punch hole
     const isRevoiced=n.parts?.some(p=>p.revoiced);
     const isAltered=n.written?.some(w=>w.alteration);
     ctx.fillStyle=isLead?'#d46543':isPluck?'#4d8b74':'#6fa189';
     ctx.beginPath();
     ctx.arc(x,y,isLead?3.7:3.1,0,Math.PI*2);
     ctx.fill();
     ctx.strokeStyle='#fffaf0';
     ctx.lineWidth=1;
     ctx.stroke();

     // Punchline-style pitch-adjustment / DP-revoicing outer ring marker
     if(isRevoiced||isAltered){
       ctx.strokeStyle='#d49b2a';
       ctx.lineWidth=1.35;
       ctx.beginPath();
       ctx.arc(x,y,(isLead?3.7:3.1)+1.8,0,Math.PI*2);
       ctx.stroke();
     }
   }

   // Live playhead
   if(playheadBeat!==null&&playheadBeat>=0){
     const px=xOf(playheadBeat);
     ctx.strokeStyle='#c95534';
     ctx.lineWidth=1.8;
     ctx.beginPath();ctx.moveTo(px,4);ctx.lineTo(px,h-4);ctx.stroke();
   }
   ctx.restore();

   // Mini scrollbar indicator when strip exceeds viewport
   if(total>vis+0.5){
     const barW=Math.max(24,(vis/total)*innerW);
     const barX=MARGIN_LEFT+(scrollBeat/(total-vis))*(innerW-barW);
     ctx.fillStyle='rgba(138, 118, 88, 0.28)';
     ctx.beginPath();
     ctx.roundRect(barX,h-4.5,barW,2.6,1.3);
     ctx.fill();
   }
 }

 canvas.addEventListener('wheel',e=>{
   if(!currentScore)return;
   const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;
   if(!delta)return;
   scrollBeat+=delta*0.035;
   draw();
 },{passive:true});

 canvas.addEventListener('pointerdown',e=>{
   dragX=e.clientX;dragStartBeat=scrollBeat;
   canvas.setPointerCapture?.(e.pointerId);
 });
 canvas.addEventListener('pointermove',e=>{
   if(dragX===null||!currentScore)return;
   const rect=canvas.getBoundingClientRect();
   const innerW=Math.max(120,rect.width-MARGIN_LEFT-MARGIN_RIGHT);
   const vis=visibleSpanBeats(rect.width);
   scrollBeat=dragStartBeat-((e.clientX-dragX)/innerW)*vis;
   draw();
 });
 canvas.addEventListener('pointerup',()=>{dragX=null});
 canvas.addEventListener('pointercancel',()=>{dragX=null});
 window.addEventListener('resize',draw);

 return {
   setScore(score,cfg){
     const changed=!currentScore||Math.abs((score?.beats||0)-(currentScore?.beats||0))>2;
     currentScore=score;currentCfg=cfg;
     if(changed)scrollBeat=0;
     draw();
   },
   setPlayhead(seconds){
     if(seconds===null||seconds===undefined||!currentCfg||!currentScore){
       playheadBeat=null;draw();return;
     }
     const bpm=Math.max(20,Number(currentCfg.bpm)||116.4);
     playheadBeat=seconds*bpm/60;
     const rect=canvas.getBoundingClientRect();
     const vis=visibleSpanBeats(rect.width||640);
     if(playheadBeat<scrollBeat||playheadBeat>scrollBeat+vis*0.88){
       scrollBeat=Math.max(0,playheadBeat-vis*0.15);
     }
     draw();
   },
   draw
 };
}
