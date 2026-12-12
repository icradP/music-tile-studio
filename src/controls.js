// Export actual holds. A geometric intersection is a decision point, not
// necessarily a key change; report its visits even inside a single long hold.
import {EPS,P,segments,routeLength,simulate,pressedAt} from './model-core.js';
import {timeAt,timeContacts} from './stop-plan.js';
const vectors={D:[1,0],S:[0,1],A:[-1,0],W:[0,-1]};
const keyOf=s=>s.dx>0?'D':s.dx<0?'A':s.dy>0?'S':'W';
export function replayControls(start,runs,tiles,cfg){
 const path=[P(start.x,start.y)],stops=[];
 let distance=0;
 for(const r of runs){const v=vectors[r.keys[0]],a=path.at(-1);
   if(r.action==='wait'){
     if(r.keys.length||r.distance!==0||!Number.isFinite(r.seconds)||r.seconds<=0)throw Error('无效停步时长');
     stops.push({d:distance,seconds:r.seconds,tiles:r.tiles});
     continue;
   }
   if(!v||r.keys.length!==1||!(Number.isFinite(r.distance)&&r.distance>0))throw Error('无效方向或长按距离');
   path.push(P(a.x+r.distance*v[0],a.y+r.distance*v[1]));
   distance+=r.distance;
 }
 const segs=segments(path),events=simulate(tiles,segs,cfg);
 for(const stop of stops){
   const down=pressedAt(events,stop.d);
   if(!down.length||down.length!==stop.tiles.length||!down.every(id=>stop.tiles.includes(id)))throw Error('停步位置没有压住目标砖');
 }
 return {path,segs,events:stops.length?timeContacts(events,stops,cfg.speed):events};
}
export function controlSheet(path,tiles,cfg,events,stops=[]){
 const ss=segments(path),runs=ss.map((s,i)=>({order:i+1,from:s.a,to:s.b,key:s.dir,keys:[keyOf(s)],distance:s.len,seconds:s.len/cfg.speed,
   at:s.at,until:(s.at+s.len)/cfg.speed,next:i+1<ss.length?keyOf(ss[i+1]):null,notes:[],junctionVisits:[]}));
 const pts=new Map(),hs=new Map(),vs=new Map();
 const include=(m,k,v)=>{if(!m.has(k))m.set(k,[]);m.get(k).push(v)};
 const insert=(x,y)=>pts.set(x+','+y,{x,y});
 for(const s of ss){insert(s.a.x,s.a.y);insert(s.b.x,s.b.y);if(s.dx)include(hs,s.a.y,s);else include(vs,s.a.x,s)}
 const within=(x,a,b)=>x>=Math.min(a,b)-EPS&&x<=Math.max(a,b)+EPS;
 for(const [y,h] of hs)for(const s of h)for(const [x,v] of vs){
   if(within(x,s.a.x,s.b.x)&&v.some(q=>within(y,q.a.y,q.b.y)))insert(x,y);
 }
 const junctions=[];
 for(const {x,y} of pts.values()){
   const edges=new Set(),visits=new Set();
   for(const s of hs.get(y)||[])if(within(x,s.a.x,s.b.x)){
     if(x>Math.min(s.a.x,s.b.x)+EPS)edges.add('A');if(x<Math.max(s.a.x,s.b.x)-EPS)edges.add('D');
     visits.add(s.at+Math.abs(x-s.a.x));
   }
   for(const s of vs.get(x)||[])if(within(y,s.a.y,s.b.y)){
     if(y>Math.min(s.a.y,s.b.y)+EPS)edges.add('W');if(y<Math.max(s.a.y,s.b.y)-EPS)edges.add('S');
     visits.add(s.at+Math.abs(y-s.a.y));
   }
   if(edges.size<3||visits.size<2)continue;
   const place={x,y,visits:[]};junctions.push(place);
   for(const [ordinal,d] of [...visits].sort((a,b)=>a-b).entries()){
     const incoming=d>EPS?ss.find(s=>d>s.at+EPS&&d<=s.at+s.len+EPS):null;
     const outgoing=ss.find(s=>d>=s.at-EPS&&d<s.at+s.len-EPS);
     const v={at:d,seconds:timeAt(d,stops,cfg.speed),visit:ordinal+1,from:incoming?keyOf(incoming):null,next:outgoing?keyOf(outgoing):null};
     v.action=!incoming?'起跑':!outgoing?'到达终点':v.from===v.next?'保持 '+v.next:'换 '+v.next;
     place.visits.push(v);const owner=ss.indexOf(incoming||outgoing);if(owner>=0)runs[owner].junctionVisits.push({x,y,...v});
   }
 }
 let ri=0;for(const e of events){
   while(ri<ss.length-1&&e.d>ss[ri].at+ss[ri].len+EPS)ri++;
   runs[ri]?.notes.push({tile:e.tile,pitch:e.pitch+1,distance:e.d,seconds:e.time});
 }
 for(const r of runs)r.junctionVisits.sort((a,b)=>a.at-b.at);
 const sequence=stops.length?splitHolds(runs,stops,cfg.speed):runs;
 const again=replayControls(path[0]||P(0,0),sequence,tiles,cfg).events;
 const verified=again.length===events.length&&again.every((e,i)=>e.tile===events[i].tile&&e.pitch===events[i].pitch&&Math.abs(e.d-events[i].d)<EPS&&Math.abs(e.time-events[i].time)<EPS&&Math.abs(e.duration-events[i].duration)<EPS);
 return {runs:sequence,junctions,verified,distance:routeLength(ss),changes:Math.max(0,runs.length-1)};
}

// A pause releases all direction keys without leaving the sounding plate.
export function splitHolds(runs,stops,speed){
 const steps=[];
 for(const r of runs){
   let at=r.at,from=r.from;
   function travel(to,d){
     if(d>at+EPS)steps.push({...r,order:steps.length+1,from,to,at,distance:d-at,seconds:(d-at)/speed,
       until:timeAt(d,stops,speed),notes:r.notes.filter(n=>n.distance>=at-EPS&&n.distance<d+EPS),
       junctionVisits:r.junctionVisits.filter(v=>v.at>=at-EPS&&v.at<d+EPS)});
     at=d;from=to;
   }
   for(const h of stops){
     if(h.d<=r.at+EPS||h.d>r.at+r.distance+EPS)continue;
     travel(P(h.x,h.y),h.d);
     steps.push({action:'wait',order:steps.length+1,key:'停步',keys:[],from,to:from,at,distance:0,seconds:h.seconds,
       until:h.end,tiles:h.tiles,notes:[],junctionVisits:[]});
   }
   travel(r.to,r.at+r.distance);
 }
 steps.forEach((step,i)=>step.next=steps[i+1]?.keys[0]??(i+1<steps.length?'wait':null));
 return steps;
}
