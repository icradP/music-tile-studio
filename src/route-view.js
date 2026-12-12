import {EPS,routeLength} from './model.js';
import {measuresOf} from './phrase-index.js';
import {distanceAt} from './stop-plan.js';
// Read-only views of one continuous plan. Include early rounded attacks in their
// own measure. Clipping a segment here never creates a new simulated entry.
export function inspectionBars(score,plan,cfg){
 const unit=cfg.speed*60/cfg.bpm,len=routeLength(plan.segs);
 const bars=measuresOf(score).map(m=>({...m,d:Math.min(len,plan.stops?distanceAt(m.beat*60/cfg.bpm,plan.stops,cfg.speed):m.beat*unit),visits:[]}));
 let k=0;
 for(const n of plan.goal){
   while(k+1<bars.length&&bars[k+1].beat<=n.beat+EPS)k++;
   const e=plan.report.matched.get(n.id);if(e){bars[k].d=Math.min(bars[k].d,e.d);bars[k].visits.push(e)}
 }
 bars.forEach((m,i)=>m.until=bars[i+1]?.d??len);return bars;
}
export function sliceRoute(segs,d0,d1){
 return segs.flatMap((s,i)=>{
   const at=Math.max(d0,s.at),end=Math.min(d1,s.at+s.len);
   if(end<=at+EPS)return [];
   const point=d=>({x:s.a.x+s.dx*(d-s.at),y:s.a.y+s.dy*(d-s.at)});
   return [{...s,at,len:end-at,a:point(at),b:point(end),number:i+1}];
 });
}
