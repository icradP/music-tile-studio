// Studio-grade zoomable audio/MIDI timeline & OpenNBS-style piano-roll note editor.
// Supports anchor-centered wheel/slider zoom, minimap scrollbar, ruler playhead scrubbing,
// beat/grid snapping, fine In/Out trim handles, middle-section selection, and interactive
// single-note drag (pitch / onset / duration), double-click add, and right-click/key delete.
import {pitches} from './model.js';

const DEG_MAP=[0,0,1,2,2,3,3,4,4,5,6,6];
const IS_BLACK=[0,1,0,1,0,0,1,0,1,0,1,0];
const NOTE_NAMES=['C','♯C','D','♯D','E','F','♯F','G','♯G','A','♯A','B'];
const JIANPU_NAMES=['1','♯1','2','♯2','3','4','♯4','5','♯5','6','♯6','7'];

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const midiLabel=m=>NOTE_NAMES[((m%12)+12)%12]+(Math.floor(m/12)-1);

export function createTimeline(canvas,onChange,callbacks={}){
 const ctx=canvas.getContext('2d');
 let w=0,h=0,clip=null,trimStart=0,trimEnd=0,sel=null,playhead=null,drag=null;
 let zoom=1,viewStart=0,tool='range',snapBeats=0,bpmRef=116.4;
 let selectedNote=-1,hoverNote=-1,hoverEdge=false,hoverAction=null;
 let floatingBtns=[];
 const undoStack=[];

 const rulerH=24;
 const padRight=16;
 const padLeft=()=>tool==='note'?42:16;
 const minimapH=()=>zoom>1.02?14:0;
 const trackArea=()=>{
  const pl=padLeft(),mm=minimapH();
  const top=rulerH+5,height=Math.max(36,h-rulerH-mm-10);
  const width=Math.max(1,w-pl-padRight);
  return {pl,top,height,width,mm};
 };

 function dur(){return Math.max(0.1,clip?.duration||1)}
 function viewSpan(){return dur()/zoom}
 function clampView(){
  const d=dur(),span=d/zoom;
  viewStart=clamp(viewStart,0,Math.max(0,d-span));
 }

 const timeToX=t=>{
  const {pl,width}=trackArea();
  return pl+((t-viewStart)/viewSpan())*width;
 };
 const xToRawTime=x=>{
  const {pl,width}=trackArea();
  const ratio=clamp((x-pl)/width,0,1);
  return viewStart+ratio*viewSpan();
 };
 function snapTime(t,altKey=false){
  const d=dur();
  const clamped=clamp(t,0,d);
  if(altKey||!snapBeats||snapBeats<=0)return +clamped.toFixed(3);
  const beatSec=60/Math.max(20,bpmRef||clip?.bpm||116.4);
  const step=beatSec*snapBeats;
  return +clamp(Math.round(clamped/step)*step,0,d).toFixed(3);
 }

 function pitchBounds(){
  if(!clip?.notes?.length)return {lo:57,hi:76};
  let minM=127,maxM=0;
  for(const n of clip.notes){if(n.midi<minM)minM=n.midi;if(n.midi>maxM)maxM=n.midi}
  const pad=tool==='note'?4:2;
  const lo=clamp(minM-pad,21,96);
  const hi=clamp(Math.max(lo+12,maxM+pad),lo+12,108);
  return {lo,hi};
 }

 function noteRect(n,bounds,area){
  const {top,height}=area;
  const split=clip.kind==='piano'&&tool!=='note';
  const x0=timeToX(n.startSec);
  const x1=Math.max(x0+(tool==='note'?7:3.5),timeToX(n.startSec+Math.max(0.04,n.durSec)));
  const spanM=Math.max(1,bounds.hi-bounds.lo);
  if(split){
   const norm=(n.midi-bounds.lo)/spanM;
   const y=top+(n.hand?height/2:0)+height/2-6-norm*(height/2-12);
   return {x0,x1,y:y-4,nh:8};
  }
  const rowH=clamp(height/(spanM+1),5.5,16);
  const norm=clamp((n.midi-bounds.lo)/spanM,0,1);
  const cy=top+height-8-norm*(height-16);
  return {x0,x1,y:cy-rowH/2,nh:Math.max(6.5,rowH)};
 }

 function yToMidi(y,bounds,area){
  const {top,height}=area;
  const norm=clamp((top+height-8-y)/Math.max(1,height-16),0,1);
  return clamp(Math.round(bounds.lo+norm*(bounds.hi-bounds.lo)),21,108);
 }

 function notify(){
  onChange?.({
   trimStart,
   trimEnd,
   sel,
   zoom,
   viewStart,
   tool,
   snapBeats,
   playhead,
   selectedNote:selectedNote>=0&&clip?.notes?.[selectedNote]?clip.notes[selectedNote]:null,
   selectedNoteIndex:selectedNote,
   canUndo:undoStack.length>0
  });
 }

 function pushUndo(){
  if(!clip?.notes)return;
  undoStack.push({
   notes:clip.notes.map(n=>({...n})),
   trimStart,
   trimEnd,
   duration:clip.duration
  });
  if(undoStack.length>50)undoStack.shift();
 }

 function undo(){
  const snap=undoStack.pop();
  if(!snap||!clip)return false;
  clip.notes=snap.notes;
  clip.duration=snap.duration;
  trimStart=snap.trimStart;
  trimEnd=snap.trimEnd;
  selectedNote=-1;
  clampView();
  draw();
  callbacks.onNotesEdited?.(clip);
  notify();
  return true;
 }

 function setClip(nextClip,keepTrim=false){
  clip=nextClip;
  bpmRef=clip?.bpm||bpmRef;
  const d=clip?.duration||0;
  if(!keepTrim||trimEnd<=0||trimEnd>d){
   trimStart=0;trimEnd=d;
   zoom=1;viewStart=0;
  }else{
   trimStart=clamp(trimStart,0,Math.max(0,d-0.05));
   trimEnd=clamp(trimEnd,trimStart+0.05,d);
   clampView();
  }
  sel=null;playhead=null;selectedNote=-1;hoverNote=-1;
  undoStack.length=0;
  draw();
  notify();
 }

 function setTrim(a,b,shouldNotify=true){
  if(!clip)return;
  const d=clip.duration;
  trimStart=+clamp(Math.min(a,b),0,Math.max(0,d-0.05)).toFixed(3);
  trimEnd=+clamp(Math.max(a,b),trimStart+0.05,d).toFixed(3);
  draw();
  if(shouldNotify)notify();
 }

 function setZoom(nextZoom,anchorTime=null){
  if(!clip)return;
  const oldSpan=viewSpan();
  const anchor=anchorTime??(playhead!==null?playhead:viewStart+oldSpan*0.5);
  const rel=clamp((anchor-viewStart)/oldSpan,0,1);
  zoom=clamp(nextZoom,1,24);
  const newSpan=viewSpan();
  viewStart=anchor-rel*newSpan;
  clampView();
  draw();
  notify();
 }

 function focusTime(targetTime,targetZoom=8){
  if(!clip)return;
  zoom=clamp(Math.max(zoom,targetZoom),1,24);
  viewStart=targetTime-viewSpan()*0.35;
  clampView();
  draw();
  notify();
 }

 function clearSelection(shouldNotify=true){
  sel=null;draw();
  if(shouldNotify)notify();
 }

 function deleteSelectedNote(){
  if(!clip?.notes||selectedNote<0||selectedNote>=clip.notes.length)return false;
  pushUndo();
  clip.notes.splice(selectedNote,1);
  selectedNote=-1;hoverNote=-1;
  draw();
  callbacks.onNotesEdited?.(clip);
  notify();
  return true;
 }

 function hitTestNote(x,y){
  if(!clip?.notes?.length)return {idx:-1,edge:false};
  const area=trackArea(),bounds=pitchBounds();
  for(let i=clip.notes.length-1;i>=0;i--){
   const r=noteRect(clip.notes[i],bounds,area);
   if(x>=r.x0-2&&x<=r.x1+3&&y>=r.y-2&&y<=r.y+r.nh+2){
    const edge=tool==='note'&&(r.x1-x<=Math.min(8,Math.max(4,(r.x1-r.x0)*0.32)));
    return {idx:i,edge};
   }
  }
  return {idx:-1,edge:false};
 }

 function draw(){
  if(!w||!h)return;
  ctx.clearRect(0,0,w,h);

  // Warm cream background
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
   ctx.fillText('导入音频、MIDI 或选择示例后，可放大时间轴精细裁剪或拖拽单音修音',w/2,(h+rulerH)/2);
   return;
  }

  const d=dur(),span=viewSpan(),viewEnd=viewStart+span;
  const area=trackArea(),{pl,top:trackTop,height:trackH,width:trackW,mm}=area;
  const bounds=pitchBounds();

  // Clip drawing to track viewport
  ctx.save();
  ctx.beginPath();
  ctx.rect(pl,0,trackW,h-mm);
  ctx.clip();

  // Piano-roll horizontal pitch lanes in 'note' edit mode
  if(tool==='note'){
   const spanM=Math.max(1,bounds.hi-bounds.lo);
   const laneH=clamp(trackH/(spanM+1),5.5,16);
   for(let m=bounds.lo;m<=bounds.hi;m++){
    const norm=(m-bounds.lo)/spanM;
    const cy=trackTop+trackH-8-norm*(trackH-16);
    const black=IS_BLACK[((m%12)+12)%12];
    if(black){
     ctx.fillStyle='rgba(148,134,106,0.09)';
     ctx.fillRect(pl,cy-laneH/2,trackW,laneH);
    }else if(((m%12)+12)%12===0){
     ctx.strokeStyle='rgba(125,166,118,0.28)';
     ctx.lineWidth=1;
     ctx.beginPath();ctx.moveTo(pl,cy+laneH/2);ctx.lineTo(pl+trackW,cy+laneH/2);ctx.stroke();
    }
   }
  }

  // Beat grid lines when zoomed in or snap active
  const beatSec=60/Math.max(20,bpmRef||clip.bpm||116.4);
  const beatPx=(beatSec/span)*trackW;
  if(beatPx>=10){
   const sub=beatPx>=48?(snapBeats||0.25):1;
   const stepSec=beatSec*Math.max(0.25,sub);
   const firstStep=Math.floor(viewStart/stepSec)*stepSec;
   for(let t=firstStep;t<=viewEnd+1e-6;t+=stepSec){
    if(t<viewStart-1e-6)continue;
    const x=timeToX(t);
    const beatNum=Math.round(t/beatSec*1000)/1000;
    const isBar=Math.abs(beatNum%4)<1e-3;
    const isBeat=Math.abs(beatNum%1)<1e-3;
    ctx.strokeStyle=isBar?'rgba(145,128,96,0.34)':isBeat?'rgba(175,158,124,0.22)':'rgba(195,180,148,0.14)';
    ctx.lineWidth=isBar?1.15:0.75;
    ctx.beginPath();ctx.moveTo(x,rulerH);ctx.lineTo(x,h-mm);ctx.stroke();
   }
  }

  // Adaptive time ruler major & minor ticks
  const rawStep=span/Math.max(4,Math.floor(trackW/90));
  const steps=[0.05,0.1,0.2,0.25,0.5,1,2,5,10,15,30,60,120];
  const tickStep=steps.find(s=>s>=rawStep)||120;
  const minorStep=tickStep/5;
  const firstMinor=Math.floor(viewStart/minorStep)*minorStep;
  ctx.strokeStyle='#d6c8a9';ctx.lineWidth=1;
  for(let t=firstMinor;t<=viewEnd+1e-6;t+=minorStep){
   if(t<0||t>d+1e-6)continue;
   const x=timeToX(t);
   ctx.beginPath();ctx.moveTo(x,rulerH-3.5);ctx.lineTo(x,rulerH);ctx.stroke();
  }
  ctx.font='700 10.5px ui-rounded,ui-monospace,monospace';
  ctx.fillStyle='#6f6654';ctx.textAlign='center';ctx.textBaseline='middle';
  const firstMajor=Math.floor(viewStart/tickStep)*tickStep;
  const digits=tickStep<0.1?2:tickStep<1?1:0;
  for(let t=firstMajor;t<=viewEnd+1e-6;t+=tickStep){
   if(t<-1e-6||t>d+1e-6)continue;
   const tt=Math.max(0,t),x=timeToX(tt);
   ctx.strokeStyle='#dfd3b7';
   ctx.beginPath();ctx.moveTo(x,rulerH-6);ctx.lineTo(x,h-mm);ctx.stroke();
   const mins=Math.floor(tt/60),secs=(tt%60).toFixed(digits);
   const labelStr=mins>0?mins+':'+secs.padStart(digits?3+digits:2,'0'):tt.toFixed(digits)+'s';
   ctx.fillText(labelStr,x,rulerH/2);
  }

  // Audio waveform silhouette (viewport-sliced)
  if(clip.peaks?.length){
   const midY=trackTop+trackH/2,ampH=trackH*0.42,nPeaks=clip.peaks.length;
   const i0=Math.max(0,Math.floor((viewStart/d)*nPeaks)-1);
   const i1=Math.min(nPeaks-1,Math.ceil((viewEnd/d)*nPeaks)+1);
   const barW=Math.max(1.2,(d/span)*trackW/nPeaks);
   ctx.fillStyle='rgba(116, 174, 126, 0.28)';
   for(let i=i0;i<=i1;i++){
    const t=(i/nPeaks)*d,x=timeToX(t);
    const bh=Math.max(1.5,clip.peaks[i]*ampH);
    ctx.fillRect(x,midY-bh,Math.max(1,barW*0.85),bh*2);
   }
  }

  // Pitch note blocks (OpenNBS style interactive blocks)
  if(clip.notes?.length){
   const split=clip.kind==='piano'&&tool!=='note';
   if(split){ctx.fillStyle='#928979';ctx.fillRect(pl,trackTop+trackH/2,trackW,1)}
   for(let i=0;i<clip.notes.length;i++){
    const n=clip.notes[i];
    if(n.startSec+n.durSec<viewStart-0.05||n.startSec>viewEnd+0.05)continue;
    const r=noteRect(n,bounds,area);
    const pc=((n.midi%12)+12)%12,deg=DEG_MAP[pc];
    const isSel=i===selectedNote,isHov=i===hoverNote;
    ctx.fillStyle=clip.kind==='piano'?(n.hand?'#dfaf6d':'#6bb8a5'):pitches[deg][2];
    ctx.beginPath();
    ctx.roundRect(r.x0,r.y,Math.max(3.5,r.x1-r.x0),r.nh,Math.min(4,r.nh/2));
    ctx.fill();
    ctx.strokeStyle=isSel?'#d95f2b':isHov?'#4e7d52':'rgba(72,58,38,0.28)';
    ctx.lineWidth=isSel?2.1:isHov?1.5:0.85;
    ctx.stroke();

    if(tool==='note'&&(r.x1-r.x0)>=16&&r.nh>=8.5){
     ctx.font='800 9px ui-rounded,sans-serif';
     ctx.fillStyle='#3b3125';ctx.textAlign='left';ctx.textBaseline='middle';
     const tag=JIANPU_NAMES[pc]+(n.midi>=72?"'":n.midi<60?',':'');
     ctx.fillText(tag,r.x0+4,r.y+r.nh/2+0.5);
     ctx.fillStyle='rgba(72,58,38,0.28)';
     ctx.fillRect(r.x1-3,r.y+2,1.5,Math.max(2,r.nh-4));
    }
   }
   if(tool==='note'&&clip.notes[0]){
    const r0=noteRect(clip.notes[0],bounds,area);
    canvas.dataset.firstNote=Math.round((r0.x0+r0.x1)/2)+','+Math.round(r0.y+r0.nh/2);
   }else delete canvas.dataset.firstNote;
  }else delete canvas.dataset.firstNote;

  // Middle selection band + resizable side grips + floating quick-cut bar
  floatingBtns=[];
  if(sel&&sel[1]-sel[0]>0.03){
   const sx0=timeToX(sel[0]),sx1=timeToX(sel[1]);
   ctx.fillStyle='rgba(236, 133, 86, 0.22)';
   ctx.fillRect(sx0,rulerH,sx1-sx0,h-rulerH-mm);
   ctx.strokeStyle='#d96a38';
   ctx.lineWidth=1.8;
   ctx.setLineDash([4,3]);
   ctx.strokeRect(sx0,rulerH+1,Math.max(2,sx1-sx0),h-rulerH-mm-2);
   ctx.setLineDash([]);

   // Tactile orange side grips for fine-tuning selection start/end
   for(const sx of [sx0,sx1]){
    if(sx>=pl-8&&sx<=pl+trackW+8){
     ctx.fillStyle='#d96a38';
     ctx.beginPath();
     ctx.roundRect(sx-4,rulerH+trackH/2-12,8,24,4);
     ctx.fill();
     ctx.fillStyle='#fffaf2';
     ctx.fillRect(sx-0.8,rulerH+trackH/2-5,1.6,10);
    }
   }

   // Floating quick action pills inside canvas when not actively dragging
   if(!drag&&w>=340){
    const items=[
     ['cut','切除拼接',true],
     ['silence','清空留白',false],
     ['crop','仅留此段',false]
    ];
    ctx.font='800 11px "PingFang SC",ui-rounded,sans-serif';
    const gap=5,padBtn=9,bh=21;
    const widths=items.map(([,label])=>Math.ceil(ctx.measureText(label).width)+padBtn*2);
    const totalW=widths.reduce((a,b)=>a+b,0)+gap*(items.length-1)+10;
    const centerSel=(Math.max(pl,sx0)+Math.min(pl+trackW,sx1))/2;
    const barX=clamp(centerSel-totalW/2,pl+4,Math.max(pl+4,pl+trackW-totalW-4));
    const barY=rulerH+5;
    ctx.fillStyle='rgba(255, 251, 241, 0.96)';
    ctx.strokeStyle='rgba(217, 106, 56, 0.55)';
    ctx.lineWidth=1.2;
    ctx.beginPath();ctx.roundRect(barX,barY,totalW,bh+6,13);ctx.fill();ctx.stroke();

    let curX=barX+5;
    for(let i=0;i<items.length;i++){
     const [act,label,primary]=items[i],bw=widths[i],by=barY+3;
     const isHov=hoverAction===act;
     ctx.fillStyle=primary?(isHov?'#c75320':'#db6531'):(isHov?'#efe3c8':'#f6eedb');
     ctx.beginPath();ctx.roundRect(curX,by,bw,bh,10.5);ctx.fill();
     ctx.fillStyle=primary?'#fffdf8':'#4f4332';
     ctx.textAlign='center';ctx.textBaseline='middle';
     ctx.fillText(label,curX+bw/2,by+bh/2+0.5);
     floatingBtns.push({action:act,x:curX,y:by,w:bw,h:bh});
     curX+=bw+gap;
    }
   }
  }

  // Dimmed trim curtains outside [trimStart, trimEnd]
  const tx0=timeToX(trimStart),tx1=timeToX(trimEnd);
  ctx.fillStyle='rgba(120, 108, 84, 0.25)';
  if(tx0>pl)ctx.fillRect(pl,rulerH,Math.min(trackW,tx0-pl),h-rulerH-mm);
  if(tx1<pl+trackW)ctx.fillRect(Math.max(pl,tx1),rulerH,pl+trackW-Math.max(pl,tx1),h-rulerH-mm);

  // Active trim frame & In/Out handles
  ctx.strokeStyle='#4ea365';
  ctx.lineWidth=2;
  ctx.strokeRect(tx0,rulerH+1,Math.max(2,tx1-tx0),h-rulerH-mm-2);

  for(const [idx,x] of [[0,tx0],[1,tx1]]){
   if(x<pl-12||x>pl+trackW+12)continue;
   ctx.fillStyle='#4ea365';
   // Top bracket flag on ruler boundary
   ctx.beginPath();
   ctx.roundRect(idx===0?x-2:x-8,rulerH,10,12,3);
   ctx.fill();
   // Center tactile grip
   ctx.beginPath();
   ctx.roundRect(x-5.5,rulerH+trackH/2-15,11,30,5.5);
   ctx.fill();
   ctx.fillStyle='#fffdf6';
   ctx.fillRect(x-1,rulerH+trackH/2-7,2,14);
  }

  // Playhead cursor needle + top triangle head
  if(playhead!==null&&playhead>=0&&playhead<=d){
   const px=timeToX(playhead);
   if(px>=pl-4&&px<=pl+trackW+4){
    ctx.strokeStyle='#db6a3b';ctx.lineWidth=2;
    ctx.beginPath();ctx.moveTo(px,4);ctx.lineTo(px,h-mm);ctx.stroke();
    ctx.fillStyle='#db6a3b';
    ctx.beginPath();
    ctx.moveTo(px-5.5,2);ctx.lineTo(px+5.5,2);ctx.lineTo(px,9);ctx.closePath();
    ctx.fill();
   }
  }

  // Floating live tooltip badge during trim / selection / note / scrub drag
  if(drag&&(drag.mode==='start'||drag.mode==='end'||drag.mode==='sel-start'||drag.mode==='sel-end'||drag.mode==='scrub'||drag.mode==='note-move'||drag.mode==='note-resize')){
   let badgeText='',bx=pl+40;
   if(drag.mode==='start'||drag.mode==='end'){
    const tVal=drag.mode==='start'?trimStart:trimEnd;
    const beatVal=(tVal/beatSec)+1;
    badgeText=(drag.mode==='start'?'起点 ':'终点 ')+tVal.toFixed(2)+'s · 第 '+beatVal.toFixed(2)+' 拍';
    bx=timeToX(tVal);
   }else if((drag.mode==='sel-start'||drag.mode==='sel-end')&&sel){
    const tVal=drag.mode==='sel-start'?sel[0]:sel[1];
    badgeText='选区 '+sel[0].toFixed(2)+'s – '+sel[1].toFixed(2)+'s（'+(sel[1]-sel[0]).toFixed(2)+'s）';
    bx=timeToX(tVal);
   }else if(drag.mode==='scrub'&&playhead!==null){
    badgeText='播放头 '+playhead.toFixed(2)+'s';
    bx=timeToX(playhead);
   }else if(selectedNote>=0&&clip.notes?.[selectedNote]){
    const n=clip.notes[selectedNote];
    badgeText=midiLabel(n.midi)+' · '+n.startSec.toFixed(2)+'s ('+n.durSec.toFixed(2)+'s)';
    bx=timeToX(n.startSec);
   }
   if(badgeText){
    ctx.font='700 10.5px ui-rounded,ui-monospace,monospace';
    const tw=ctx.measureText(badgeText).width+14;
    const rx=clamp(bx-tw/2,pl+2,pl+trackW-tw-2);
    ctx.fillStyle='rgba(58, 49, 36, 0.92)';
    ctx.beginPath();ctx.roundRect(rx,rulerH+4,tw,19,9.5);ctx.fill();
    ctx.fillStyle='#fffaf0';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(badgeText,rx+tw/2,rulerH+13.5);
   }
  }

  ctx.restore();

  // Left Piano Key Pitch Gutter when in 'note' mode
  if(tool==='note'){
   ctx.fillStyle='#f4ecda';
   ctx.fillRect(0,rulerH,pl,h-rulerH-mm);
   ctx.strokeStyle='#ded1b3';
   ctx.beginPath();ctx.moveTo(pl,rulerH);ctx.lineTo(pl,h-mm);ctx.stroke();

   const spanM=Math.max(1,bounds.hi-bounds.lo);
   const stepM=spanM>24?2:1;
   ctx.font='700 9.5px ui-rounded,ui-monospace,monospace';
   ctx.textAlign='right';ctx.textBaseline='middle';
   for(let m=bounds.lo;m<=bounds.hi;m+=stepM){
    const pc=((m%12)+12)%12;
    if(IS_BLACK[pc]&&spanM>16)continue;
    const norm=(m-bounds.lo)/spanM;
    const cy=trackTop+trackH-8-norm*(trackH-16);
    if(cy<rulerH+7||cy>h-mm-6)continue;
    ctx.fillStyle=pc===0?'#2e6c3e':'#6d624f';
    ctx.fillText(pc===0?midiLabel(m):JIANPU_NAMES[pc],pl-5,cy);
   }
  }

  // Bottom Minimap Overview Scrollbar when zoomed in (zoom > 1)
  if(mm>0){
   const my=h-mm;
   ctx.fillStyle='#efe6d0';
   ctx.fillRect(0,my,w,mm);
   ctx.strokeStyle='#ded2b6';
   ctx.beginPath();ctx.moveTo(0,my);ctx.lineTo(w,my);ctx.stroke();

   // Trim highlight inside minimap
   const mx0=(trimStart/d)*w,mx1=(trimEnd/d)*w;
   ctx.fillStyle='rgba(85, 173, 109, 0.22)';
   ctx.fillRect(mx0,my+1,Math.max(2,mx1-mx0),mm-2);

   // Active viewport thumb
   const vx0=(viewStart/d)*w,vw=Math.max(18,(span/d)*w);
   ctx.fillStyle='rgba(116, 102, 78, 0.42)';
   ctx.beginPath();ctx.roundRect(clamp(vx0,0,w-vw),my+2.5,vw,mm-5,4.5);ctx.fill();
  }
 }

 function localPos(e){
  const r=canvas.getBoundingClientRect();
  return {x:e.clientX-r.left,y:e.clientY-r.top};
 }

 canvas.oncontextmenu=e=>{
  if(!clip)return;
  const {x,y}=localPos(e);
  const hit=hitTestNote(x,y);
  if(hit.idx>=0){
   e.preventDefault();
   selectedNote=hit.idx;
   deleteSelectedNote();
  }
 };

 canvas.ondblclick=e=>{
  if(!clip)return;
  const {x,y}=localPos(e),area=trackArea();
  if(y<=rulerH||y>=h-area.mm)return;
  const hit=hitTestNote(x,y);
  if(hit.idx>=0){
   if(tool==='note'){
    selectedNote=hit.idx;
    deleteSelectedNote();
   }
   return;
  }
  if(tool==='note'){
   const bounds=pitchBounds();
   const midi=yToMidi(y,bounds,area);
   const startSec=snapTime(xToRawTime(x),e.altKey);
   const beatSec=60/Math.max(20,bpmRef||clip.bpm||116.4);
   const durSec=+Math.max(0.08,Math.min(beatSec*0.5,dur()-startSec)).toFixed(3);
   pushUndo();
   if(!clip.notes)clip.notes=[];
   const noteObj={midi,startSec,durSec,hand:0};
   clip.notes.push(noteObj);
   clip.notes.sort((a,b)=>a.startSec-b.startSec||a.midi-b.midi);
   selectedNote=clip.notes.indexOf(noteObj);
   callbacks.onNoteAudition?.(midi);
   callbacks.onNotesEdited?.(clip);
   draw();
   notify();
  }
 };

 function hitFloatingBtn(x,y){
  for(const b of floatingBtns){
   if(x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h)return b;
  }
  return null;
 }

 canvas.onpointerdown=e=>{
  if(!clip)return;
  const {x,y}=localPos(e),area=trackArea(),d=dur();

  // Middle mouse button pans viewport
  if(e.button===1){
   e.preventDefault();
   drag={mode:'pan',x0:x,viewStart0:viewStart};
   canvas.setPointerCapture(e.pointerId);
   return;
  }
  if(e.button!==0)return;

  // Floating quick-cut / silence / crop button inside canvas
  const fBtn=hitFloatingBtn(x,y);
  if(fBtn&&sel&&sel[1]-sel[0]>=0.04){
   e.preventDefault();
   callbacks.onSelectionAction?.(fBtn.action,[sel[0],sel[1]]);
   return;
  }

  // Bottom minimap scrollbar drag
  if(area.mm>0&&y>=h-area.mm){
   const targetCenter=(x/Math.max(1,w))*d;
   viewStart=targetCenter-viewSpan()*0.5;
   clampView();
   drag={mode:'minimap'};
   canvas.setPointerCapture(e.pointerId);
   draw();notify();
   return;
  }

  // Top ruler playhead scrub
  if(y<=rulerH){
   playhead=snapTime(xToRawTime(x),e.altKey);
   drag={mode:'scrub'};
   canvas.setPointerCapture(e.pointerId);
   callbacks.onScrub?.(playhead);
   draw();notify();
   return;
  }

  // Resizable orange selection handles (check before trim handles when selection exists)
  if(sel&&sel[1]-sel[0]>0.03){
   const sx0=timeToX(sel[0]),sx1=timeToX(sel[1]);
   if(Math.abs(x-sx0)<8){
    drag={mode:'sel-start',x0:x,orig:sel[0]};
    canvas.setPointerCapture(e.pointerId);draw();return;
   }
   if(Math.abs(x-sx1)<8){
    drag={mode:'sel-end',x0:x,orig:sel[1]};
    canvas.setPointerCapture(e.pointerId);draw();return;
   }
  }

  const tx0=timeToX(trimStart),tx1=timeToX(trimEnd);
  if(Math.abs(x-tx0)<10){
   drag={mode:'start',x0:x,orig:trimStart,moved:false};
   canvas.setPointerCapture(e.pointerId);
   draw();return;
  }
  if(Math.abs(x-tx1)<10){
   drag={mode:'end',x0:x,orig:trimEnd,moved:false};
   canvas.setPointerCapture(e.pointerId);
   draw();return;
  }

  // Check note hit in OpenNBS 'note' mode
  const hit=hitTestNote(x,y);
  if(tool==='note'&&hit.idx>=0){
   selectedNote=hit.idx;
   const n=clip.notes[hit.idx];
   callbacks.onNoteAudition?.(n.midi);
   drag={
    mode:hit.edge?'note-resize':'note-move',
    x0:x,
    y0:y,
    origStart:n.startSec,
    origDur:n.durSec,
    origMidi:n.midi,
    lastAuditionMidi:n.midi,
    undoSaved:false,
    bounds:pitchBounds()
   };
   canvas.setPointerCapture(e.pointerId);
   draw();notify();
   return;
  }

  // Range select inside track
  selectedNote=hit.idx;
  const t=snapTime(xToRawTime(x),true);
  drag={mode:'select',t0:t,moved:false};
  sel=null;
  canvas.setPointerCapture(e.pointerId);
  draw();notify();
 };

 canvas.onpointermove=e=>{
  if(!clip)return;
  const {x,y}=localPos(e),area=trackArea(),d=dur();

  if(!drag){
   const fBtn=hitFloatingBtn(x,y);
   if((fBtn?.action||null)!==hoverAction){hoverAction=fBtn?.action||null;draw()}
   if(fBtn){canvas.style.cursor='pointer';return}
   if(area.mm>0&&y>=h-area.mm){canvas.style.cursor='ew-resize';return}
   if(y<=rulerH){canvas.style.cursor='pointer';return}
   if(sel&&sel[1]-sel[0]>0.03){
    const sx0=timeToX(sel[0]),sx1=timeToX(sel[1]);
    if(Math.abs(x-sx0)<8||Math.abs(x-sx1)<8){canvas.style.cursor='ew-resize';return}
   }
   const tx0=timeToX(trimStart),tx1=timeToX(trimEnd);
   if(Math.abs(x-tx0)<10||Math.abs(x-tx1)<10){
    canvas.style.cursor='ew-resize';
    return;
   }
   const hit=hitTestNote(x,y);
   if(hit.idx!==hoverNote||hit.edge!==hoverEdge){
    hoverNote=hit.idx;hoverEdge=hit.edge;draw();
   }
   if(tool==='note'&&hit.idx>=0){
    canvas.style.cursor=hit.edge?'ew-resize':'grab';
   }else{
    canvas.style.cursor='crosshair';
   }
   return;
  }

  if(drag.mode==='pan'){
   const dt=((drag.x0-x)/area.width)*viewSpan();
   viewStart=drag.viewStart0+dt;
   clampView();draw();notify();
   return;
  }
  if(drag.mode==='minimap'){
   const targetCenter=(x/Math.max(1,w))*d;
   viewStart=targetCenter-viewSpan()*0.5;
   clampView();draw();notify();
   return;
  }
  if(drag.mode==='scrub'){
   playhead=snapTime(xToRawTime(x),e.altKey);
   callbacks.onScrub?.(playhead);
   draw();notify();
   return;
  }

  // Fine damping factor when holding Shift
  const damp=e.shiftKey?0.25:1;
  const rawT=xToRawTime(x);

  if(drag.mode==='start'){
   const damped=drag.orig+(rawT-xToRawTime(drag.x0))*damp;
   trimStart=clamp(snapTime(damped,e.altKey),0,Math.max(0,trimEnd-0.05));
   playhead=trimStart;
   draw();notify();
   return;
  }
  if(drag.mode==='end'){
   const damped=drag.orig+(rawT-xToRawTime(drag.x0))*damp;
   trimEnd=clamp(snapTime(damped,e.altKey),Math.min(d,trimStart+0.05),d);
   draw();notify();
   return;
  }
  if(drag.mode==='sel-start'&&sel){
   const damped=drag.orig+(rawT-xToRawTime(drag.x0))*damp;
   sel=[clamp(snapTime(damped,e.altKey),0,Math.max(0,sel[1]-0.04)),sel[1]];
   draw();notify();
   return;
  }
  if(drag.mode==='sel-end'&&sel){
   const damped=drag.orig+(rawT-xToRawTime(drag.x0))*damp;
   sel=[sel[0],clamp(snapTime(damped,e.altKey),Math.min(d,sel[0]+0.04),d)];
   draw();notify();
   return;
  }
  if(drag.mode==='note-move'&&selectedNote>=0&&clip.notes?.[selectedNote]){
   const dxPx=x-drag.x0,dyPx=y-drag.y0;
   if(Math.hypot(dxPx,dyPx)<3&&!drag.undoSaved)return;
   if(!drag.undoSaved){pushUndo();drag.undoSaved=true}
   const n=clip.notes[selectedNote];
   const dt=(dxPx/area.width)*viewSpan()*damp;
   n.startSec=clamp(snapTime(drag.origStart+dt,e.altKey),0,Math.max(0,d-n.durSec));
   const nextMidi=yToMidi(y,drag.bounds,area);
   if(nextMidi!==n.midi){
    n.midi=nextMidi;
    if(nextMidi!==drag.lastAuditionMidi){
     drag.lastAuditionMidi=nextMidi;
     callbacks.onNoteAudition?.(nextMidi);
    }
   }
   draw();notify();
   return;
  }
  if(drag.mode==='note-resize'&&selectedNote>=0&&clip.notes?.[selectedNote]){
   const dxPx=x-drag.x0;
   if(Math.abs(dxPx)<2&&!drag.undoSaved)return;
   if(!drag.undoSaved){pushUndo();drag.undoSaved=true}
   const n=clip.notes[selectedNote];
   const endT=snapTime(drag.origStart+drag.origDur+(dxPx/area.width)*viewSpan()*damp,e.altKey);
   n.durSec=+clamp(endT-n.startSec,0.04,Math.max(0.04,d-n.startSec)).toFixed(3);
   draw();notify();
   return;
  }

  // Range select
  if(Math.abs(rawT-drag.t0)>0.02)drag.moved=true;
  if(drag.moved){
   const tSnap=snapTime(rawT,e.altKey||!snapBeats);
   const a=clamp(Math.min(drag.t0,tSnap),0,d),b=clamp(Math.max(drag.t0,tSnap),0,d);
   sel=b-a>=0.04?[a,b]:null;
  }
  draw();notify();
 };

 canvas.onpointerup=()=>{
  if(!drag)return;
  const wasNoteEdit=(drag.mode==='note-move'||drag.mode==='note-resize')&&drag.undoSaved;
  if(drag.mode==='select'&&!drag.moved){
   sel=null;
  }
  drag=null;
  if(wasNoteEdit&&clip?.notes){
   const curObj=clip.notes[selectedNote];
   clip.notes.sort((a,b)=>a.startSec-b.startSec||a.midi-b.midi);
   selectedNote=clip.notes.indexOf(curObj);
   callbacks.onNotesEdited?.(clip);
  }
  draw();notify();
 };
 canvas.onpointercancel=()=>{drag=null;draw()};
 canvas.onpointerleave=()=>{if(!drag){hoverNote=-1;hoverEdge=false;draw()}};

 // DAW-style wheel zoom (anchor-centered at mouse pointer) & Shift/horizontal wheel pan
 canvas.onwheel=e=>{
  if(!clip)return;
  e.preventDefault();
  const {x}=localPos(e);
  if(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY)*1.1){
   const deltaPx=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;
   viewStart+=(deltaPx/Math.max(1,trackArea().width))*viewSpan()*0.65;
   clampView();draw();notify();
  }else{
   const anchor=xToRawTime(x);
   const factor=e.deltaY<0?1.22:1/1.22;
   setZoom(zoom*factor,anchor);
  }
 };

 canvas.tabIndex=0;
 canvas.onkeydown=e=>{
  if(!clip)return;
  if(e.key==='Delete'||e.key==='Backspace'){
   if(sel&&sel[1]-sel[0]>=0.04){
    e.preventDefault();
    callbacks.onSelectionAction?.(e.shiftKey?'silence':'cut',[sel[0],sel[1]]);
    return;
   }
   if(selectedNote>=0&&tool==='note'){
    e.preventDefault();deleteSelectedNote();return;
   }
  }else if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
   e.preventDefault();
   if(callbacks.onUndoRequest)callbacks.onUndoRequest();
   else undo();
  }else if(e.key==='['||e.key.toLowerCase()==='i'){
   if(playhead!==null&&playhead<trimEnd-0.05){e.preventDefault();setTrim(playhead,trimEnd)}
  }else if(e.key===']'||e.key.toLowerCase()==='o'){
   if(playhead!==null&&playhead>trimStart+0.05){e.preventDefault();setTrim(trimStart,playhead)}
  }
 };

 new ResizeObserver(()=>{
  const r=canvas.parentElement.getBoundingClientRect();
  w=Math.max(240,r.width);h=Math.max(126,r.height);
  const dpr=devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  ctx.setTransform(dpr,0,0,dpr,0,0);
  draw();
 }).observe(canvas.parentElement);

 return {
  setClip,
  setTrim,
  setZoom,
  zoomIn:()=>setZoom(zoom*1.45),
  zoomOut:()=>setZoom(zoom/1.45),
  resetZoom:()=>setZoom(1,0),
  focusStart:()=>focusTime(trimStart,8),
  focusSelection:()=>{
   if(!clip)return;
   const a=sel?sel[0]:trimStart,b=sel?sel[1]:trimEnd;
   const len=Math.max(0.2,b-a);
   zoom=clamp(dur()/(len*1.35),1,24);
   viewStart=a-viewSpan()*0.12;
   clampView();draw();notify();
  },
  setTool(nextTool){tool=nextTool==='note'?'note':'range';draw();notify()},
  setSnap(beats){snapBeats=Number(beats)||0;draw();notify()},
  setBpm(b){bpmRef=Number(b)||116.4;draw()},
  clearSelection,
  deleteSelectedNote,
  pushUndo,
  undo,
  setPlayhead(t){playhead=t;draw()},
  getState:()=>({
   clip,
   trimStart,
   trimEnd,
   sel,
   zoom,
   viewStart,
   tool,
   snapBeats,
   playhead,
   selectedNote:selectedNote>=0&&clip?.notes?.[selectedNote]?clip.notes[selectedNote]:null,
   canUndo:undoStack.length>0
  }),
  draw
 };
}
