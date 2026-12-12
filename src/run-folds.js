import {P,SIZE,TILE_STEP,EPS,locate,segments} from './model-core.js';
import {TURN_MARGIN,CORNER_CHORD_BUFFER} from './timing.js';
import {checkedPlan,complete} from './route-improve.js';
import {findOnsetMotifs} from './hand-route.js';

// A repeated opening can share a straight lane. Move the return leg back
// from the first note and vary the far bend within the end-of-phrase gap.
export function* openingLoops(groups,len,minRun){
  const seen=new Set();
  const runs=findOnsetMotifs(groups).filter(r=>r.i===0).sort((a,b)=>b.n-a.n||b.p-a.p);
  for(const {n,p} of runs.slice(0,4)){
    const period=TILE_STEP*Math.round(p/TILE_STEP);
    const last=groups[n-1][0].d,next=groups[n][0].d;
    for(const pad of [8,10,6,4,12,14]){
      const x=TILE_STEP*Math.round((last+pad)/TILE_STEP);
      if(x>next||x>len-period||x<minRun)continue;
      // A loop with an odd half-perimeter needs one odd leg. Put it
      // on the return side so both visits share the same attack grid.
      const offsets=period%4?[1,3,5,7,9,11]:[0,2*SIZE,3*SIZE,SIZE];
      for(const extra of offsets){
        const h=period/2-x-extra;
        if(h<Math.max(2*SIZE,minRun))continue;
        const key=[x,h,extra].join(',');
        if(seen.has(key))continue;
        seen.add(key);
        const loop=[P(0,0),P(x,0),P(x,h),P(-extra,h),P(-extra,0)];
        yield [...loop,P(len-period,0)];
        // Leave down the same clear corner if only a short rest remains.
        const tail=len-period-x;
        if(tail>=minRun&&tail<=h)yield [...loop,P(x,0),P(x,tail)];
      }
    }
  }
}

// Fold the actual straight layout. Rotate plates about their centres without
// rounding any attack again. All turns must land on the half-tile grid.
export function* runFolds(base,len,cfg,minRun=8,stops=[]){
  if(cfg.speed<=8.5||base.segs.length!==1||!complete(base.report,base.goal))return;
  const start=base.segs[0].a,leg=Math.max(minRun,2*SIZE),bridge=Math.max(leg,3*SIZE+TILE_STEP);
  if(len<leg*2||base.segs[0].dx!==1)return;
  const pauses=[...stops].sort((a,b)=>a-b),cut=cfg.speed*.25;
  const empty=[],centred=[],events=base.events;
  const byId=new Map(base.tiles.map(t=>[t.id,t]));
  let i=0,j=0;
  for(let d=TILE_STEP-start.x%TILE_STEP;d<=len-leg;d+=TILE_STEP){
    if(d<leg)continue;
    while(j<pauses.length&&pauses[j]<=d-cut)j++;
    if(pauses[j]!==d&&pauses[j]<d+cut)continue;
    while(i<events.length&&events[i].exit<=d-TURN_MARGIN+EPS)i++;
    const e=events[i];
    if(!e||e.d>=d+TURN_MARGIN-EPS){
      const room=Math.min(d-(events[i-1]?.exit??0),(e?.d??len)-d);
      empty.push({d,room,cost:Math.max(0,SIZE-room)*2});
    }else if((events[i+1]?.d??len)>=d+TURN_MARGIN-EPS){
      const t=byId.get(e.tile);
      if(t&&t.y+SIZE/2===start.y&&t.x+SIZE/2===start.x+d)centred.push({d,cost:SIZE*4});
    }
  }
  const seen=new Set();
  function fold(path){
    const key=JSON.stringify(path);
    if(seen.has(key))return;
    seen.add(key);
    const segs=segments(path);
    const tiles=base.tiles.map(t=>{
      const offset=t.y+SIZE/2-start.y;
      const {x,y,s}=locate(segs,t.x+SIZE/2-start.x);
      return {...t,x:x-s.dy*offset-SIZE/2,y:y+s.dx*offset-SIZE/2};
    });
    const plan=checkedPlan(base.goal,path,tiles,cfg);
    if(plan)return {path,plan,name:'跑步折返'};
  }
  const side=Math.sqrt(len*bridge);
  const duals=new Set(events.filter((e,i)=>i&&e.d===events[i-1].d).map(e=>e.d));
  const spacious=empty.filter(p=>p.room>=SIZE);
  const early=empty.filter(p=>{
    for(let offset=1;offset<CORNER_CHORD_BUFFER;offset+=TILE_STEP)if(duals.has(p.d+offset))return false;
    return true;
  });
  const choices=[spacious];
  if(early.length!==spacious.length)choices.push(early);
  if(empty.length!==early.length)choices.push(empty);
  if(centred.length)choices.push([...empty,...centred].sort((a,b)=>a.d-b.d));
  for(const points of choices){
    if(!points.length)continue;
    // Pick two turns near each end of a row, clear of any stops.
    for(const width of [side,1.5*side,2*side,len/5,len/3,len/2]){
      if(width<leg)continue;
      let x=start.x,y=start.y,dir=1,at=0,first=0;
      const path=[start];
      while(len-at>width*1.35+bridge){
        const target=at+dir*(start.x+(dir>0?width:0)-x);
        let best=null;
        while(points[first]?.d<at+leg)first++;
        for(let a=first;a<points.length;a++){
          const u=points[a];
          if((u.d>target+width*.65&&best)||u.d>len-leg-bridge)break;
          for(let b=a+1;b<points.length;b++){
            const v=points[b],gap=v.d-u.d;
            if(gap<bridge)continue;
            const cost=Math.abs(target-u.d)+u.cost+v.cost+gap*.65;
            if(!best||cost<best.cost)best={u,v,cost};
            if(v.cost===0||gap>bridge*3)break;
          }
        }
        if(!best)break;
        const {u,v}=best;
        x+=dir*(u.d-at);
        path.push(P(x,y));y+=v.d-u.d;path.push(P(x,y));
        at=v.d;dir=-dir;
      }
      if(path.length>1){
        path.push(P(x+dir*(len-at),y));
        const candidate=fold(path);
        if(candidate)yield candidate;
      }
    }
    // A short phrase may have room for just one change of direction.
    const mid=points.reduce((a,b)=>Math.abs(a.d-len/2)+a.cost<=Math.abs(b.d-len/2)+b.cost?a:b);
    const one=fold([start,P(start.x+mid.d,start.y),P(start.x+mid.d,start.y+len-mid.d)]);
    if(one)yield one;
  }
}
