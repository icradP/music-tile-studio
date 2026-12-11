import {worldCell,cellKey,cellStroke,cellBounds} from './area-grid.js';
import {BODY_SIZE,sweptBody,siteBounds} from './runner.js';
import {SIZE,TILE_STEP,snapTile,pitches,locate,routeLength} from './model.js';
import {moveSkeletonNode,slideSkeletonSegment,pullSegmentDetour} from './route-skeleton.js';

const fmtBrick=v=>Number((v/SIZE).toFixed(2)).toString();

export function createMap(canvas,get,actions){
 const ctx=canvas.getContext('2d'),stage=canvas.parentElement;
 let hover=null,pointer=null;
 let w=0,h=0,cx=0,cy=0,k=10,baseK=10,gesture=null,ghost=null,player=null,hot=[];
 let hoverNode=-1,hoverDetour=-1,hoverSeg=-1;
 const sx=x=>(x-cx)*k+w/2,sy=y=>(y-cy)*k+h/2;
 const world=(x,y)=>({x:(x-w/2)/k+cx,y:(y-h/2)/k+cy});
 const font=(n,b=600)=>b+' '+n+'px "Hiragino Maru Gothic ProN","PingFang SC","YouYuan","Rounded Mplus 1c",ui-rounded,sans-serif';

 function fit(section=false){
   const s=get(),local=section&&s.viewPath?.length;
   const bounds=siteBounds(local?s.viewPath:s.path,local?[]:s.tiles);
   if(!local&&s.restricted&&s.painted.size){
     const b=cellBounds(s.painted.values());Object.assign(bounds,{x:b.x*SIZE,y:b.y*SIZE,X:b.X*SIZE,Y:b.Y*SIZE});
   }
   if(s.edit&&!s.painted.size){brushView(true);return}
   const {x:x0,y:y0,X:x1,Y:y1}=bounds;
   k=Math.max(.03,Math.min(27,(w-92)/Math.max(8,x1-x0),(h-105)/Math.max(7,y1-y0)));baseK=k;
   cx=(x0+x1)/2;cy=(y0+y1)/2-3/k;draw();
 }
 function brushView(reset=false){
   k=baseK=Math.max(4.5,Math.min(8,w/80));if(reset){cx=2;cy=2}draw();
 }
 function line(a,b,color,width=1,dash=[]){
   ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.lineJoin='round';
   ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.setLineDash([]);
 }
 function dot(x,y,r,color){ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()}
 function box(x,y,b,l,r,fill,stroke,lw=1){
   ctx.beginPath();ctx.roundRect(x,y,b,l,Math.min(r,b/2,l/2));
   if(fill){ctx.fillStyle=fill;ctx.fill()}
   if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw;ctx.stroke()}
 }
 function label(str,x,y,col,size,bold,align='center'){
   ctx.font=font(size,bold);ctx.fillStyle=col;ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillText(str,x,y);
 }
 function drawStar(cx0,cy0,outerR,innerR,fill,stroke){
   ctx.beginPath();
   for(let i=0;i<10;i++){
     const r=i%2===0?outerR:innerR,ang=-Math.PI/2+i*Math.PI/5;
     const px=cx0+Math.cos(ang)*r,py=cy0+Math.sin(ang)*r;
     if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
   }
   ctx.closePath();
   if(fill){ctx.fillStyle=fill;ctx.fill()}
   if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1.2;ctx.lineJoin='round';ctx.stroke()}
 }
 function drawDaisy(x,y){
   for(let i=0;i<4;i++){
     const a=i*Math.PI/2+0.4;
     dot(x+Math.cos(a)*2.3,y+Math.sin(a)*2.3,1.6,'rgba(255,252,240,0.78)');
   }
   dot(x,y,1.4,'rgba(246,204,92,0.85)');
 }

 function drawAvatar(worldX,worldY,active){
   const x=sx(worldX),y=sy(worldY),brickPx=BODY_SIZE*k;
   if(brickPx>0){
     ctx.save();
     if(!active)ctx.setLineDash([4,3]);
     box(
       x-brickPx/2,y-brickPx/2,brickPx,brickPx,0,
       active?'rgba(255,248,205,0.28)':'rgba(255,252,240,0.16)',
       active?'rgba(235,148,72,0.85)':'rgba(90,158,104,0.6)',
       active?1.8:1.3
     );
     ctx.restore();
   }
   if(brickPx<8)return;
   const r=Math.min(18,brickPx*0.28);
   dot(x,y+1.8,r*1.12,'rgba(68,92,48,0.22)');
   if(active)dot(x,y,r*1.55,'rgba(255,244,186,0.52)');
   dot(x,y,r,'#fffdf5');
   ctx.strokeStyle=active?'#5a4b38':'#5c8d64';
   ctx.lineWidth=1.7;ctx.stroke();
   const eyeOff=r*0.32,eyeR=Math.max(0.9,r*0.14);
   dot(x-eyeOff,y+0.4,eyeR,'#493c2d');
   dot(x+eyeOff,y+0.4,eyeR,'#493c2d');
   ctx.beginPath();
   ctx.moveTo(x,y-r*0.92);
   ctx.quadraticCurveTo(x+r*0.65,y-r*1.65,x+r*0.95,y-r*1.15);
   ctx.quadraticCurveTo(x+r*0.48,y-r*0.8,x,y-r*0.92);
   ctx.fillStyle='#63b473';ctx.fill();
 }

 // Skeleton hit-testing helpers (in screen pixels)
 function hitSkeletonNode(s,ax,ay){
   if(!s.skeleton||!s.path?.length||s.viewPath)return -1;
   let best=-1,bestD=13.5;
   for(let i=0;i<s.path.length;i++){
     const d=Math.hypot(sx(s.path[i].x)-ax,sy(s.path[i].y)-ay);
     if(d<=bestD){bestD=d;best=i}
   }
   return best;
 }
 function hitDetourMidpoint(s,ax,ay){
   if(!s.skeleton||!s.segs?.length||s.viewSegs)return -1;
   for(let i=0;i<s.segs.length;i++){
     const seg=s.segs[i];
     if(seg.len*k<42||seg.len<SIZE*2)continue;
     const mx=sx((seg.a.x+seg.b.x)/2),my=sy((seg.a.y+seg.b.y)/2);
     if(Math.hypot(mx-ax,my-ay)<=10.5)return i;
   }
   return -1;
 }
 function hitSkeletonSegment(s,ax,ay){
   if(!s.skeleton||!s.segs?.length||s.viewSegs)return -1;
   let best=-1,bestD=9.5;
   for(let i=0;i<s.segs.length;i++){
     const seg=s.segs[i];
     const x0=sx(seg.a.x),y0=sy(seg.a.y),x1=sx(seg.b.x),y1=sy(seg.b.y);
     const minX=Math.min(x0,x1)+12,maxX=Math.max(x0,x1)-12;
     const minY=Math.min(y0,y1)+12,maxY=Math.max(y0,y1)-12;
     if(seg.dy===0){
       if(ax<Math.min(x0,x1)+6||ax>Math.max(x0,x1)-6)continue;
       const d=Math.abs(ay-y0);
       if(d<=bestD){bestD=d;best=i}
     }else{
       if(ay<Math.min(y0,y1)+6||ay>Math.max(y0,y1)-6)continue;
       const d=Math.abs(ax-x0);
       if(d<=bestD){bestD=d;best=i}
     }
     void minX;void maxX;void minY;void maxY;
   }
   return best;
 }

 function draw(){
   if(!w||!h)return;
   const s=get();ctx.clearRect(0,0,w,h);

   // Sunlit Ghibli meadow background
   const grad=ctx.createLinearGradient(0,0,w,h);
   grad.addColorStop(0,'#e1efd0');
   grad.addColorStop(0.52,'#cfe3b7');
   grad.addColorStop(1,'#c1d9a5');
   ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);

   const sun=ctx.createRadialGradient(w*0.16,h*0.12,10,w*0.16,h*0.12,Math.max(w,h)*0.65);
   sun.addColorStop(0,'rgba(255,250,224,0.45)');
   sun.addColorStop(1,'rgba(255,250,224,0)');
   ctx.fillStyle=sun;ctx.fillRect(0,0,w,h);

   const p0=world(0,0),p1=world(w,h);
   let brickStep=1;
   while(brickStep*SIZE*k<(s.edit?3:18))brickStep*=2;
   const unit=brickStep*SIZE;

   if(s.restricted){
     ctx.fillStyle='rgba(61,75,58,0.18)';ctx.fillRect(0,0,w,h);
     for(const p of s.painted.values()){
       const x=sx(p.x*SIZE),y=sy(p.y*SIZE),d=SIZE*k;if(x+d<0||x>w||y+d<0||y>h)continue;
       ctx.fillStyle='rgba(206,245,171,.85)';ctx.fillRect(x,y,d,d);
       for(const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]){
         if(s.painted.has(cellKey(p.x+dx,p.y+dy)))continue;
         const xx=x+(dx>0?d:0),yy=y+(dy>0?d:0);
         line({x:xx,y:yy},{x:xx+(dx?0:d),y:yy+(dy?0:d)},'#548457',1.7);
       }
     }
   }
   if(brickStep===1&&k>=5){
     for(let x=Math.floor(p0.x/TILE_STEP)*TILE_STEP;x<=p1.x;x+=TILE_STEP){
       if(x%SIZE===0)continue;
       line({x:sx(x),y:0},{x:sx(x),y:h},'rgba(108,144,80,0.13)',0.75,[3,3]);
     }
     for(let y=Math.floor(p0.y/TILE_STEP)*TILE_STEP;y<=p1.y;y+=TILE_STEP){
       if(y%SIZE===0)continue;
       line({x:0,y:sy(y)},{x:w,y:sy(y)},'rgba(108,144,80,0.13)',0.75,[3,3]);
     }
   }

   for(let x=Math.floor(p0.x/unit)*unit;x<=p1.x;x+=unit){
     const major=x%(4*unit)===0;
     line({x:sx(x),y:0},{x:sx(x),y:h},major?'rgba(86,120,60,0.34)':'rgba(98,134,72,0.2)',major?1.15:0.85);
   }
   for(let y=Math.floor(p0.y/unit)*unit;y<=p1.y;y+=unit){
     const major=y%(4*unit)===0;
     line({x:0,y:sy(y)},{x:w,y:sy(y)},major?'rgba(86,120,60,0.34)':'rgba(98,134,72,0.2)',major?1.15:0.85);
   }
   for(let x=Math.ceil(p0.x/(4*unit))*4*unit;x<=p1.x;x+=4*unit){
     for(let y=Math.ceil(p0.y/(4*unit))*4*unit;y<=p1.y;y+=4*unit){
       const a=sx(x),b=sy(y);
       const hash=Math.imul(x|0,73856093)^Math.imul(y|0,19349663);
       if(k>=4 && (hash&7)===3) drawDaisy(a,b);
       else{
         line({x:a-2.4,y:b},{x:a+2.4,y:b},'rgba(82,116,58,0.45)',1);
         line({x:a,y:b-2.4},{x:a,y:b+2.4},'rgba(82,116,58,0.45)',1);
       }
     }
   }

   // 1-brick-wide character sweep corridor band along active route
   const activeSegs=s.viewSegs??s.segs;
   ctx.beginPath();
   for(const seg of activeSegs){const r=sweptBody(seg.a,seg.b);ctx.rect(sx(r.x),sy(r.y),(r.X-r.x)*k,(r.Y-r.y)*k)}
   ctx.fillStyle=s.skeleton?'rgba(255,248,214,0.3)':'rgba(255,251,234,0.2)';ctx.fill();

   // Bounding footprint dashed frame in skeleton mode (McMusicMaker-inspired site preview)
   if(s.skeleton&&activeSegs.length){
     const sb=siteBounds(s.path,s.tiles);
     const bx=sx(sb.x),by=sy(sb.y),bw=(sb.X-sb.x)*k,bh=(sb.Y-sb.y)*k;
     ctx.save();
     ctx.setLineDash([6,4]);
     ctx.strokeStyle='rgba(74, 128, 78, 0.52)';
     ctx.lineWidth=1.4;
     ctx.strokeRect(bx,by,bw,bh);
     ctx.restore();
     const dimTag=Math.ceil((sb.X-sb.x)/SIZE)+' × '+Math.ceil((sb.Y-sb.y)/SIZE)+' 砖';
     ctx.font=font(10.5,800);
     const tw=ctx.measureText(dimTag).width+12;
     const tagX=Math.max(8,Math.min(w-tw-8,bx+bw-tw));
     const tagY=Math.max(36,Math.min(h-38,by+bh+6));
     box(tagX,tagY,tw,16,8,'rgba(255,252,242,0.94)','rgba(92,144,94,0.68)',1);
     label(dimTag,tagX+tw/2,tagY+8,'#2f6338',10,800);
   }

   if(s.viewSegs){
     for(const seg of s.segs||[]){
       const a={x:sx(seg.a.x),y:sy(seg.a.y)},b={x:sx(seg.b.x),y:sy(seg.b.y)};
       line(a,b,'rgba(176,154,114,0.34)',6);
       line(a,b,'rgba(250,243,225,0.5)',3.4);
     }
   }
   for(const [si,seg] of activeSegs.entries()){
     const a={x:sx(seg.a.x),y:sy(seg.a.y)},b={x:sx(seg.b.x),y:sy(seg.b.y)};
     const segActive=s.skeleton&&(hoverSeg===si||gesture?.segIdx===si);
     line(a,b,segActive?'#47995d':s.viewSegs?'#d97f4b':s.skeleton?'#8c7246':'#b69e74',segActive?9:7.5);
     line(a,b,segActive?'#e9f9ec':s.viewSegs?'#fff7e5':'#faf2de',4.6);
     line(a,b,segActive?'#3d8c52':s.viewSegs?'#e78d58':'#c8a673',1.7,[5,5]);
     const span=seg.len*k,interval=Math.max(48,span/12);
     for(let px=Math.min(interval/2,span/2);px<span-4;px+=interval){
       const x=a.x+seg.dx*px,y=a.y+seg.dy*px;
       ctx.beginPath();
       ctx.moveTo(x+seg.dx*4.5,y+seg.dy*4.5);
       ctx.lineTo(x-seg.dx*3-seg.dy*3.4,y-seg.dy*3+seg.dx*3.4);
       ctx.lineTo(x-seg.dx*3+seg.dy*3.4,y-seg.dy*3-seg.dx*3.4);
       ctx.closePath();
       ctx.fillStyle=segActive?'#2e7a43':s.viewSegs?'#d86f38':'#8c6d43';
       ctx.fill();
     }
   }

   // Deficit dashed guide when hand-pulled skeleton is shorter than required song distance
   if(s.skeleton&&activeSegs.length&&s.neededLen>0){
     const curLen=routeLength(activeSegs);
     if(curLen<s.neededLen-0.5){
       const last=activeSegs.at(-1),rem=s.neededLen-curLen;
       const pEnd={x:sx(last.b.x),y:sy(last.b.y)};
       const pNeed={x:sx(last.b.x+last.dx*rem),y:sy(last.b.y+last.dy*rem)};
       line(pEnd,pNeed,'rgba(217, 102, 54, 0.72)',3,[6,5]);
       dot(pNeed.x,pNeed.y,4.5,'rgba(217, 102, 54, 0.85)');
       const msg='还差 '+fmtBrick(rem)+' 砖';
       ctx.font=font(10,800);
       const mw=ctx.measureText(msg).width+12;
       box(pNeed.x-mw/2,pNeed.y-22,mw,16,8,'rgba(255,245,238,0.95)','#d96636',1.2);
       label(msg,pNeed.x,pNeed.y-14,'#b8481c',10,800);
     }
   }

   // 1-Brick (4x4 sub-cell) Star Musical Tiles
   for(const tile of s.tiles){
     const t=ghost?.id===tile.id?ghost:tile,isHot=hot.includes(tile.id),isSel=tile.id===s.selected;
     const lift=isHot?-1.6:0;
     const x=sx(t.x),y=sy(t.y)-lift,size=SIZE*k;
     const [degree,name,color]=pitches[tile.pitch];
     const rad=Math.min(9,Math.max(2.5,k*0.52));

     if(isHot){
       box(x-3.5,y-3.5,size+7,size+8.5,rad+3,'rgba(255,244,184,0.72)','rgba(255,253,235,0.95)',2);
     }
     box(x+1,y+3.4+lift,size,size,rad,'rgba(72,96,52,0.24)');
     box(x+.5,y+1.8,Math.max(1,size-1),Math.max(1,size-1),rad,'rgba(78,62,43,0.26)');
     box(x+.5,y+.5,Math.max(1,size-1),Math.max(1,size-1.4),rad,color,'rgba(255,253,246,0.78)',1.2);

     if(size>15){
       box(x+3.2,y+3,size-6.4,size-6.8,Math.max(2,rad-2),null,'rgba(255,253,245,0.62)',1.1);
       if(size>26){
         drawStar(x+size/2,y+size*0.47,size*0.36,size*0.18,isHot?'rgba(255,254,242,0.86)':'rgba(255,253,245,0.52)','rgba(255,255,255,0.78)');
         label(degree,x+size/2,y+size*0.41,'#3b3125',Math.min(23,size*0.39),800);
         label(name,x+size/2,y+size*0.73,'#5c4e3d',Math.min(11.5,size*0.21),700);
       }else{
         label(degree,x+size/2,y+size/2,'#3b3125',size*0.52,800);
       }
       if(size>34){
         const visits=s.visitCounts?.get(tile.id)||0,caption=((s.midiParts?['','Ⅰ·','Ⅱ·','双·']:['','上·','下·','双·'])[s.staffMarks?.get(tile.id)||0])+'T'+String(tile.id).padStart(2,'0')+(visits>1?' ×'+visits:'');
         const blockedTop=s.tiles.some(o=>o.id!==tile.id&&o.x<t.x+SIZE&&t.x<o.x+SIZE&&t.y>=o.y+SIZE&&t.y<=o.y+SIZE+1);
         const blockedBot=s.tiles.some(o=>o.id!==tile.id&&o.x<t.x+SIZE&&t.x<o.x+SIZE&&o.y>=t.y+SIZE&&o.y<=t.y+SIZE+1);
         const tagY=blockedTop&&!blockedBot?y+size+3:blockedTop?y+3:y-15;
         ctx.font=font(9.5,700);const half=ctx.measureText(caption).width/2,mid=x+size/2;
         box(mid-half-4.5,tagY,half*2+9,13,6,'rgba(255,251,240,0.94)','rgba(176,156,118,0.65)',1);
         label(caption,mid,tagY+6.5,'#4e4434',9.5,700);
       }
     }
     if(isSel){
       box(x-2.2,y-2.2,size+4.4,size+4.8,rad+2,null,'#e87846',2.4);
     }
   }

   // Midpoint '+' detour handles in skeleton mode
   if(s.skeleton&&!s.viewSegs){
     for(let i=0;i<activeSegs.length;i++){
       const seg=activeSegs[i];
       if(seg.len*k<42||seg.len<SIZE*2)continue;
       const mx=sx((seg.a.x+seg.b.x)/2),my=sy((seg.a.y+seg.b.y)/2);
       const isHov=hoverDetour===i||(gesture?.kind==='skel-detour'&&gesture.segIdx===i);
       dot(mx,my,isHov?8.5:6.8,isHov?'#4ea365':'rgba(255,252,242,0.95)');
       ctx.strokeStyle=isHov?'#fffdf6':'#5e9a69';ctx.lineWidth=1.5;ctx.stroke();
       const arm=isHov?3.5:2.8,col=isHov?'#fffdf6':'#347041';
       line({x:mx-arm,y:my},{x:mx+arm,y:my},col,1.6);
       line({x:mx,y:my-arm},{x:mx,y:my+arm},col,1.6);
     }
   }

   // Route nodes (enlarged tactile handles in skeleton mode)
   const drawn=s.viewPath??s.path;
   for(const [i,p] of drawn.entries()){
     const x=sx(p.x),y=sy(p.y),first=i===0,last=i===drawn.length-1;
     const activeNode=s.skeleton&&!s.viewPath&&(hoverNode===i||(gesture?.kind==='skel-node'&&gesture.nodeIdx===i));
     if(first||last){
       const bg=first?'#5aa86c':'#ea7d53';
       const rOuter=s.skeleton?7.6:5.6,rInner=s.skeleton?5.4:4;
       dot(x,y+1.2,rOuter+0.8,'rgba(64,84,48,0.24)');
       if(activeNode)dot(x,y,rOuter+3.5,'rgba(255,244,179,0.75)');
       dot(x,y,rOuter,'#fffdf6');
       dot(x,y,rInner,bg);
       const same=last && drawn[0].x===p.x && drawn[0].y===p.y,off=same?18:-16;
       const ax=x+(x>w*.76?10:-10),tx=ax+(ax<x?-4:4);
       line({x,y:y+(off<0?-5:5)},{x:ax,y:y+off},bg,1.6);
       const right=ax<x;
       box(right?tx-31:tx-3,y+off-8,34,16,8,'rgba(255,252,243,0.95)',bg,1.3);
       label(s.viewPath?(first?'段首':'段尾'):(first?'起点':'终点'),right?tx-14:tx+14,y+off+.5,bg,10,800,'center');
     }else if(s.skeleton&&!s.viewPath){
       if(activeNode)dot(x,y,10.5,'rgba(255,242,175,0.82)');
       dot(x,y+1,7.2,'rgba(64,84,48,0.22)');
       dot(x,y,activeNode?7.6:6.4,'#fffdf6');
       ctx.strokeStyle=activeNode?'#d96b38':'#4c8e5b';
       ctx.lineWidth=2.2;ctx.stroke();
       dot(x,y,2.4,activeNode?'#d96b38':'#4c8e5b');
     }else{
       dot(x,y,3.8,'#fffdf6');
       ctx.strokeStyle='#8e7248';ctx.lineWidth=1.6;ctx.stroke();
     }
   }

   if(!s.segs.length&&!s.restricted){
     box(w/2-115,h/2-17,230,34,17,'rgba(255,252,243,0.92)','rgba(175,158,122,0.55)',1.2);
     label('请在左侧选择路线策略',w/2,h/2,'#544a3b',13,700);
   }

   if(player!==null && s.segs.length){
     const pos=locate(s.segs,Math.min(player,routeLength(s.segs)));
     if(k>=3&&hot.length){
       const half=BODY_SIZE/2;ctx.fillStyle='rgba(255,238,152,.55)';
       for(const t of s.tiles)if(hot.includes(t.id)){
         const x=Math.max(pos.x-half,t.x),y=Math.max(pos.y-half,t.y);
         const pw=Math.min(pos.x+half,t.x+SIZE)-x,ph=Math.min(pos.y+half,t.y+SIZE)-y;
         if(pw>0&&ph>0)ctx.fillRect(sx(x),sy(y),pw*k,ph*k);
       }
     }
     drawAvatar(pos.x,pos.y,true);
   }else if(s.segs.length && !s.edit){
     const origin=s.viewSegs?.[0]?.a??s.segs[0].a;drawAvatar(origin.x,origin.y,false);
   }

   hover=pointer?worldCell(world(pointer.x,pointer.y)):null;
   if(gesture?.box){
      // Live rectangle preview with its size in cells (1 cell = 1 brick).
      const x0=Math.min(gesture.start.x,gesture.end.x),x1=Math.max(gesture.start.x,gesture.end.x);
      const y0=Math.min(gesture.start.y,gesture.end.y),y1=Math.max(gesture.start.y,gesture.end.y);
      const erase=s.brush==='erase',big=(x1-x0+1)*(y1-y0+1)>BOX_LIMIT;
      const bx=sx(x0*SIZE),by=sy(y0*SIZE),bw=(x1-x0+1)*SIZE*k,bh=(y1-y0+1)*SIZE*k;
      ctx.fillStyle=big?'rgba(200,80,60,.18)':erase?'rgba(220,111,76,.22)':'rgba(55,133,85,.24)';ctx.fillRect(bx,by,bw,bh);
      ctx.setLineDash([6,4]);ctx.strokeStyle=big||erase?'#ac533a':'#2f6a40';ctx.lineWidth=2;ctx.strokeRect(bx,by,bw,bh);ctx.setLineDash([]);
      const label=(x1-x0+1)+' × '+(y1-y0+1)+' 格'+(erase?' · 擦除':'')+(big?'（过大）':'');
      ctx.font='800 12px system-ui';const tw=ctx.measureText(label).width+12;
      ctx.fillStyle='rgba(255,252,243,.95)';ctx.fillRect(bx,by-22,tw,18);
      ctx.fillStyle=big||erase?'#9b3a1f':'#2f5a39';ctx.fillText(label,bx+6,by-9);
      canvas.dataset.boxSize=(x1-x0+1)+'x'+(y1-y0+1);
    }else delete canvas.dataset.boxSize;
    if(hover&&!gesture?.tile&&!gesture?.kind&&!gesture?.box){
     const x=sx(hover.x*SIZE),y=sy(hover.y*SIZE),d=SIZE*k,erase=s.edit&&s.brush==='erase';
     ctx.fillStyle=erase?'rgba(220,111,76,.24)':s.edit?'rgba(55,133,85,.27)':'rgba(255,255,255,.09)';
     ctx.fillRect(x,y,d,d);ctx.strokeStyle=erase?'#ac533a':s.edit?'#326842':'rgba(70,106,70,.48)';
     ctx.lineWidth=s.edit?2:1;ctx.strokeRect(x,y,d,d);
     canvas.dataset.hoverCell=cellKey(hover.x,hover.y);
   }else delete canvas.dataset.hoverCell;
   if(s.skeleton&&drawn[1]&&!s.viewPath){
     canvas.dataset.node1=Math.round(sx(drawn[1].x))+','+Math.round(sy(drawn[1].y));
   }else delete canvas.dataset.node1;
   const scale=document.querySelector('#map-scale');
   const scaleBricks=brickStep*2;
   scale.textContent=scaleBricks+' 砖';
   scale.dataset.k=String(k);
   scale.style.width=(k*SIZE*scaleBricks)+'px';
 }

 const BOX_LIMIT=22500;
  function boxCells(a,b){
    const out=[],x0=Math.min(a.x,b.x),x1=Math.max(a.x,b.x),y0=Math.min(a.y,b.y),y1=Math.max(a.y,b.y);
    if((x1-x0+1)*(y1-y0+1)>BOX_LIMIT)return new Array(BOX_LIMIT+1);
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)out.push({x,y});
    return out;
  }
  function zoom(f,x=w/2,y=h/2){const a=world(x,y);k=Math.max(get().edit?1:baseK*.25,Math.min(65,k*f));const b=world(x,y);cx+=a.x-b.x;cy+=a.y-b.y;draw()}
 function point(e){const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}}
 function hit(p){return get().tiles.findLast(t=>p.x>=t.x&&p.x<=t.x+SIZE&&p.y>=t.y&&p.y<=t.y+SIZE)}
 function pos(e){
   const a=point(e);pointer=a.x>=0&&a.y>=0&&a.x<w&&a.y<h?a:null;
   return a;
 }
 function dab(e){
   const a=pos(e);if(!pointer){gesture.last=null;return}
   const c=worldCell(world(a.x,a.y)),last=gesture.last;
   if(!last||last.x!==c.x||last.y!==c.y)actions.paintCells(last?cellStroke(last,c):[c]);
   gesture.last=c;
 }

 canvas.ondblclick=e=>{
   const s=get();
   if(!s.skeleton||s.edit)return;
   const a=point(e),p=world(a.x,a.y);
   const nIdx=hitSkeletonNode(s,a.x,a.y);
   if(nIdx>0&&nIdx<s.path.length-1){
     e.preventDefault();
     actions.removeSkeletonNode?.(nIdx);
     return;
   }
   if(nIdx<0&&!hit(p)){
     e.preventDefault();
     actions.appendSkeletonNode?.(p,e.altKey);
   }
 };

 canvas.onpointerdown=e=>{
   if(gesture||e.button!==0&&e.button!==1)return;
   e.preventDefault();
   const a=pos(e),p=world(a.x,a.y),s=get(),edit=s.edit;
   if(e.button===1){
     gesture={a,p,cx,cy,moved:false,id:e.pointerId};
     canvas.setPointerCapture(e.pointerId);return;
   }
   if(edit){
      // Box select: drag a rectangle (框选 mode, or Shift+drag with any brush).
      if(s.areaShape==='rect'||e.shiftKey){
        const c=worldCell(p);
        gesture={a,p,box:true,start:c,end:c,cx,cy,moved:false,id:e.pointerId};
        canvas.setPointerCapture(e.pointerId);draw();return;
      }
     gesture={a,p,paint:true,cx,cy,moved:false,id:e.pointerId};
     canvas.setPointerCapture(e.pointerId);
     actions.beginStroke();dab(e);draw();return;
   }

   if(s.skeleton&&!s.viewPath){
     const nIdx=hitSkeletonNode(s,a.x,a.y);
     if(nIdx>=0){
       gesture={kind:'skel-node',nodeIdx:nIdx,basePath:structuredClone(s.path),nextPath:null,a,p,cx,cy,moved:false,id:e.pointerId};
       canvas.setPointerCapture(e.pointerId);draw();return;
     }
     const dIdx=hitDetourMidpoint(s,a.x,a.y);
     if(dIdx>=0){
       gesture={kind:'skel-detour',segIdx:dIdx,basePath:structuredClone(s.path),nextPath:null,a,p,cx,cy,moved:false,id:e.pointerId};
       canvas.setPointerCapture(e.pointerId);draw();return;
     }
     const sIdx=hitSkeletonSegment(s,a.x,a.y);
     const tileHit=hit(p);
     if(sIdx>=0&&(!tileHit||s.currentPage===2)){
       gesture={kind:'skel-seg',segIdx:sIdx,basePath:structuredClone(s.path),nextPath:null,a,p,cx,cy,moved:false,id:e.pointerId};
       canvas.setPointerCapture(e.pointerId);draw();return;
     }
   }

   const tile=hit(p);
   gesture={a,p,paint:false,tile,cx,cy,moved:false,id:e.pointerId};
   canvas.setPointerCapture(e.pointerId);
   draw();
 };

 canvas.onpointermove=e=>{
   if(gesture&&gesture.id!==e.pointerId)return;
   const a=pos(e),p=world(a.x,a.y),c=worldCell(p),s=get();
   document.querySelector('#cursor-pos').textContent=s.edit?'区域格 ('+c.x+', '+c.y+')':'砖位 ('+fmtBrick(snapTile(p.x))+', '+fmtBrick(snapTile(p.y))+')';
   if(!gesture){
     const nIdx=hitSkeletonNode(s,a.x,a.y);
     const dIdx=nIdx<0?hitDetourMidpoint(s,a.x,a.y):-1;
     const sIdx=nIdx<0&&dIdx<0?hitSkeletonSegment(s,a.x,a.y):-1;
     const hoverChanged=nIdx!==hoverNode||dIdx!==hoverDetour||sIdx!==hoverSeg;
     hoverNode=nIdx;hoverDetour=dIdx;hoverSeg=sIdx;
     if(s.edit)canvas.style.cursor='crosshair';
     else if(nIdx>=0)canvas.style.cursor='move';
     else if(dIdx>=0)canvas.style.cursor='pointer';
     else if(sIdx>=0&&(!hit(p)||s.currentPage===2))canvas.style.cursor=s.segs[sIdx]?.dy===0?'ns-resize':'ew-resize';
     else if(hit(p))canvas.style.cursor='pointer';
     else canvas.style.cursor='grab';
     if(hoverChanged||!hover||c.x!==hover.x||c.y!==hover.y)draw();
     return;
   }
   const g=gesture;
   if(g.box){const c2=worldCell(p);if(c2.x!==g.end.x||c2.y!==g.end.y){g.end=c2;g.moved=true;draw()}return}
    if(g.paint){for(const ev of e.getCoalescedEvents?.()||[])dab(ev);dab(e);draw();return}
   const dx=a.x-g.a.x,dy=a.y-g.a.y;if(Math.hypot(dx,dy)<3.5&&!g.moved)return;
   g.moved=true;
   if(g.kind){
     const step=e.altKey?TILE_STEP:(s.skeletonSnap||SIZE);
     let next=g.basePath;
     if(g.kind==='skel-node')next=moveSkeletonNode(g.basePath,g.nodeIdx,p,step);
     else if(g.kind==='skel-seg')next=slideSkeletonSegment(g.basePath,g.segIdx,p,step);
     else if(g.kind==='skel-detour')next=pullSegmentDetour(g.basePath,g.segIdx,p,step);
     g.nextPath=next;
     actions.previewSkeleton?.(next);
     draw();
     return;
   }
   if(g.tile)ghost={...g.tile,x:snapTile(g.tile.x+dx/k),y:snapTile(g.tile.y+dy/k)};
   else{cx=g.cx-dx/k;cy=g.cy-dy/k}
   draw();
 };

 canvas.onpointerup=e=>{
   if(gesture?.id!==e.pointerId)return;
   const g=gesture;
    if(g.box){
      gesture=null;
      // Use the release position too: a fast drag can deliver pointerup before the last move.
      {const r=point(e);g.end=worldCell(world(r.x,r.y))}
      const cells=boxCells(g.start,g.end);
      if(cells.length<=BOX_LIMIT){actions.beginStroke();actions.paintCells(cells);actions.endStroke()}
      draw();return;
    }
    if(g.paint){dab(e);actions.endStroke()}gesture=null;
   if(g.kind){
     if(g.moved&&g.nextPath)actions.commitSkeleton?.(g.nextPath,g.basePath);
     draw();return;
   }
   if(g.tile&&g.moved&&ghost)actions.move(ghost);else if(g.tile)actions.select(g.tile.id);
   ghost=null;draw();
 };
 const cancel=()=>{
    if(gesture?.box){gesture=null;draw();return}
   if(gesture?.paint)actions.endStroke(true);
   if(gesture?.kind&&gesture.basePath)actions.previewSkeleton?.(gesture.basePath);
   gesture=null;ghost=null;draw();
 };
 canvas.onlostpointercapture=()=>{if(gesture)cancel()};
 canvas.onpointercancel=cancel;
 canvas.onpointerleave=()=>{pointer=null;hoverNode=-1;hoverDetour=-1;hoverSeg=-1;if(gesture?.paint)gesture.last=null;draw()};
 canvas.onpointerenter=e=>{pos(e);draw()};
 canvas.onwheel=e=>{e.preventDefault();const a=point(e);zoom(e.deltaY<0?1.13:1/1.13,a.x,a.y)};
 new ResizeObserver(()=>{
   const r=stage.getBoundingClientRect();w=r.width;h=r.height;const d=devicePixelRatio||1;
   canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx.setTransform(d,0,0,d,0,0);fit();
 }).observe(stage);
 return {draw,fit,zoom,brushView,focusPositions(tiles,points=[]){
   if(!tiles.length||!w||!h)return;
   const b=siteBounds(points,tiles);cx=(b.x+b.X)/2;cy=(b.y+b.Y)/2;
   k=Math.max(.1,Math.min(25,(w-80)/Math.max(12,b.X-b.x+6),(h-85)/Math.max(10,b.Y-b.y+5)));draw();
 },animate(d,ids=[]){player=d;hot=ids;draw()}};
}
