import {fitTileTiming} from './score-fit.js';
import {planStops} from './stop-plan.js';
import {timingAudit,tempoOrder,turnClearance} from './timing.js';
import {autoPlanRoute} from './auto-route.js';
import {planPaintedAreaWithMilp,emptyAreaPlan} from './area-plan.js';
import {paintedRegion} from './area-grid.js';
import {compileLand} from './land.js';
import {metrics,targets,segments,straightPath,groupOnsets,WINDOW} from './model.js';
import {freeStraight,straightConflict} from './free-straight.js';
import {usage} from './compact.js';
import {checkedPlan} from './route-improve.js';
import {handAudit,violations} from './hand-plan.js';
import {getHighs} from './highs-loader.js';
import {solvePlacementMilp,solveRegionJob} from './region-solver.js';

async function refineRouteWithMilp(score,cfg,res,opts){
 if(!res?.feasible||!res.plan?.goal?.length||res.plan.goal.length>260)return res;
 if(!['reuse','shared'].includes(opts.strategy)&&opts.preference!=='route')return res;
 try{
  const highs=await getHighs();
  const goal=res.plan.goal,tol=Math.min(WINDOW,res.limits?res.limits.maxMs*cfg.speed/1000:WINDOW);
  const milp=solvePlacementMilp(highs,{
   goal,
   groups:groupOnsets(goal),
   segs:res.plan.segs,
   cfg,
   tolerance:tol,
   maxTiles:res.limits?.maxTiles??res.plan.tiles.length,
   timeLimit:0.45,
   seed:42
  });
  if(!milp.tiles||milp.tiles.length>=res.plan.tiles.length)return res;
  const plan=checkedPlan(goal,res.path,milp.tiles,cfg);
  if(!plan)return res;
  const audit=handAudit(score,cfg,plan);
  if(audit.blockedTurns||audit.alignedTurns>res.handStats.alignedTurns||res.limits&&violations(audit,res.limits).length)return res;
  if(opts.preference!=='route'&&audit.maxMs>res.handStats.maxMs+1e-6)return res;
  const stats=usage(plan);
  return {...res,plan,stats,handStats:audit,meanMs:audit.meanMs,maxMs:audit.maxMs,phrases:audit.phrases,shared:res.shared||stats.reused>0,layoutStatus:milp.status};
 }catch{
  return res;
 }
}

self.onmessage=async({data:{type,job,solverOptions,score,cfg,base,path:customPath,values,originalBpm,fitTempo=false,strategy='balanced',preference='timing',useLimits=false,limits,areaCells=null,straightOnly=false,lockedTiles=null}})=>{
 if(type==='region-job'){
  self.postMessage(await solveRegionJob(job,solverOptions));
  return;
 }
 if(type==='milp-route'){
  try{
   const highs=await getHighs();
   const goal=targets(score,cfg),segs=segments(customPath);
   let allowTile=()=>true,land=null;
   if(areaCells?.length){
    const reg=paintedRegion(areaCells);
    land=compileLand(reg);
    if(!land.legalPath(customPath)){
     self.postMessage({feasible:false,reason:'手拉路线超出了已涂选的限定区域'});return;
    }
    allowTile=land.tile;
   }
   const milp=solvePlacementMilp(highs,{
    goal,
    groups:groupOnsets(goal),
    segs,
    cfg,
    allowTile,
    tolerance:WINDOW,
    timeLimit:1.2,
    seed:42
   });
   if(!milp.tiles){
    self.postMessage({feasible:false,reason:'当前手拉路线下无满足全部音符的无重叠布砖（'+milp.status+'）'});return;
   }
   const plan=checkedPlan(goal,customPath,milp.tiles,cfg);
   if(!plan){
    self.postMessage({feasible:false,reason:'候选布砖未通过连续压板复核'});return;
   }
   if(turnClearance(plan,cfg).blockedTurns){
    self.postMessage({feasible:false,reason:'转弯会擦到砖边或同时压住多砖，请把弯点移到空地或单块砖正中心。'});return;
   }
   self.postMessage({feasible:true,tiles:milp.tiles,status:milp.status,stats:usage(plan)});
  }catch(err){
   self.postMessage({feasible:false,reason:err.message||'整数精排未完成'});
  }
  return;
 }
 if(type==='holds-straight'||type==='holds-compact'){
  const straight=type==='holds-straight';
  const timed=planStops(score,cfg,{straight,strategy,preference,useLimits,limits},lockedTiles);
  if(timed){self.postMessage(timed);return}
  type=straight?'full-straight':'plan';
 }
 if(type==='full-straight'){
  const path=straightPath(score,cfg),goal=targets(score,cfg),p=freeStraight(goal,segments(path),cfg);
  if(!p){self.postMessage({path:[],plan:emptyAreaPlan(score,cfg),name:'整首直线未通过',reason:(straightConflict(goal)||'整首直线未找到完整布砖。')+' 可调整速度、切换路线，或选择小节练习。',feasible:false});return}
  self.postMessage({path,plan:p,name:'整首直线',baseline:usage(p),stats:usage(p),feasible:true,phrases:[]});return;
 }
 const solve=async(s,c,b,allowMilp=true)=>{
  const opts={base:b,strategy,preference,useLimits,limits,straightOnly};
  if(areaCells!==null)return planPaintedAreaWithMilp(s,c,areaCells,opts);
  const res=autoPlanRoute(s,c,opts);
  return allowMilp?refineRouteWithMilp(s,c,res,opts):res;
 };
 if(type==='tempos'){
  const rows=[];
  for(const b of values){
   const c={...cfg,bpm:b},res=await solve(fitTempo?fitTileTiming(score,c):score,c,undefined,areaCells!==null),p=res.plan;
   rows.push({b,unavailable:res.feasible===false,m:metrics(p,c),timing:timingAudit(p,c),missing:p.report.missing.length,extra:p.report.extra.length,split:p.report.split.length,tiles:p.tiles.length});
  }
  rows.sort((a,b)=>tempoOrder(a,b,originalBpm));
  self.postMessage(rows);return;
 }
 self.postMessage(await solve(score,cfg,base,true));
};
