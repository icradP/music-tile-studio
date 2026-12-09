import {fitTileTiming} from './score-fit.js';
import {timingAudit,tempoOrder} from './timing.js';
import {autoPlanRoute} from './auto-route.js';
import {planPaintedArea} from './area-plan.js';
import {metrics,targets,segments,straightPath} from './model.js';
import {freeStraight,straightConflict} from './free-straight.js';
import {emptyAreaPlan} from './area-plan.js';
import {usage} from './compact.js';
self.onmessage=({data:{type,score,cfg,base,values,originalBpm,fitTempo=false,strategy='balanced',preference='timing',useLimits=false,limits,areaCells=null,straightOnly=false}})=>{
 if(type==='full-straight'){
   const path=straightPath(score,cfg),goal=targets(score,cfg),p=freeStraight(goal,segments(path),cfg);
   if(!p){self.postMessage({path:[],plan:emptyAreaPlan(score,cfg),name:'整首直线未通过',reason:(straightConflict(goal)||'整首直线未找到完整布砖。')+' 可调整速度、切换路线，或选择小节练习。',feasible:false});return}
   self.postMessage({path,plan:p,name:'整首直线',baseline:usage(p),stats:usage(p),feasible:true,phrases:[]});return;
 }
 const solve=(s,c,b)=>{
   const opts={base:b,strategy,preference,useLimits,limits,straightOnly};
   return areaCells===null?autoPlanRoute(s,c,opts):planPaintedArea(s,c,areaCells,opts);
 };
 if(type==='tempos'){
   const rows=values.map(b=>{
     const c={...cfg,bpm:b},res=solve(fitTempo?fitTileTiming(score,c):score,c),p=res.plan;
     return {b,unavailable:res.feasible===false,m:metrics(p,c),timing:timingAudit(p,c),missing:p.report.missing.length,extra:p.report.extra.length,split:p.report.split.length,tiles:p.tiles.length};
   }).sort((a,b)=>tempoOrder(a,b,originalBpm));
   self.postMessage(rows);return;
 }
 self.postMessage(solve(score,cfg,base));
};
