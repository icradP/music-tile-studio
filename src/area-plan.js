import {BODY_HALF} from './runner.js';
import {nearestEntries} from './timing.js';
import {fitIntegerRoute} from './precision-layout.js';
import {SIZE,TILE_STEP,EPS,WINDOW,P,snapTile,isAlignedTile,straightLength,straightPath,segments,routeLength,compare,groupOnsets,targets,arrange} from './model.js';
import {handAudit,handConstraints,violations} from './hand-plan.js';
import {appendPoint,arrangeOnRoute} from './hand-route.js';
import {cleanPath,checkedPlan} from './route-improve.js';
import {refinePlacement} from './fixed-route.js';
import {gradualFolds,usage} from './compact.js';
import {autoPlanRoute} from './auto-route.js';
import {compileLand} from './land.js';
import {cellKey,cellBounds,paintedRegion} from './area-grid.js';
import {siteBounds} from './runner.js';
import {getHighs} from './highs-loader.js';
import {createPathfinder,solvePlacementMilp,solveRegionJob} from './region-solver.js';

const dirs=[[1,0],[0,1],[-1,0],[0,-1]];
const center=p=>P(p.x*SIZE+SIZE/2,p.y*SIZE+SIZE/2);
export function emptyAreaPlan(score,cfg){
 const goal=targets(score,cfg);return {goal,tiles:[],segs:[],events:[],reasons:new Map(),report:compare(goal,[])};
}
function rank(a,baseline,options,limits){
 const priority=limits?.priority??({reuse:'tiles',shared:'tiles',wide:'turns'}[options.strategy]||'balanced');
 const balance=a.tiles/Math.max(1,baseline.tiles)+a.siteArea/Math.max(1,baseline.siteArea)+.33*a.turns+.15*(a.minRun!==null&&a.minRun<4?4-a.minRun:0)+a.meanMs/90;
 const cornerHazard=a.running?[a.cornerDuals||0,a.cornerBursts||0,a.alignedTurns||0]:[0,0,0];
 const timing=[a.maxMs,a.maxPartMeanMs,a.meanMs,a.maxGapErrorMs].map(ms=>Math.round(ms*1e5));
 const spatial=[({space:a.siteArea,tiles:a.tiles,turns:a.turns}[priority]??0),balance];
 return options.preference==='route'?[...cornerHazard,...spatial,...timing]:[...cornerHazard,...timing,...spatial];
}
const better=(a,b)=>a.some((v,i)=>v<b[i]-EPS&&a.slice(0,i).every((n,j)=>Math.abs(n-b[j])<=EPS));

// Try rigid placements of an already verified musical layout. Rotate the full
// tile rectangle along with the path, and reject holes in either footprint.
function fitLayout(path,tiles,cells,land,admit,refit=null){
 const b=cellBounds(cells),shifts=[0,.5,1];
 for(const swap of [false,true])for(const sign of [1,-1])for(const flip of [1,-1]){
   const pt=p=>P((swap?p.y:p.x)*sign,(swap?p.x:p.y)*flip),q=path.map(pt);
   const ts=tiles.map(t=>{const p=pt(t);return {...t,x:p.x+(sign<0?-SIZE:0),y:p.y+(flip<0?-SIZE:0)}});
   const bounds=siteBounds(q,refit?[]:ts),lo=P(Math.ceil(b.x*SIZE-bounds.x),Math.ceil(b.y*SIZE-bounds.y));
   const hi=P(Math.floor(b.X*SIZE-bounds.X),Math.floor(b.Y*SIZE-bounds.Y));
   if(lo.x>hi.x||lo.y>hi.y)continue;
   const offsets=new Map(),add=(x,y)=>{if(x>=lo.x&&x<=hi.x&&y>=lo.y&&y<=hi.y)offsets.set(cellKey(x,y),P(x,y))};
   const alignOffset=(raw,ref)=>snapTile(ref+raw)-ref;
   for(const i of shifts)for(const j of shifts){
     const rx=Math.round(lo.x+i*(hi.x-lo.x)),ry=Math.round(lo.y+j*(hi.y-lo.y));
     add(rx,ry);
     if(ts.length)add(alignOffset(rx,ts[0].x),alignOffset(ry,ts[0].y));
   }
   const stride=Math.max(1,Math.ceil(cells.length/96));
   for(let i=0;i<cells.length;i+=stride){
     const rx=cells[i].x*SIZE-Math.floor(bounds.x),ry=cells[i].y*SIZE-Math.floor(bounds.y);
     add(rx,ry);
     if(ts.length)add(alignOffset(rx,ts[0].x),alignOffset(ry,ts[0].y));
   }
   function* translations(){
     yield* offsets.values();
     // Include all integral translations within the bounding box, including
     // arbitrary residues relative to the brush grid.
     const w=hi.x-lo.x+1,n=w*(hi.y-lo.y+1),count=Math.min(n,4096);
     // Large masks have a finite search budget. Sample across their full
     // extent, without confining translations to a particular grid residue.
     const gcd=(a,b)=>b?gcd(b,a%b):a;let stride=n<=count?1:Math.ceil(n*.618034);
     while(gcd(stride,n)!==1)stride++;
     for(let i=0,k=0;i<count;i++,k=(k+stride)%n){
       const x=lo.x+k%w,y=lo.y+Math.floor(k/w);
       if(!offsets.has(cellKey(x,y)))yield P(x,y);
     }
   }
   for(const d of translations()){
     const tp=q.map(p=>P(p.x+d.x,p.y+d.y));if(!land.legalPath(tp))continue;
     const tt=ts.map(t=>({...t,x:t.x+d.x,y:t.y+d.y}));if(!tt.every(t=>isAlignedTile(t)&&land.tile(t))){if(refit?.(tp))return;continue}
     if(admit(tp,tt))return;
     // Other translations of this orientation have identical events and audit.
     break;
   }
 }
}
export function planPaintedArea(score,cfg,cells,options={}){
 const base=options.base??arrange(score,straightPath(score,cfg),cfg),baseline=usage(base),goal=base.goal;
 let region,best=null,bestRank=null,closest=null;
 const failure=reason=>({name:reason,reason,region,feasible:false,status:'unknown',strategy:options.strategy,path:[],plan:emptyAreaPlan(score,cfg),baseline,issues:[reason],phrases:[]});
 try{region=paintedRegion(cells)}catch(e){return failure(e.message)}
 if(!region)return failure('先涂出允许跑步和摆砖的方块。');
 cells=cells.slice().sort((a,b)=>a.y-b.y||a.x-b.x);
 const land=compileLand(region),keys=new Set(cells.map(p=>cellKey(p.x,p.y))),has=(x,y)=>keys.has(cellKey(x,y));
 const groups=groupOnsets(goal),end=straightLength(score,cfg);
 const limits=options.useLimits?handConstraints(options.limits):null;
 if(cfg.voices){
   const g=groups.find(g=>g.length>cfg.voices);
   if(g)return failure('第 '+g[0].id+' 音所在的和音需要 '+g.length+' 块同时发声，当前上限是 '+cfg.voices+'。');
 }
 // Each distinct pitch needs its own disjoint 4×4 tile within the same
 // face-connected island. Count islands before exploring their routes.
 const unvisited=new Set(keys);let largest=0;
 for(const p of cells){
   if(!unvisited.delete(cellKey(p.x,p.y)))continue;
   const queue=[p];for(let i=0;i<queue.length;i++)for(const [dx,dy] of dirs){
     const x=queue[i].x+dx,y=queue[i].y+dy;if(unvisited.delete(cellKey(x,y)))queue.push(P(x,y));
   }
   largest=Math.max(largest,queue.length);
 }
 const pitches=new Set(),blocked=goal.find(g=>pitches.add(g.pitch).size>largest);
 if(blocked)return failure('到第 '+blocked.id+' 音已需要 '+pitches.size+' 种音砖，最大的连通涂区只有 '+largest+' 格。');
 function admit(path,tiles,name){
   if(!land.legalPath(path)||!tiles.every(t=>isAlignedTile(t)&&land.tile(t)))return false;
   const plan=checkedPlan(goal,path,tiles,cfg);if(!plan||routeLength(plan.segs)<end-EPS)return false;
   const audit=handAudit(score,cfg,plan),issues=limits?violations(audit,limits):audit.blockedTurns?['跑步转弯需留空或正对单砖']:[];
   if(!limits&&options.strategy==='wide'&&audit.minRun!==null&&audit.minRun<12)issues.push('宽敞少拐要求两次转向间至少直跑 3 砖');
   if(issues.length){if(!closest||issues.length<closest.length)closest=issues;return false}
   const r=rank(audit,baseline,options,limits);
   if(!bestRank||better(r,bestRank)){
     bestRank=r;best={name,region,feasible:true,status:'feasible',preference:options.preference??'timing',strategy:options.strategy,path,plan,baseline,stats:usage(plan),hand:true,handStats:audit,limits,issues:[],phrases:audit.phrases,shared:!!audit.repeatBars};
   }
   return true;
 }
 const seen=new Set(),budget=goal.length>160?24:goal.length>48?70:260;
 let trials=0,preciseAttempts=0;
 function trial(points,name){
   const p=cleanPath(points);if(p.length<2||!land.legalPath(p))return;
   const k=JSON.stringify(p);if(seen.has(k)||trials>=budget)return;seen.add(k);trials++;
   const segs=segments(p);
   if(routeLength(segs)<end-EPS||limits&&(segs.length-1>limits.maxTurns||segs.slice(1,-1).some(s=>s.len<limits.minRun)))return;
   const quick=arrangeOnRoute({goal},p,cfg,WINDOW,land.tile);
   const ok=quick&&admit(p,quick.tiles,name);
   if(ok&&nearestEntries(quick,cfg))return;
   if(segs.length>1&&preciseAttempts++<(goal.length>96?12:36)){
     const fitted=fitIntegerRoute(goal,segs,cfg,{tolerance:Math.min(1,limits?limits.maxMs*cfg.speed/1000:WINDOW),allowTile:land.tile,budget:180});
     if(fitted){admit(p,fitted.tiles,name);return}
     if(!ok){const relaxed=fitIntegerRoute(goal,segs,cfg,{allowTile:land.tile,tolerance:WINDOW,budget:90});if(relaxed)admit(p,relaxed.tiles,name)}
   }
 }
 // Maximal straight corridors. A one-brick corridor now has three legal
 // transverse centre coordinates. A two-cell corridor has one.
 const lanes=[];
 // The brush remains 4×4. Walk the *eroded* mask on every integer row and
 // column: off-centre straights and corners do not snap to painted brick centres.
 for(const [dx,dy] of dirs.slice(0,2)){
   const outer=dx?land.h:land.w,inner=dx?land.w:land.h;
   for(let v=0;v<outer;v++){let from=-1;
     for(let u=0;u<=inner;u++){
       const legal=u<inner&&land.walk[dx?v*land.w+u:u*land.w+v];
       if(legal&&from<0)from=u;
       if(!legal&&from>=0){
         if(u-from>1)lanes.push({p:P(land.origin.x+(dx?from:v),land.origin.y+(dx?v:from)),dx,dy,span:u-from-1});
         from=-1;
       }
     }
   }
 }
 // Prefer the centre lane before de-duplicating strips. A return on
 // the edge of a one-tile corridor would graze the plate off-centre.
 const offset=l=>Math.abs((l.dx?l.p.y:l.p.x)%TILE_STEP);
 lanes.sort((a,b)=>b.span-a.span||offset(a)-offset(b));
 const laneWalk=(lane,first,low,high)=>{
   let d=0,at=0,target=first;const {p,dx,dy}=lane,path=[p];
   while(d<end&&path.length<2048){
     const step=Math.min(end-d,Math.abs(target-at));if(!step)return [];
     at+=Math.sign(target-at)*step;d+=step;path.push(P(p.x+dx*at,p.y+dy*at));
     target=target===low?high:low;
   }
   return d===end?path:[];
 };
 // A straight candidate needs sufficient continuous clearance for the whole score.
 const eligible=lanes.filter(l=>l.span>=end),sample=eligible.length>24?Array.from({length:24},(_,i)=>eligible[Math.round(i*(eligible.length-1)/23)]):eligible;
 for(const l of sample){
   trial(laneWalk(l,end,0,l.span),'区内直线');
   if(best&&nearestEntries(best.plan,cfg))break;
   const flip={p:P(l.p.x+l.dx*l.span,l.p.y+l.dy*l.span),dx:-l.dx,dy:-l.dy,span:l.span};
   trial(laneWalk(flip,end,0,l.span),'区内直线');
 }
 const branches=cells.some(p=>[0,2].some(i=>has(p.x+dirs[i][0],p.y))&&[1,3].some(i=>has(p.x,p.y+dirs[i][1])));
 if(!options.straightOnly){
   if(cfg.retrigger&&groups.length>1){
     const pairs=groups.filter((g,i)=>i&&g.length===groups[i-1].length&&g.every((n,k)=>n.pitch===groups[i-1][k].pitch)).length;
     // Sample how many pairs to reuse, so wider strips can buy fewer turns.
     const caps=new Set([pairs,...Array.from({length:Math.min(pairs,8)},(_,i)=>Math.ceil(pairs*(i+1)/Math.min(pairs,8)))]);
     for(const cap of caps)for(const inset of [1,2,3,4]){
       const c=gradualFolds(base,groups,cfg,end,inset,cap);
       if(c)fitLayout(c.path,c.plan.tiles,cells,land,(p,ts)=>admit(p,ts,'区内同音折返'));
     }
   }
   // Prioritize corners and endpoints; follow fresh edges with few turns.
   if(branches){
     const degree=p=>dirs.reduce((v,[x,y])=>v+has(p.x+x,p.y+y),0);
     const starts=cells.filter(p=>degree(p)===1).concat(cells.filter(p=>degree(p)===2),cells.filter(p=>degree(p)>2));
     const sample=starts.length<=32?starts:[...starts.slice(0,8),...Array.from({length:24},(_,i)=>starts[Math.floor(i*starts.length/24)])];
     for(const bias of [0,1,2,3])for(const start of sample){
       if(trials>=Math.ceil(budget*.37))break;
       const path=[center(start)],visits=new Map();let p=start,heading=bias,left=end;
       for(let steps=0;left>0&&steps<4096;steps++){
         let bestMove=null;
         for(let j=0;j<4;j++){
           const i=(bias+j)%4,[dx,dy]=dirs[i],q=P(p.x+dx,p.y+dy);
           if(!has(q.x,q.y))continue;
           const k=[cellKey(p.x,p.y),cellKey(q.x,q.y)].sort().join('/'),count=visits.get(k)||0;
           const cost=count*8+(i===heading?0:(i+2)%4===heading?3:1);
           if(!bestMove||cost<bestMove.cost)bestMove={q,i,k,cost};
         }
         if(!bestMove)break;
         const {q,i,k}=bestMove,step=Math.min(left,SIZE),at=center(p);
         appendPoint(path,at.x+dirs[i][0]*step,at.y+dirs[i][1]*step);
         visits.set(k,(visits.get(k)||0)+1);left-=step;heading=i;p=q;
       }
       if(!left)trial(path,'沿涂区转弯');
     }
   }
   // Returning past the opposite face triggers the earlier tile again. Target
   // spacings predict useful first turning points and full round-trip periods.
   const fold=new Map(),period=new Map(),sig=groups.map(g=>g.map(n=>n.pitch).sort().join(','));
   for(let i=0;i<groups.length;i++)for(let j=i+1;j<Math.min(groups.length,i+100);j++)if(sig[i]===sig[j]){
     const a=groups[i][0].d,b=groups[j][0].d,r=Math.round((a+b+SIZE+2*BODY_HALF)/2),span=Math.round((b-a)/2);
     fold.set(r,1+(fold.get(r)||0));period.set(span,1+(period.get(span)||0));
   }
   const top=m=>[...m].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).map(o=>o[0]).slice(0,16);
   const novel=new Set();
   for(const l of lanes.slice(0,48)){
     // Equivalent strips need not consume the candidate budget.
     const key=l.dx+','+l.span;if(novel.has(key)&&!branches)continue;novel.add(key);
     const n=l.span;
     if(n<Math.min(4,end))continue;
     for(const first of new Set([...top(fold),n,...top(period),...Array.from({length:Math.min(n,20)},(_,i)=>n-i)])){
       if(first<=0||first>n||first>=end)continue;
       // A single return may end behind the starting position. Reserve that
       // space by shifting the starting point inside the corridor.
       const tail=2*first-end,offset=Math.max(0,-tail);
       if(first+offset<=n){
         const point=d=>P(l.p.x+l.dx*(d+offset),l.p.y+l.dy*(d+offset));
         trial([point(0),point(first),point(tail)],'区内直道折返复用');
       }
       for(const low of new Set([0,Math.max(0,first-(end-first)),...top(period).map(s=>first-s),Math.round((groups[0]?.[0].d||0)+SIZE/2+BODY_HALF)])){
         if(low<0||low>=first)continue;
         trial(laneWalk(l,first,low,first),'区内直道折返复用');
         if(trials>=budget)break;
       }
       if(trials>=budget)break;
     }
     if(trials>=budget)break;
   }
   // Use the existing phrase/serpentine optimizer as another source of 2D
   // layouts, but place them in the actual world coordinates of this mask.
   if(branches&&cells.length>=new Set(goal.map(n=>n.pitch)).size){
     // The best open-field loop need not fit a long, narrow painted site.
     // Include its real dimensions when comparing complete routes.
     const site=cellBounds(cells),width=(site.X-site.x)*SIZE,height=(site.Y-site.y)*SIZE;
     const fitLimits=limits?{...limits,maxWidth:Math.min(width,limits.maxWidth||width),maxHeight:Math.min(height,limits.maxHeight||height)}
       :{maxWidth:width,maxHeight:height,minRun:options.strategy==='wide'?12:1,minBars:0,
         maxMs:Math.min(2000,Math.ceil(WINDOW*1000/cfg.speed)),maxTurns:Math.min(end,20000),maxTiles:Math.min(20000,Math.max(1,goal.length)),maxArea:width*height};
     const free=autoPlanRoute(score,cfg,{base,strategy:options.strategy,preference:options.preference,useLimits:true,limits:fitLimits,paintedBounds:{width,height}});
     if(free.feasible){let refits=0;
       fitLayout(free.path,free.plan.tiles,cells,land,(p,ts)=>admit(p,ts,'区内'+free.name),p=>{
         if(++refits>16)return false;
         const fitted=fitIntegerRoute(goal,segments(p),cfg,{allowTile:land.tile,tolerance:.5,budget:180});
         return fitted&&admit(p,fitted.tiles,'区内'+free.name);
       });
     }
   }
 }
 if(best){const refined=refinePlacement(best.plan,cfg,land.tile,limits?.priority==='tiles'||['reuse','shared'].includes(options.strategy));if(refined)admit(best.path,refined.tiles,best.name)}
 return best??failure(closest?'区内候选超出限制：'+closest.join('；'):options.straightOnly?'涂区中未找到能完整演奏的直线。可加长长条，或选自动规划尝试折返。':'在当前涂区和搜索预算内未找到完整跑法。可加长通道或涂宽转角，再试一次。');
}

// Asynchronous Web Worker entrypoint: upgrades painted-area solving with
// HiGHS WebAssembly 0-1 MILP brick placement + Space-Time A* + ALNS search.
export async function planPaintedAreaWithMilp(score,cfg,cells,options={}){
 const syncRes=planPaintedArea(score,cfg,cells,options);
 if(!cells?.length)return syncRes;
 let region;
 try{region=paintedRegion(cells)}catch{return syncRes}
 if(!region)return syncRes;

 const base=options.base??arrange(score,straightPath(score,cfg),cfg);
 const baseline=usage(base),goal=base.goal;
 if(!goal.length)return syncRes;
 const land=compileLand(region),groups=groupOnsets(goal),end=Math.round(straightLength(score,cfg));
 const limits=options.useLimits?handConstraints(options.limits):null;
 if(cfg.voices&&groups.some(g=>g.length>cfg.voices))return syncRes;

 let best=syncRes.feasible?syncRes:null;
 let bestRank=best?rank(best.handStats,baseline,options,limits):null;
 const tol=Math.min(WINDOW,limits?limits.maxMs*cfg.speed/1000:WINDOW);

 function tryUpgrade(path,tiles,name,extra={}){
  if(!land.legalPath(path)||!tiles.every(t=>isAlignedTile(t)&&land.tile(t)))return false;
  const plan=checkedPlan(goal,path,tiles,cfg);
  if(!plan||routeLength(plan.segs)<end-EPS)return false;
  const audit=handAudit(score,cfg,plan),issues=limits?violations(audit,limits):audit.blockedTurns?['跑步转弯需留空或正对单砖']:[];
  if(!limits&&options.strategy==='wide'&&audit.minRun!==null&&audit.minRun<12)return false;
  if(issues.length)return false;
  const r=rank(audit,baseline,options,limits);
  if(!bestRank||better(r,bestRank)){
   bestRank=r;
   best={name,region,feasible:true,status:'feasible',preference:options.preference??'timing',strategy:options.strategy,path,plan,baseline,stats:usage(plan),hand:true,handStats:audit,limits,issues:[],phrases:audit.phrases,shared:!!audit.repeatBars,...extra};
   return true;
  }
  return false;
 }

 let highs;
 try{highs=await getHighs()}catch{return syncRes}

 // 1. Global HiGHS MILP placement optimization on the best discovered route
 if(best&&goal.length<=220){
  const milp=solvePlacementMilp(highs,{
   goal,
   groups,
   segs:best.plan.segs,
   cfg,
   allowTile:land.tile,
   tolerance:tol,
   maxTiles:limits?.maxTiles??Infinity,
   timeLimit:0.45,
   seed:42
  });
  if(milp.tiles)tryUpgrade(best.path,milp.tiles,best.name,{layoutStatus:milp.status});
 }

 // 2. Full Space-Time A* + HiGHS MILP + ALNS search when heuristics fail on holed/irregular masks
 //    or when reuse/shared strategies can compress short/medium scores further.
 const distinctPitches=new Set(goal.map(n=>n.pitch)).size;
 const wantDeepSearch=!options.straightOnly&&end>=1&&end<=1400&&goal.length<=72&&(!best||(['reuse','shared'].includes(options.strategy)&&best.stats.tiles>distinctPitches+2&&goal.length<=36));
 if(wantDeepSearch){
  const pf=createPathfinder(land);
  if(pf.cells.length>=2){
   const sortedCells=cells.slice().sort((a,b)=>a.y-b.y||a.x-b.x);
   const keys=new Set(sortedCells.map(p=>cellKey(p.x,p.y))),has=(x,y)=>keys.has(cellKey(x,y));
   const deg=p=>dirs.reduce((v,[dx,dy])=>v+Number(has(p.x+dx,p.y+dy)),0);
   const anchors=[];
   const pushAnchor=pt=>{
    if(pf.inBounds(pt.x,pt.y)&&land.walk[land.index(pt.x,pt.y)]&&!anchors.some(q=>q.x===pt.x&&q.y===pt.y))anchors.push(pt);
   };
   for(const c of sortedCells.filter(p=>deg(p)<=2))pushAnchor(center(c));
   pushAnchor(pf.cells[0]);
   pushAnchor(pf.cells.at(-1));
   pushAnchor(pf.cells[pf.cells.length>>1]);

   const pairs=[];
   const preferLoop=['reuse','shared'].includes(options.strategy)&&(end&1)===0;
   if(preferLoop&&anchors.length)pairs.push([anchors[0],anchors[0],1e6]);
   for(const s of anchors.slice(0,5)){
    const sIdx=pf.toIdx(s.x,s.y);
    for(const f of [...anchors].reverse()){
     if(preferLoop&&s.x===f.x&&s.y===f.y)continue;
     const fIdx=pf.toIdx(f.x,f.y),d=pf.bfsTo(fIdx)[sIdx];
     if(d>=0&&d<=end&&((end-d)&1)===0){
      pairs.push([s,f,Math.abs(s.x-f.x)+Math.abs(s.y-f.y)]);
      if(pairs.length>=4)break;
     }
    }
    if(pairs.length>=4)break;
   }
   pairs.sort((a,b)=>b[2]-a[2]);

   for(const [startPt,endPt] of pairs.slice(0,3)){
    const jobRes=await solveRegionJob({
     region,
     score,
     settings:cfg,
     start:startPt,
     end:endPt,
     distance:end,
     tolerance:tol,
     priority:options.strategy==='wide'?'turns':'tiles',
     ...(limits?{limits}:{})
    },{seed:42,seconds:0.75,iterations:8});
    if(jobRes.solverStatus==='feasible'&&jobRes.path?.length&&jobRes.tiles?.length){
     tryUpgrade(jobRes.path,jobRes.tiles,'区内时空寻路与整数规划',{layoutStatus:jobRes.layoutStatus,pipeline:jobRes.pipeline});
     if(best)break;
    }
   }
  }
 }

 return best??syncRes;
}
