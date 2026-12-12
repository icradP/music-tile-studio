// Reuse the measured contact clock. Two visits may have different pause
// lengths, but the movement distances between their attacks must agree.
import {P,SIZE,TILE_STEP,START_X,BODY_SIZE,groupOnsets,segments,routeLength} from './model-core.js';
import {findOnsetMotifs,arrangeOnRoute} from './hand-route.js';
import {turnClearance,TURN_MARGIN,CORNER_CHORD_BUFFER} from './timing.js';
import {complete} from './route-improve.js';

const cell=SIZE+BODY_SIZE;
const label=g=>g.map(n=>n.pitch).sort().join(',');
function bendOptions(base,len,cfg,pauses){
  const touches=base.events,options=new Map();
  const stops=[...pauses].sort((a,b)=>a-b);
  let i=0,j=0;
  for(let d=TILE_STEP-START_X;d<len;d+=TILE_STEP){
    while(j<stops.length&&stops[j]<=d-cfg.speed*.25)j++;
    if(stops[j]!==d&&stops[j]<d+cfg.speed*.25)continue;
    while(i<touches.length&&touches[i].exit<=d-TURN_MARGIN)i++;
    const e=touches[i],next=touches[i+1];
    if(!e||e.d>=d+TURN_MARGIN){
      if(e&&next?.d===e.d&&e.d-d<CORNER_CHORD_BUFFER)continue;
      options.set(d,0);
    }else if(e.d+cell/2===d&&(!next||next.d>=d+TURN_MARGIN))options.set(d,stops[j]===d ? .15 : 1);
  }
  return options;
}

// Enter a repeated passage from above, return on a rectangular detour,
// then play through the same lane and leave straight ahead. A bend on
// the approach keeps the intro from running into the return lane.
function* sharedLanes(groups,points,len,leg){
  const motifs=findOnsetMotifs(groups,0).sort((a,b)=>b.n-a.n);
  const cuts=[...points.keys()],results=[],seen=new Set();
  for(const {i,n,p} of motifs.slice(0,32)){
    if(p%(TILE_STEP*2)||p<leg*4)continue;
    const lo=groups[i][0].d,hi=groups[i+n-1][0].d+cell;
    const valid=cuts.filter(d=>d>=Math.max(leg,lo)&&d<=hi&&d+p<len);
    // The branch at the far end only turns on its first visit. Don't
    // require a second direction change on the subsequent straight exit.
    const ends=cuts.filter(d=>d>lo&&d<=hi&&d+p<len);
    for(const a of valid.slice(0,4)){
      const lead=cuts.filter(d=>d>=leg&&d<=a-leg).reduce((best,d)=>{
        const cost=x=>points.get(x)*a+Math.abs(x-a/2);
        return best===null||cost(d)<cost(best)?d:best;
      },null);
      for(const b of ends.slice(-24).reverse()){
        const w=b-a,slack=p/2-w;
        if(w<leg||slack<leg||seen.has(a+':'+b+':'+p))continue;
        seen.add(a+':'+b+':'+p);
        const saved=groups.slice(i,i+n).reduce((s,g)=>s+(g[0].d>=a-cell/2&&g[0].d<=b-cell/2?g.length:0),0);
        if(saved<4)continue;
        let best=null;
        for(let h=Math.ceil(leg/TILE_STEP)*TILE_STEP;h<=slack-leg;h+=TILE_STEP){
          const g=slack-h;
          const corners=[a,b,b+h,a+p-g-h,a+p-g];
          if(corners.some(d=>!points.has(d)))continue;
          const penalty=corners.reduce((s,d)=>s+points.get(d),0);
          const cost=penalty+Math.abs(g-h)/p;
          if(!best||cost<best.cost)best={g,h,cost};
        }
        if(!best)continue;
        const {h,g,cost}=best;
        const start=lead?[P(lead,lead-a),P(0,lead-a)]:[P(0,-a)];
        const path=[...start,P(0,0),P(w,0),P(w,h),P(-g,h),P(-g,0),P(len-a-p,0)];
        results.push({path,name:'直道接环复用',value:saved-cost*2});
      }
    }
  }
  yield* results.sort((a,b)=>b.value-a.value).slice(0,12);
}

// One reversal plays a mirrored phrase in reverse order. Derive the
// turnaround from the exit of a tile, not its onset on the outward pass.
function* returns(groups,len,leg){
  const options=new Map(),tags=groups.map(label);
  for(let i=0;i<groups.length;i++){
    for(let j=i+1;j<Math.min(i+60,groups.length);j++){
      if(tags[i]!==tags[j])continue;
      const turn=(groups[i][0].d+cell+groups[j][0].d)/2;
      if(turn<leg||turn>len-leg)continue;
      options.set(turn,(options.get(turn)||0)+1);
    }
  }
  for(const [d,count] of [...options].sort((a,b)=>b[1]-a[1]).slice(0,6)){
    if(count<2)break;
    yield {path:[P(START_X,2),P(START_X+d,2),P(START_X+2*d-len,2)],name:'原路折返复用'};
  }
}

// Adjacent rectangles share their middle lane. The 2×2 layout visits
// all four quadrants around one central junction. Only keep grids where
// every shared edge replays the correct notes on every visit.
function* grids(groups,len,leg){
  const lengths=new Set();
  for(const count of [2,4,8,12,16]){
    const period=4*Math.round(len/count/4);
    if(period>=4*leg&&Math.abs(period*count-len)<=SIZE)lengths.add(period);
  }
  for(const m of findOnsetMotifs(groups,0).sort((a,b)=>b.n-a.n).slice(0,6)){
    for(const k of [1,2,4])if(m.p%(4*k)===0&&m.p/k>=4*leg&&m.p/k<=len/2)lengths.add(m.p/k);
  }
  const seen=new Set();
  for(const period of [...lengths].slice(0,6)){
    const count=Math.floor((len+1)/period);
    if(count<2||count>32||period*count<len-1)continue;
    const mid=TILE_STEP*Math.round(period/4/TILE_STEP);
    for(const delta of [0,-2,2,-4,4,-6,6]){
      const w=mid+delta,h=period/2-w;
      if(Math.min(w,h)<leg)continue;
      for(const quadrants of [[[1,-1],[1,1]],[[1,-1],[1,1],[-1,1],[-1,-1]],[[1,-1],[-1,1],[1,1],[-1,-1]]]){
        if(count<quadrants.length)continue;
        const path=[P(0,-START_X)];
        for(let i=0;i<count;i++){
          const [x,y]=quadrants[i%quadrants.length];
          path.push(P(0,y*h),P(x*w,y*h),P(x*w,0),P(0,0));
        }
        const tail=len-period*count+START_X;
        if(tail)path.at(-1).x=-Math.sign(path.at(-2).x)*tail;
        const key=JSON.stringify(path);
        if(seen.has(key))continue;
        seen.add(key);
        yield {path,name:quadrants.length===2?'日字共线双环':'田字共线四环'};
      }
    }
  }
}

export function* reusableRuns(base,cfg,minRun,pauses=[]){
  if(!cfg.retrigger||cfg.speed<=8.5||base.segs.length!==1||!complete(base.report,base.goal))return;
  const groups=groupOnsets(base.events);
  if(groups.length<5||groups.length>1200)return;
  const len=routeLength(base.segs),leg=Math.max(2*SIZE,minRun);
  const points=bendOptions(base,len,cfg,pauses);
  // Fit the same quantized notes to each route, then verify against the
  // unrounded targets in the caller. No transposition or dropped notes.
  const clock={goal:base.goal.map(n=>({...n,d:base.report.matched.get(n.id).d}))};
  const patterns=[returns(groups,len,leg),sharedLanes(groups,points,len,leg),grids(groups,len,leg)];
  for(const list of patterns)for(const {path,name} of list){
    const segs=segments(path);
    if(segs.some((s,i)=>s.len<leg||(i&&!points.has(s.at))))continue;
    const allow=t=>!turnClearance({segs,tiles:[t]},cfg).blockedTurns;
    const plan=arrangeOnRoute(clock,path,cfg,0,allow);
    if(plan&&plan.tiles.length<base.tiles.length)yield {path,plan,name};
  }
}
