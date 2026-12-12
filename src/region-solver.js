// Pure Web / JS + HiGHS WASM port of the offline w9-pathfinding + CP-SAT + ALNS region pipeline.
// Runs identically in Browser Web Workers and Node.js with zero Python dependencies.
import {defaults,parseScore,targets,groupOnsets,segments,routeLength,simulate,contactOrigins,overlaps,P,EPS,WINDOW} from './model-core.js';
import {compileLand,rasterizeRegion} from './land.js';
import {buildDualTrack} from './chord-track.js';
import {checkedPlan,cleanPath} from './route-improve.js';
import {loopExitPaths} from './loop-exit.js';
import {constructionData} from './plan-export.js';
import {designerRoute} from './designer-route.js';
import {handConstraints,handAudit,violations} from './hand-plan.js';
import {getHighs} from './highs-loader.js';

const DIRS=[[1,0,'D'],[0,1,'S'],[-1,0,'A'],[0,-1,'W']];
const pk=p=>p.x+','+p.y;
const manhattan=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);

// Deterministic 32-bit seeded PRNG (mulberry32)
export function createRng(seed=42){
 let s=(seed>>>0)||1;
 const float=()=>{
  s=(s+0x6D2B79F5)>>>0;
  let t=Math.imul(s^(s>>>15),1|s);
  t=(t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
 };
 return {
  float,
  int:(lo,hi)=>lo+Math.floor(float()*(hi-lo)),
  choice:arr=>arr[Math.floor(float()*arr.length)]
 };
}

export function expandPath(points){
 if(!points.length)return [];
 const out=[P(points[0].x,points[0].y)];
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
  if(dx&&dy)throw Error('手绘路线仅支持四向长按');
  const steps=Math.abs(dx)+Math.abs(dy),sx=Math.sign(dx),sy=Math.sign(dy);
  for(let k=0;k<steps;k++){const last=out.at(-1);out.push(P(last.x+sx,last.y+sy))}
 }
 return out;
}

export function collapseWaypoints(stepPoints){
 if(stepPoints.length<=2)return stepPoints.map(p=>P(p.x,p.y));
 const out=[P(stepPoints[0].x,stepPoints[0].y)];
 for(let i=1;i<stepPoints.length-1;i++){
  const a=stepPoints[i-1],b=stepPoints[i],c=stepPoints[i+1];
  if(b.x-a.x!==c.x-b.x||b.y-a.y!==c.y-b.y)out.push(P(b.x,b.y));
 }
 out.push(P(stepPoints.at(-1).x,stepPoints.at(-1).y));
 return out;
}

// Binary min-heap for Space-Time A*
class MinHeap{
 constructor(){this.a=[]}
 get size(){return this.a.length}
 push(node){
  const a=this.a;a.push(node);
  let i=a.length-1;
  while(i>0){
   const p=(i-1)>>1;
   if(a[p].prio<=node.prio)break;
   a[i]=a[p];i=p;
  }
  a[i]=node;
 }
 pop(){
  const a=this.a,top=a[0],last=a.pop();
  if(a.length){
   let i=0,n=a.length;
   while(true){
    let l=(i<<1)+1,r=l+1,m=i;
    if(l<n&&a[l].prio<last.prio)m=l;
    if(r<n&&a[r].prio<(m===i?last.prio:a[m].prio))m=r;
    if(m===i)break;
    a[i]=a[m];i=m;
   }
   a[i]=last;
  }
  return top;
 }
}

// Exact-length no-wait 4-connected Space-Time A* (replaces w9-pathfinding SpaceTimeAStar)
export function createPathfinder(land){
 const W=land.w,H=land.h,S=W*H,ox=land.origin.x,oy=land.origin.y,walk=land.walk;
 const bfsCache=new Map();
 const cells=[];
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(walk[y*W+x])cells.push(P(ox+x,oy+y));

 const inBounds=(x,y)=>x>=ox&&x<ox+W&&y>=oy&&y<oy+H;
 const toIdx=(x,y)=>(y-oy)*W+(x-ox);
 const toPt=c=>P(ox+c%W,oy+Math.floor(c/W));

 function bfsTo(destIdx){
  let dist=bfsCache.get(destIdx);
  if(dist)return dist;
  dist=new Int32Array(S).fill(-1);
  if(!walk[destIdx]){bfsCache.set(destIdx,dist);return dist}
  const q=new Int32Array(S);
  dist[destIdx]=0;q[0]=destIdx;let tail=1;
  for(let head=0;head<tail;head++){
   const c=q[head],x=c%W,y=Math.floor(c/W),nd=dist[c]+1;
   for(let k=0;k<4;k++){
    const nx=x+DIRS[k][0],ny=y+DIRS[k][1];
    if(nx<0||nx>=W||ny<0||ny>=H)continue;
    const u=ny*W+nx;
    if(walk[u]&&dist[u]<0){dist[u]=nd;q[tail++]=u}
   }
  }
  bfsCache.set(destIdx,dist);
  return dist;
 }

 function hasNeighbour(c){
  const x=c%W,y=Math.floor(c/W);
  for(let k=0;k<4;k++){
   const nx=x+DIRS[k][0],ny=y+DIRS[k][1];
   if(nx>=0&&nx<W&&ny>=0&&ny<H&&walk[ny*W+nx])return true;
  }
  return false;
 }

 // Guaranteed O(n) exact-slack constructive fallback when n is very large
 function constructiveExact(aIdx,bIdx,n,firstDir,dist){
  const out=new Int32Array(n+1);
  out[0]=aIdx;
  let curr=aIdx,dir=firstDir;
  for(let t=0;t<n;t++){
   const rem=n-t,slack=rem-dist[curr],x=curr%W,y=Math.floor(curr/W);
   let bestU=-1,bestK=-1,bestScore=1e9;
   for(let k=0;k<4;k++){
    if(t===0&&firstDir>=0&&k!==firstDir)continue;
    const nx=x+DIRS[k][0],ny=y+DIRS[k][1];
    if(nx<0||nx>=W||ny<0||ny>=H)continue;
    const u=ny*W+nx;
    if(!walk[u]||dist[u]<0||dist[u]>rem-1)continue;
    const burns=slack>0?(dist[u]>dist[curr]?0:20):(dist[u]<dist[curr]?0:100);
    const turn=dir<0||k===dir?0:((k^2)===dir?8:2);
    const sc=burns+turn;
    if(sc<bestScore){bestScore=sc;bestU=u;bestK=k}
   }
   if(bestU<0)return [];
   curr=bestU;dir=bestK;out[t+1]=curr;
  }
  return curr===bIdx?Array.from(out,toPt):[];
 }

 function exactWalk(a,b,n,heading=null,maxExpansions=24000){
  if(!Number.isInteger(n)||n<0||!inBounds(a.x,a.y)||!inBounds(b.x,b.y))return [];
  const aIdx=toIdx(a.x,a.y),bIdx=toIdx(b.x,b.y);
  if(!walk[aIdx]||!walk[bIdx])return [];
  if(n===0)return aIdx===bIdx?[P(a.x,a.y)]:[];
  const dist=bfsTo(bIdx),d0=dist[aIdx];
  if(d0<0||d0>n||((n-d0)&1)!==0||!hasNeighbour(aIdx))return [];
  const firstDir=heading?DIRS.findIndex(d=>d[2]===heading):-1;
  if(heading&&firstDir<0)return [];
  if(firstDir>=0){
   const nx=a.x+DIRS[firstDir][0],ny=a.y+DIRS[firstDir][1];
   if(!inBounds(nx,ny))return [];
   const u=toIdx(nx,ny);
   if(!walk[u]||dist[u]<0||dist[u]>n-1)return [];
  }

  const heap=new MinHeap(),best=new Map();
  const startNode={c:aIdx,t:0,dir:-1,cost:0,prio:0,prev:null};
  heap.push(startNode);
  best.set(aIdx*5,0);
  let expansions=0;

  while(heap.size>0&&expansions<maxExpansions){
   const cur=heap.pop();
   const stateKey=(cur.t*S+cur.c)*5+(cur.dir+1);
   if((best.get(stateKey)??1e18)<cur.cost)continue;
   if(cur.t===n){
    if(cur.c!==bIdx)continue;
    const pts=new Array(n+1);
    for(let p=cur;p;p=p.prev)pts[p.t]=toPt(p.c);
    return pts;
   }
   expansions++;
   const x=cur.c%W,y=Math.floor(cur.c/W),nt=cur.t+1,rem=n-nt;
   for(let k=0;k<4;k++){
    if(cur.t===0&&firstDir>=0&&k!==firstDir)continue;
    const nx=x+DIRS[k][0],ny=y+DIRS[k][1];
    if(nx<0||nx>=W||ny<0||ny>=H)continue;
    const u=ny*W+nx;
    if(!walk[u])continue;
    const du=dist[u];
    if(du<0||du>rem)continue;
    const turnCost=cur.dir<0||cur.dir===k?0:((cur.dir^2)===k?14:4);
    const ncost=cur.cost+turnCost;
    const nKey=(nt*S+u)*5+(k+1);
    if(ncost>=(best.get(nKey)??1e18))continue;
    best.set(nKey,ncost);
    const slack=rem-du;
    const ux=ox+nx,uy=oy+ny;
    const minFutureTurns=rem===0?0:slack>0?4:(ux!==b.x&&uy!==b.y?4:0);
    const prio=(ncost+minFutureTurns)*65536+slack*4-nt;
    heap.push({c:u,t:nt,dir:k,cost:ncost,prio,prev:cur});
   }
  }
  return constructiveExact(aIdx,bIdx,n,firstDir,dist);
 }

 function relayWalk(a,b,n,rng){
  if(n<=1)return exactWalk(a,b,n);
  const k=rng.int(1,n),aIdx=toIdx(a.x,a.y),bIdx=toIdx(b.x,b.y);
  const distB=bfsTo(bIdx),distA=bfsTo(aIdx);
  const eligible=[];
  for(const c of cells){
   const idx=toIdx(c.x,c.y),da=distA[idx],db=distB[idx];
   if(da>=0&&da<=k&&((k-da)&1)===0&&db>=0&&db<=n-k&&((n-k-db)&1)===0)eligible.push(c);
  }
  if(!eligible.length)return [];
  const v=rng.choice(eligible);
  const p1=exactWalk(a,v,k);if(!p1.length)return [];
  const p2=exactWalk(v,b,n-k);if(!p2.length)return [];
  return [...p1,...p2.slice(1)];
 }

 return {cells,inBounds,toIdx,bfsTo,exactWalk,relayWalk};
}

// Enumerate candidate (tile, pitch, hit-sequence) rows along a fixed route
export function preparePlacementRows({goal,segs,cfg,allowTile,lockedTiles=[],tolerance=1,maxPathsPerTile=128,maxRows=50000}){
 const rows=[],forced=new Map(lockedTiles.map(t=>[pk(t),t])),byPitch=Array.from({length:8},()=>[]);
 const idxById=new Map(goal.map((n,i)=>[n.id,i]));
 for(const n of goal)byPitch[n.pitch].push(n);
 let truncated=false;

 const seenOrigins=new Set(),origins=[];
 for(const t of lockedTiles){const k=pk(t);if(!seenOrigins.has(k)){seenOrigins.add(k);origins.push(P(t.x,t.y))}}
 for(const c of contactOrigins(segs,cfg,allowTile)){const k=pk(c);if(!seenOrigins.has(k)){seenOrigins.add(k);origins.push(c)}}

 for(const {x,y} of origins){
  const t={x,y,id:1,pitch:0},lock=forced.get(pk(t));
  if(!allowTile(t)||(!lock&&lockedTiles.some(q=>overlaps(q,t))))continue;
  const ds=simulate([t],segs,cfg).map(e=>e.d);
  if(!ds.length){
   if(lock)rows.push({x,y,p:lock.pitch,hits:[]});
   continue;
  }
  for(let p=0;p<8;p++){
   const pool=byPitch[p];
   if((lock&&p!==lock.pitch)||ds.length>pool.length)continue;
   const choices=ds.map(d=>pool.filter(n=>Math.abs(d-n.d)<=tolerance+EPS));
   if(choices.some(a=>!a.length))continue;
   const hits=[];let paths=0;
   function dfs(k,lastId){
    if(paths>=maxPathsPerTile||rows.length>=maxRows){truncated=true;return}
    if(k===ds.length){rows.push({x,y,p,hits:hits.slice()});paths++;return}
    for(const n of choices[k])if(n.id>lastId){
     hits.push([idxById.get(n.id),ds[k]]);
     dfs(k+1,n.id);
     hits.pop();
    }
   }
   dfs(0,-1);
  }
 }
 return {rows,truncated};
}

// Solve non-overlapping 4×4 tile placement via HiGHS WebAssembly 0-1 MILP (replaces OR-Tools CP-SAT)
export function solvePlacementMilp(highs,{goal,groups,segs,cfg,allowTile=()=>true,lockedTiles=[],tolerance=1,maxTiles=Infinity,timeLimit=1.0,seed=42}){
 const len=routeLength(segs),N=goal.length;
 if(goal.some(g=>g.d>len+EPS))return {status:'UNCOVERED',tiles:null,truncated:false};
 if(!N){
  return lockedTiles.length<=maxTiles
   ?{status:'OPTIMAL',tiles:lockedTiles.map(t=>({...t})),truncated:false}
   :{status:'INFEASIBLE',tiles:null,truncated:false};
 }

 const {rows:table,truncated}=preparePlacementRows({goal,segs,cfg,allowTile,lockedTiles,tolerance});
 const R=table.length;
 if(!R)return {status:'UNCOVERED',tiles:null,truncated};

 const covers=Array.from({length:N},()=>[]);
 const space=new Map(),locks=new Map(),forced=new Map(lockedTiles.map(t=>[pk(t),t]));
 for(let i=0;i<R;i++){
  const row=table[i];
  for(const [noteIdx,d] of row.hits)covers[noteIdx].push([i,d]);
  for(let cx=row.x;cx<row.x+4;cx++)for(let cy=row.y;cy<row.y+4;cy++){
   const ck=cx+','+cy;let arr=space.get(ck);if(!arr)space.set(ck,arr=[]);arr.push(i);
  }
  const lk=row.x+','+row.y;
  if(forced.has(lk)){let arr=locks.get(lk);if(!arr)locks.set(lk,arr=[]);arr.push(i)}
 }
 if(covers.some(c=>!c.length)||[...forced.keys()].some(k=>!locks.get(k)?.length)){
  return {status:'UNCOVERED',tiles:null,truncated};
 }

 const hasTimingSlack=tolerance>1e-9&&covers.some((list,k)=>list.some(([,d])=>Math.abs(d-goal[k].d)>1e-9));
 const numCols=R+(hasTimingSlack?1:0),peakCol=R;
 const INF=highs.infinity;
 const {integer,continuous}=highs.constants.variableType;
 const colCost=new Float64Array(numCols);
 const colLower=new Float64Array(numCols);
 const colUpper=new Float64Array(numCols);
 const integrality=new Int32Array(numCols);

 for(let i=0;i<R;i++){colCost[i]=1;colLower[i]=0;colUpper[i]=1;integrality[i]=integer}
 if(hasTimingSlack){
  colCost[peakCol]=(N+lockedTiles.length+1)*1000;
  colLower[peakCol]=0;
  colUpper[peakCol]=tolerance+1;
  integrality[peakCol]=continuous;
 }

 const rowStarts=[0],colIndices=[],values=[],rowLower=[],rowUpper=[];
 let triviallyInfeasible=false;

 function addRow(entries,lo,hi){
  if(triviallyInfeasible)return;
  const merged=new Map();
  for(const [c,v] of entries)if(Math.abs(v)>1e-12)merged.set(c,(merged.get(c)||0)+v);
  const cols=[...merged.keys()].filter(c=>Math.abs(merged.get(c))>1e-12).sort((a,b)=>a-b);
  if(!cols.length){
   if(0<lo-1e-9||0>hi+1e-9)triviallyInfeasible=true;
   return;
  }
  for(const c of cols){colIndices.push(c);values.push(merged.get(c))}
  rowStarts.push(colIndices.length);
  rowLower.push(lo);
  rowUpper.push(hi);
 }

 // 1. Every target note covered exactly once
 for(let k=0;k<N;k++)addRow(covers[k].map(([i])=>[i,1]),1,1);

 // 2. Disjoint 4×4 physical bricks (deduplicate identical sub-cell conflict cliques)
 const seenCliques=new Set();
 for(const vs of space.values()){
  if(vs.length<=1)continue;
  const sig=vs.join(',');
  if(seenCliques.has(sig))continue;
  seenCliques.add(sig);
  addRow(vs.map(i=>[i,1]),-INF,1);
 }

 // 3. Locked tiles must remain placed
 for(const lk of forced.keys())addRow(locks.get(lk).map(i=>[i,1]),1,1);

 // 4. Chord members sound at the exact same distance & consecutive onset groups stay strictly ordered
 const idxById=new Map(goal.map((n,i)=>[n.id,i]));
 const groupIdxLists=(groups||groupOnsets(goal)).map(g=>g.map(n=>typeof n==='number'?idxById.get(n)??n:idxById.get(n.id)));
 const allIntegerHits=table.every(r=>r.hits.every(([,d])=>Math.abs(d-Math.round(d))<1e-7));
 const minStepGap=allIntegerHits?1:1e-3;

 for(let gi=0;gi<groupIdxLists.length;gi++){
  const grp=groupIdxLists[gi],head=grp[0];
  for(let m=1;m<grp.length;m++){
   const other=grp[m];
   const fixedEqual=covers[head].every(([,d])=>Math.abs(d-goal[head].d)<1e-9)&&covers[other].every(([,d])=>Math.abs(d-goal[other].d)<1e-9)&&Math.abs(goal[head].d-goal[other].d)<1e-9;
   if(!fixedEqual){
    addRow([...covers[head].map(([i,d])=>[i,d]),...covers[other].map(([j,d])=>[j,-d])],0,0);
   }
  }
  if(gi>0){
   const prev=groupIdxLists[gi-1][0];
   const maxPrev=Math.max(...covers[prev].map(([,d])=>d));
   const minCurr=Math.min(...covers[head].map(([,d])=>d));
   if(maxPrev>=minCurr-1e-7){
    addRow([...covers[head].map(([i,d])=>[i,d]),...covers[prev].map(([j,d])=>[j,-d])],minStepGap,INF);
   }
  }
 }

 // 5. Optional maxTiles material cap
 if(Number.isFinite(maxTiles)){
  if(maxTiles<0)return {status:'INFEASIBLE',tiles:null,truncated};
  addRow(Array.from({length:R},(_,i)=>[i,1]),-INF,maxTiles);
 }

 // 6. Disaggregated tight LP bound on peak onset timing error
 if(hasTimingSlack){
  for(let k=0;k<N;k++){
   if(covers[k].some(([,d])=>Math.abs(d-goal[k].d)>1e-9)){
    addRow([[peakCol,1],...covers[k].map(([i,d])=>[i,-Math.abs(d-goal[k].d)])],0,INF);
   }
  }
 }

 if(triviallyInfeasible)return {status:'INFEASIBLE',tiles:null,truncated};

 const numRows=rowLower.length;
 const modelData={
  numCols,
  numRows,
  sense:highs.constants.objectiveSense.minimize,
  colCost,
  colLower,
  colUpper,
  rowLower:Float64Array.from(rowLower),
  rowUpper:Float64Array.from(rowUpper),
  integrality,
  matrix:{
   format:'csr',
   numRows,
   numCols,
   starts:Int32Array.from(rowStarts),
   indices:Int32Array.from(colIndices),
   values:Float64Array.from(values)
  }
 };

 const {modelStatus,solutionStatus}=highs.constants;
 const outcome=highs.withModel(modelData,model=>{
  model.options.set({
   output_flag:false,
   presolve:'on',
   time_limit:Math.max(0.05,Math.min(5,timeLimit)),
   random_seed:Math.max(0,Math.min(2147483647,seed|0)),
   mip_rel_gap:0,
   mip_abs_gap:0.1
  });
  model.run();
  const ms=model.getModelStatus();
  if(ms===modelStatus.infeasible||ms===modelStatus.unboundedOrInfeasible){
   return {ms,colValue:null,valueValid:false,pStatus:solutionStatus.infeasible};
  }
  const pStatus=model.info.get('primal_solution_status');
  if(ms!==modelStatus.optimal&&pStatus!==solutionStatus.feasible){
   return {ms,colValue:null,valueValid:false,pStatus};
  }
  const sol=model.getSolution();
  return {ms,colValue:sol.colValue,valueValid:sol.valueValid,pStatus};
 });

 let status='UNKNOWN';
 if(outcome.ms===modelStatus.optimal)status='OPTIMAL';
 else if(outcome.ms===modelStatus.infeasible||outcome.ms===modelStatus.unboundedOrInfeasible)return {status:'INFEASIBLE',tiles:null,truncated};
 else if(outcome.colValue&&outcome.valueValid&&outcome.pStatus===solutionStatus.feasible)status='FEASIBLE';
 else return {status,tiles:null,truncated};

 const tiles=[];
 let nextId=1+Math.max(0,...lockedTiles.map(t=>t.id));
 for(let i=0;i<R;i++){
  if(outcome.colValue[i]<=0.5)continue;
  const row=table[i],lk=row.x+','+row.y,lock=forced.get(lk);
  const id=lock?lock.id:nextId++;
  tiles.push({id,pitch:row.p,x:row.x,y:row.y});
 }
 return {status,tiles,truncated};
}

// Roulette-wheel ALNS (Adaptive Large Neighbourhood Search) with Hill-Climbing acceptance
export function iterateAlns({initial,destroyOps,repairOps,rng,iterations,deadlineMs,scores=[8,4,1,0],decay=0.75}){
 const dWeights=new Float64Array(destroyOps.length).fill(1);
 const rWeights=new Float64Array(repairOps.length).fill(1);
 const pick=ws=>{
  let sum=0;for(let i=0;i<ws.length;i++)sum+=ws[i];
  let r=rng.float()*sum;
  for(let i=0;i<ws.length-1;i++){r-=ws[i];if(r<=0)return i}
  return ws.length-1;
 };
 let best=initial,current=initial,repairs=0;
 while(repairs<iterations&&performance.now()<deadlineMs){
  const di=pick(dWeights),ri=pick(rWeights);
  const destroyed=destroyOps[di](current,rng);
  repairs++;
  const cand=repairOps[ri](destroyed,rng);
  let outcome=3; // rejected
  if(cand&&Number.isFinite(cand.value)){
   if(cand.value<=current.value){
    outcome=cand.value<current.value?1:2;
    current=cand;
    if(cand.value<best.value){best=cand;outcome=0}
   }
  }
  dWeights[di]=decay*dWeights[di]+(1-decay)*scores[outcome];
  rWeights[ri]=decay*rWeights[ri]+(1-decay)*scores[outcome];
 }
 return {
  best,
  repairs,
  weights:{destroy:Array.from(dWeights),repair:Array.from(rWeights)}
 };
}

// Complete Web / Node region solver (100% compatible with offline plan-region.py jobs)
export async function solveRegionJob(rawJob,{seed=42,seconds=10,iterations=20}={}){
 if(!Number.isFinite(seconds)||seconds<=0||!Number.isInteger(iterations)||iterations<0||!Number.isInteger(seed)||seed<0||seed>2147483647){
  return {solverStatus:'invalid',message:'无效预算或种子'};
 }
 try{
  const highs=await getHighs();
  const t0=performance.now(),deadlineMs=t0+seconds*1000;
  const job=structuredClone(rawJob);
  let region=job.region?.rows?job.region:rasterizeRegion(job.region);
  const land=compileLand(region);
  region={...region,origin:land.origin};

  if(job.designerLayout){
   if(job.path)throw Error('请选择一种路线来源');
   job.path=designerRoute(job.designerLayout,job.start,job.scale??1);
  }
  if(job.path?.length){
   job.start??=job.path[0];
   job.end??=job.path.at(-1);
   job.distance??=routeLength(segments(job.path));
  }
  const limits=job.limits?handConstraints({minRun:1,maxTurns:20000,maxTiles:20000,maxArea:10000000,maxMs:2000,minBars:0,...job.limits}):null;
  const cfg={...defaults,...job.settings};
  const score=job.score??buildDualTrack(parseScore(job.text||''),job.accompaniment||'',{voicing:job.voicing||'arpeggio',thirds:!!job.thirds});
  if(score.errors?.length)throw Error(score.errors.join('，'));

  const tolerance=job.tolerance??1;
  if(!Number.isFinite(tolerance)||tolerance<0||tolerance>WINDOW||!Number.isFinite(cfg.speed)||cfg.speed<=0||!Number.isFinite(cfg.bpm)||cfg.bpm<=0){
   throw Error('无效速度、曲速或距离容差');
  }
  const steps=job.distance;
  if(!Number.isSafeInteger(steps)||steps<1||steps>18000||(job.heading&&!['W','A','S','D'].includes(job.heading))){
   throw Error('无效步数或方向');
  }
  const pf=createPathfinder(land);
  if(!pf.inBounds(job.start.x,job.start.y)||!pf.inBounds(job.end.x,job.end.y)||!land.walk[land.index(job.start.x,job.start.y)]||!land.walk[land.index(job.end.x,job.end.y)]){
   throw Error('起点或终点放不下 2×2 人物');
  }
  const locked=job.lockedTiles||[];
  if(new Set(locked.map(t=>t.id)).size!==locked.length||locked.some((t,i)=>!Number.isSafeInteger(t.id)||t.id<1||!Number.isInteger(t.pitch)||t.pitch<0||t.pitch>7||!land.tile(t)||locked.slice(i+1).some(q=>overlaps(t,q)))){
   throw Error('锁定砖非法');
  }

  function checkPath(p){
   if(!Array.isArray(p)||!p.length||!land.legalPath(p))throw Error('2×2 人物扫过禁区，或路线含非四向移动');
   const path=cleanPath(p),s=segments(path);
   if(pk(path[0])!==pk(job.start)||pk(path.at(-1))!==pk(job.end)||routeLength(s)!==steps||(job.heading&&s[0]?.dir.at(-1)!==job.heading)){
    throw Error('起终点、方向或总步数不符合输入');
   }
   return {path,s};
  }
  if(job.path)checkPath(job.path);

  const goal=targets(score,cfg),groups=groupOnsets(goal);
  const hints=[];
  for(const p of loopExitPaths(goal,cfg,steps)){
   const shifted=p.map(q=>P(q.x-p[0].x+job.start.x,q.y-p[0].y+job.start.y));
   try{checkPath(shifted);hints.push(shifted)}catch{}
  }

  const rng=createRng(seed);
  const counts={w9Calls:0,exactWalkCalls:0,layouts:0,verified:0,repairs:0};
  const cpStatuses={};
  const bumpStatus=s=>{cpStatuses[s]=(cpStatuses[s]||0)+1};
  const memo=new Map();
  const headingVec=job.heading?DIRS.find(d=>d[2]===job.heading):null;

  const exact=(a,b,n,hd=null)=>{
   if(performance.now()>=deadlineMs||manhattan(a,b)>n||((n-manhattan(a,b))&1)!==0)return [];
   if(!n)return a.x===b.x&&a.y===b.y?[P(a.x,a.y)]:[];
   counts.w9Calls++;counts.exactWalkCalls++;
   return pf.exactWalk(a,b,n,hd);
  };

  const guided=stops=>{
   const out=[P(job.start.x,job.start.y)];
   for(const [n,b] of stops){
    const q=exact(out.at(-1),b,n-out.length+1);
    if(!q.length)return [];
    out.push(...q.slice(1));
   }
   return out;
  };

  const validStart=p=>p.length===steps+1&&pk(p[0])===pk(job.start)&&pk(p.at(-1))===pk(job.end)&&(!headingVec||(p[1].x-p[0].x===headingVec[0]&&p[1].y-p[0].y===headingVec[1]));

  const relay=(a,b,n)=>{
   if(performance.now()>=deadlineMs)return [];
   const k=n>1?rng.int(1,n):0;
   const aIdx=pf.toIdx(a.x,a.y),bIdx=pf.toIdx(b.x,b.y),dA=pf.bfsTo(aIdx),dB=pf.bfsTo(bIdx);
   const eligible=pf.cells.filter(c=>{
    const idx=pf.toIdx(c.x,c.y),da=dA[idx],db=dB[idx];
    return da>=0&&da<=k&&((k-da)&1)===0&&db>=0&&db<=n-k&&((n-k-db)&1)===0;
   });
   if(!eligible.length)return [];
   const v=rng.choice(eligible);
   const p1=exact(a,v,k);if(!p1.length)return [];
   const p2=exact(v,b,n-k);return p2.length?[...p1,...p2.slice(1)]:[];
  };

  function laying(stepPath){
   if(!validStart(stepPath)||performance.now()>=deadlineMs)return null;
   const bends=collapseWaypoints(stepPath),key=bends.map(pk).join(';');
   if(memo.has(key))return memo.get(key);
   let checked;
   try{checked=checkPath(bends)}catch{memo.set(key,null);return null}
   counts.layouts++;
   const remSec=Math.max(0.05,Math.min(1.0,(deadlineMs-performance.now())/1000));
   const milp=solvePlacementMilp(highs,{
    goal,
    groups,
    segs:checked.s,
    cfg,
    allowTile:land.tile,
    lockedTiles:locked,
    tolerance,
    maxTiles:job.limits?.maxTiles??Infinity,
    timeLimit:remSec,
    seed
   });
   bumpStatus(milp.status);
   if(!milp.tiles){memo.set(key,null);return null}

   const tiles=milp.tiles;
   if(tiles.some(t=>!land.tile(t))||locked.some(t=>!tiles.some(q=>q.id===t.id&&q.x===t.x&&q.y===t.y&&q.pitch===t.pitch))){
    memo.set(key,null);return null;
   }
   const plan=checkedPlan(goal,checked.path,tiles,cfg);
   if(!plan||goal.some(n=>Math.abs(plan.report.matched.get(n.id).d-n.d)>tolerance+EPS)){
    memo.set(key,null);return null;
   }
   const audit=handAudit(score,cfg,plan);
   if(audit.blockedTurns||limits&&violations(audit,limits).length){memo.set(key,null);return null}
   const result=constructionData(job.title||'圈地方案',score,cfg,{plan,path:checked.path,region,feasible:true,hand:true,limits,handStats:audit});
   if(!result.check.controlsReplayed){memo.set(key,null);return null}

   counts.verified++;
   result.layoutStatus=milp.status;
   result.layoutScope='本候选路线、当前匹配域内的 HiGHS WASM 整数模型';
   result.assignmentEnumerationTruncated=milp.truncated;
   const m=result.stats,e=Math.round(result.check.maxAbsoluteMs*1000);
   const tileBound=goal.length+locked.length+1;
   const tie=job.priority==='turns'?m.turns*tileBound+m.tiles:m.tiles*(steps+1)+m.turns;
   const value=e*(tileBound+1)*(steps+1)+tie;
   const sol={path:stepPath,bends:checked.path,rawPlan:plan,audit,plan:result,value};
   memo.set(key,sol);
   return sol;
  }

  const started=[];
  if(job.path){
   const sol=laying(expandPath(job.path));
   if(sol)started.push(sol);
  }else{
   const checkpoints=[];
   if(headingVec)checkpoints.push([1,P(job.start.x+headingVec[0],job.start.y+headingVec[1])]);
   const firstOk=!checkpoints.length||(pf.inBounds(checkpoints[0][1].x,checkpoints[0][1].y)&&land.walk[land.index(checkpoints[0][1].x,checkpoints[0][1].y)]);
   if(firstOk){
    const sol=laying(guided([...checkpoints,[steps,job.end]]));
    if(sol)started.push(sol);
   }
   for(const hint of hints){
    if(performance.now()>=deadlineMs)break;
    const stops=[];let t=0;
    for(let i=1;i<hint.length;i++){t+=manhattan(hint[i-1],hint[i]);stops.push([t,hint[i]])}
    const sol=laying(guided(stops));
    if(sol)started.push(sol);
   }
   for(let i=0;i<12;i++){
    if(performance.now()>=deadlineMs||!firstOk)break;
    const a=checkpoints.length?checkpoints[0][1]:job.start;
    const p=relay(a,job.end,steps-checkpoints.length);
    const sol=p.length?laying(checkpoints.length?[job.start,...p]:p):null;
    if(sol)started.push(sol);
   }
  }

  let weights=null,out;
  if(started.length){
   started.sort((a,b)=>a.value-b.value);
   let best=started[0];
   const initial={tiles:best.plan.stats.tiles,turns:best.plan.stats.turns};
   if(!job.path&&iterations>0&&performance.now()<deadlineMs){
    const cut=(state,r,nearTurn)=>{
     const p=state.path,turns=[];
     for(let i=1;i<p.length-1;i++){
      if(p[i].x-p[i-1].x!==p[i+1].x-p[i].x||p[i].y-p[i-1].y!==p[i+1].y-p[i].y)turns.push(i);
     }
     const anchor=nearTurn&&turns.length?r.choice(turns):r.int(headingVec?1:0,Math.max(1,steps));
     const len=steps>=3?r.int(3,Math.min(36,steps)+1):steps;
     const lo=headingVec?1:0;
     const a=Math.max(lo,Math.min(steps-len,anchor-(len>>1)));
     return {state,a,b:a+len};
    };
    const alns=iterateAlns({
     initial:best,
     destroyOps:[(s,r)=>cut(s,r,true),(s,r)=>cut(s,r,false)],
     repairOps:[
      (d)=>{const seg=exact(d.state.path[d.a],d.state.path[d.b],d.b-d.a);return seg.length?laying([...d.state.path.slice(0,d.a),...seg,...d.state.path.slice(d.b+1)]):null},
      (d)=>{const seg=relay(d.state.path[d.a],d.state.path[d.b],d.b-d.a);return seg.length?laying([...d.state.path.slice(0,d.a),...seg,...d.state.path.slice(d.b+1)]):null}
     ],
     rng,
     iterations,
     deadlineMs
    });
    best=alns.best;
    counts.repairs=alns.repairs;
    weights=alns.weights;
   }
   out=best.plan;
   out.initialCandidate=initial;
  }else{
   out={solverStatus:'unknown',message:'预算和候选范围内未找到通过整曲回放的施工方案'};
  }
  out.pipeline={
   ...counts,
   cpSatStatuses:cpStatuses,
   highsStatuses:cpStatuses,
   alnsWeights:weights,
   seed,
   elapsedSeconds:Number(((performance.now()-t0)/1000).toFixed(3))
  };
  return out;
 }catch(err){
  return {solverStatus:'invalid',message:err.message};
 }
}
