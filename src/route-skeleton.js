// Clean-room orthogonal (WASD 90-degree) route skeleton manipulation engine.
// Guarantees every edit (corner drag, corridor slide, midpoint U-detour, node delete,
// tail extension) preserves strict axis-aligned segments with zero diagonal moves.
import {P,SIZE,segments,routeLength} from './model-core.js';
import {cleanPath} from './route-improve.js';

export function snapCoord(v,step=1){
 return step<=1?Math.round(v):Math.round(v/step)*step;
}

export function ensureSkeleton(path,targetLen=40){
 const cleaned=cleanPath((path||[]).map(p=>P(Math.round(p.x),Math.round(p.y))));
 if(cleaned.length>=2)return cleaned;
 const len=Math.max(SIZE*2,Math.ceil(targetLen));
 const start=cleaned[0]??P(0,2);
 return [start,P(start.x+len,start.y)];
}

// Seed an S-wave folded skeleton of at least targetLen sub-cells
export function seedSerpentineSkeleton(targetLen,origin=P(0,2),lanes=3,gap=16){
 const total=Math.max(24,Math.ceil(targetLen));
 const nLanes=Math.max(2,lanes);
 const run=Math.max(12,Math.ceil((total-(nLanes-1)*gap)/nLanes));
 const pts=[P(origin.x,origin.y)];
 let x=origin.x,y=origin.y,dir=1,rem=total;
 for(let row=0;row<nLanes&&rem>0;row++){
  const step=row===nLanes-1?rem:Math.min(rem,run);
  x+=dir*step;
  pts.push(P(x,y));
  rem-=step;
  if(rem>0){
   const drop=Math.min(rem,gap);
   y+=drop;
   pts.push(P(x,y));
   rem-=drop;
   dir=-dir;
  }
 }
 return cleanPath(pts);
}

// Extend (or trim) the final leg of an orthogonal skeleton to reach targetLen
export function fitSkeletonLength(rawPath,targetLen){
 const pts=ensureSkeleton(rawPath,targetLen);
 const segs=segments(pts),cur=routeLength(segs),need=Math.max(SIZE,Math.ceil(targetLen));
 if(cur>=need)return pts;
 const last=segs.at(-1),deficit=need-cur;
 const updated=pts.map(p=>P(p.x,p.y));
 updated[updated.length-1]=P(last.b.x+last.dx*deficit,last.b.y+last.dy*deficit);
 return cleanPath(updated);
}

// Drag waypoint i to target world point (tx, ty) while preserving 90-degree orthogonality
export function moveSkeletonNode(rawPath,index,target,snapStep=1){
 const pts=rawPath.map(p=>P(p.x,p.y));
 const n=pts.length;
 if(n<2||index<0||index>=n)return pts;
 const tx=snapCoord(target.x,snapStep),ty=snapCoord(target.y,snapStep);

 if(n===2){
  const other=index===0?pts[1]:pts[0];
  if(tx===other.x&&ty===other.y)return pts;
  const prevHoriz=pts[0].y===pts[1].y;
  if(index===1){
   if(tx===pts[0].x||ty===pts[0].y)return cleanPath([pts[0],P(tx,ty)]);
   const bend=prevHoriz?P(tx,pts[0].y):P(pts[0].x,ty);
   return cleanPath([pts[0],bend,P(tx,ty)]);
  }else{
   if(tx===pts[1].x||ty===pts[1].y)return cleanPath([P(tx,ty),pts[1]]);
   const bend=prevHoriz?P(pts[1].x,ty):P(tx,pts[1].y);
   return cleanPath([P(tx,ty),bend,pts[1]]);
  }
 }

 if(index===0){
  const p1=pts[1],horiz=pts[0].y===p1.y;
  if(horiz){
   pts[0]=P(tx,ty);
   pts[1]=P(p1.x,ty);
  }else{
   pts[0]=P(tx,ty);
   pts[1]=P(tx,p1.y);
  }
  return cleanPath(pts);
 }

 if(index===n-1){
  const prev=pts[n-2],horiz=prev.y===pts[n-1].y;
  if(horiz){
   pts[n-1]=P(tx,ty);
   pts[n-2]=P(prev.x,ty);
  }else{
   pts[n-1]=P(tx,ty);
   pts[n-2]=P(tx,prev.y);
  }
  return cleanPath(pts);
 }

 // Interior corner node: slide the two incident orthogonal rails so all segments stay axis-aligned
 const prev=pts[index-1],curr=pts[index],next=pts[index+1];
 const inHoriz=prev.y===curr.y,outHoriz=curr.y===next.y;
 if(inHoriz&&!outHoriz){
  pts[index-1]=P(prev.x,ty);
  pts[index]=P(tx,ty);
  pts[index+1]=P(tx,next.y);
 }else if(!inHoriz&&outHoriz){
  pts[index-1]=P(tx,prev.y);
  pts[index]=P(tx,ty);
  pts[index+1]=P(next.x,ty);
 }else if(inHoriz&&outHoriz){
  pts[index-1]=P(prev.x,ty);
  pts[index]=P(tx,ty);
  pts[index+1]=P(next.x,ty);
 }else{
  pts[index-1]=P(tx,prev.y);
  pts[index]=P(tx,ty);
  pts[index+1]=P(tx,next.y);
 }
 return cleanPath(pts);
}

// Slide entire orthogonal segment [segIndex -> segIndex+1] perpendicular to its axis
export function slideSkeletonSegment(rawPath,segIndex,target,snapStep=1){
 const pts=rawPath.map(p=>P(p.x,p.y));
 const n=pts.length;
 if(n<2||segIndex<0||segIndex>=n-1)return pts;
 const a=pts[segIndex],b=pts[segIndex+1];
 const horiz=a.y===b.y;
 const coord=horiz?snapCoord(target.y,snapStep):snapCoord(target.x,snapStep);
 if((horiz?a.y:a.x)===coord)return pts;

 const out=[];
 for(let i=0;i<n;i++){
  if(i===segIndex){
   if(i===0&&n>2){
    // Keep start x/y orthogonal by moving segment endpoint directly
   }
   out.push(horiz?P(a.x,coord):P(coord,a.y));
  }else if(i===segIndex+1){
   out.push(horiz?P(b.x,coord):P(coord,b.y));
  }else{
   out.push(pts[i]);
  }
 }
 return cleanPath(out);
}

// Pull a U-shaped orthogonal detour out of segment segIndex toward target
export function pullSegmentDetour(rawPath,segIndex,target,snapStep=SIZE){
 const pts=rawPath.map(p=>P(p.x,p.y));
 if(pts.length<2||segIndex<0||segIndex>=pts.length-1)return pts;
 const a=pts[segIndex],b=pts[segIndex+1];
 const horiz=a.y===b.y;
 const len=Math.abs(horiz?b.x-a.x:b.y-a.y);
 if(len<SIZE*2)return slideSkeletonSegment(pts,segIndex,target,snapStep);

 const dir=Math.sign(horiz?b.x-a.x:b.y-a.y);
 const quarter=Math.max(SIZE,snapCoord(len*0.25,Math.min(SIZE,snapStep)));
 const s1=(horiz?a.x:a.y)+dir*quarter;
 const s2=(horiz?b.x:b.y)-dir*quarter;
 if((s2-s1)*dir<SIZE)return slideSkeletonSegment(pts,segIndex,target,snapStep);

 const perp=horiz?snapCoord(target.y,snapStep):snapCoord(target.x,snapStep);
 if(perp===(horiz?a.y:a.x))return pts;

 const detour=horiz
  ?[P(s1,a.y),P(s1,perp),P(s2,perp),P(s2,b.y)]
  :[P(a.x,s1),P(perp,s1),P(perp,s2),P(b.x,s2)];
 return cleanPath([...pts.slice(0,segIndex+1),...detour,...pts.slice(segIndex+1)]);
}

// Append a new orthogonal leg from the current endpoint to target
export function appendSkeletonPoint(rawPath,target,snapStep=SIZE){
 const pts=rawPath.map(p=>P(p.x,p.y));
 if(!pts.length)return [P(snapCoord(target.x,snapStep),snapCoord(target.y,snapStep))];
 const last=pts.at(-1);
 const tx=snapCoord(target.x,snapStep),ty=snapCoord(target.y,snapStep);
 if(tx===last.x&&ty===last.y)return pts;
 if(tx===last.x||ty===last.y)return cleanPath([...pts,P(tx,ty)]);
 // Choose L-bend orientation continuing differently from incoming axis for smooth turns
 const prev=pts.at(-2);
 const incomingHoriz=prev?prev.y===last.y:Math.abs(tx-last.x)>=Math.abs(ty-last.y);
 const elbow=incomingHoriz?P(last.x,ty):P(tx,last.y);
 return cleanPath([...pts,elbow,P(tx,ty)]);
}

// Collapse / flip an interior elbow or remove an endpoint leg
export function removeSkeletonNode(rawPath,index){
 const pts=rawPath.map(p=>P(p.x,p.y));
 const n=pts.length;
 if(n<=2||index<0||index>=n)return pts;
 if(index===0)return cleanPath(pts.slice(1));
 if(index===n-1)return cleanPath(pts.slice(0,-1));
 const prev=pts[index-1],curr=pts[index],next=pts[index+1];
 // Flip the L-corner between prev and next; if prev & next align on an axis, this removes 2 bends cleanly
 const flipped=(prev.y===curr.y&&curr.x===next.x)?P(prev.x,next.y):P(next.x,prev.y);
 const out=[...pts.slice(0,index),flipped,...pts.slice(index+1)];
 const cleaned=cleanPath(out);
 return cleaned.length>=2?cleaned:pts;
}
