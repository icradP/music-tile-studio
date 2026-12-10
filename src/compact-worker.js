import {fitTileTiming} from './score-fit.js';
import {timingAudit,tempoOrder} from './timing.js';
import {autoPlanRoute} from './auto-route.js';
import {planPaintedAreaWithMilp,emptyAreaPlan} from './area-plan.js';
import {metrics,targets,segments,straightPath,groupOnsets,WINDOW} from './model.js';
import {freeStraight,straightConflict} from './free-straight.js';
import {usage} from './compact.js';
import {checkedPlan} from './route-improve.js';
import {handAudit,violations} from './hand-plan.js';
import {getHighs} from './highs-loader.js';
import {solvePlacementMilp,solveRegionJob} from './region-solver.js';

async function refineRouteWithMilp(score,cfg,res,opts){
 if(!res?.feasible||!res.plan?.goal?.length||res.plan.goal.length>140)return res;
 if(!['reuse','shared'].includes(opts.strategy)&&opts.preference!=='route')return res;
 try{
  const highs=await getHighs();
  const goal=res.plan.goal,tol=Math.min(WINDOW,res.limits?res.limits.maxMs*cfg.speed/1000:1);
  const milp=solvePlacementMilp(highs,{
   goal,
   groups:groupOnsets(goal),
   segs:res.plan.segs,
   cfg,
   tolerance:tol,
   maxTiles:res.limits?.maxTiles??res.plan.tiles.length,
   timeLimit:0.35,
   seed:42
  });
  if(!milp.tiles||milp.tiles.length>=res.plan.tiles.length)return res;
  const plan=checkedPlan(goal,res.path,milp.tiles,cfg);
  if(!plan)return res;
  const audit=handAudit(score,cfg,plan);
  if(res.limits&&violations(audit,res.limits).length)return res;
  if(opts.preference!=='route'&&audit.maxMs>res.handStats.maxMs+1e-6)return res;
  const stats=usage(plan);
  return {...res,plan,stats,handStats:audit,meanMs:audit.meanMs,maxMs:audit.maxMs,phrases:audit.phrases,shared:res.shared||stats.reused>0,layoutStatus:milp.status};
 }catch{
  return res;
 }
}

self.onmessage=async({data:{type,job,solverOptions,score,cfg,base,values,originalBpm,fitTempo=false,strategy='balanced',preference='timing',useLimits=false,limits,areaCells=null,straightOnly=false}})=>{
 if(type==='region-job'){
  self.postMessage(await solveRegionJob(job,solverOptions));
  return;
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
