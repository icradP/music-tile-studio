import {timingAudit,compareTiming,runningCornerAudit} from './timing.js';
import {EPS,WINDOW,entryVariants,snapTile,straightPath,arrange,groupOnsets,segments,simulate,compare,routeLength,metrics} from './model.js';
import {compactPlan,usage} from './compact.js';
import {phraseIndex} from './phrase-index.js';
import {phraseRecipes,buildCircuit} from './phrase-circuit.js';
import {findMotifs,arrangeOnRoute,lassoPath} from './hand-route.js';
import {connectRestPhrase} from './rest-transfer.js';
import {handSeeds} from './hand-seeds.js';
export const handDefaults=Object.freeze({minRun:8,maxTurns:90,maxTiles:500,maxArea:50000,maxWidth:0,maxHeight:0,maxMs:80,minBars:2,priority:'balanced'});
export const handFields=[
 ['minRun','转向间最短直跑','格',1,20000],['maxTurns','最多转向','次',0,20000],
 ['maxTiles','最多实体砖','块',1,20000],['maxArea','总预留面积上限','格²',16,10000000],
 ['maxWidth','场地宽度上限','格，0 不限',0,100000],['maxHeight','场地高度上限','格，0 不限',0,100000],
 ['maxMs','最大起音偏差','ms',0,2000],['minBars','连续复用至少','小节',0,512]
];
export function handConstraints(input={}){
 const lim={...handDefaults,...input};for(const [key,label,,min,max] of handFields)if(!Number.isSafeInteger(lim[key])||lim[key]<min||lim[key]>max)throw Error(label+'需为 '+min+' 至 '+max+' 的整数');
 if(!['balanced','turns','space','tiles'].includes(lim.priority))throw Error('未知规划偏好');return lim;
}
export function handAudit(score,cfg,plan){
 const m=usage(plan),inner=plan.segs.slice(1,-1);
 const minRun=inner.length?Math.min(...inner.map(s=>s.len)):null;
 const phrases=plan.report.missing.length||plan.report.extra.length||plan.report.split.length?[]:phraseIndex(score,groupOnsets(plan.goal),plan.report.matched).runs;
 const timing=timingAudit(plan,cfg),corners=runningCornerAudit(plan,cfg);
 return {...m,minRun,maxMs:timing.maxMs,meanMs:timing.meanMs,maxPartMeanMs:timing.maxPartMeanMs,maxGapErrorMs:timing.maxGapErrorMs,repeatBars:phrases[0]?.bars||0,phrases,
  emptyTurns:corners.emptyTurns,alignedTurns:corners.alignedTurns,blockedTurns:corners.blockedTurns,
  cornerDuals:corners.cornerDuals,cornerBursts:corners.cornerBursts,cornerRapid:corners.cornerRapid,cornerSingles:corners.cornerSingles,cornerTouches:corners.cornerTouches,silentTurns:corners.silentTurns,tightRunLegs:corners.tightRunLegs,running:corners.running,
  reversals:plan.segs.filter((s,i)=>i&&(s.dx*plan.segs[i-1].dx+s.dy*plan.segs[i-1].dy===-1)).length,
  missed:plan.report.missing.length,extra:plan.report.extra.length,split:plan.report.split.length};
}
export function violations(a,c){
 const checks=[
 [a.missed+a.extra+a.split>0,'漏音、误触或和音错开'],
 [a.blockedTurns>0,'有 '+a.blockedTurns+' 处跑步转弯未留空或未正对单砖'],
 [a.running&&a.cornerDuals>0,'跑步拐弯处出现双音（含衔接处共 '+a.cornerDuals+' 处）'],
 [a.minRun!==null&&a.minRun<c.minRun,'最短直跑 '+a.minRun+' 格，要求至少 '+c.minRun],
 [a.turns>c.maxTurns,'需转向 '+a.turns+' 次，上限 '+c.maxTurns],
 [a.tiles>c.maxTiles,'需 '+a.tiles+' 块砖，上限 '+c.maxTiles],
 [a.siteArea>c.maxArea,'需预留 '+a.siteArea+' 格²，上限 '+c.maxArea],
 [c.maxWidth>0&&a.siteWidth>c.maxWidth,'需宽 '+a.siteWidth+' 格，上限 '+c.maxWidth],
 [c.maxHeight>0&&a.siteHeight>c.maxHeight,'需高 '+a.siteHeight+' 格，上限 '+c.maxHeight],
 [a.maxMs>c.maxMs+1e-6,'起音偏差 '+a.maxMs.toFixed(1)+' ms，上限 '+c.maxMs],
 [a.repeatBars<c.minBars,'连续复用 '+a.repeatBars+' 小节，要求至少 '+c.minBars]
 ];return checks.filter(x=>x[0]).map(x=>x[1]);
}
function priority(a,b,lim,base){
 const total=x=>.42*x.tiles/Math.max(1,base.tiles)+.36*x.siteArea/Math.max(1,base.siteArea)+.22*x.turns/Math.max(1,lim.maxTurns);
 const field={turns:'turns',space:'siteArea',tiles:'tiles'}[lim.priority];
 return compareTiming(a,b)||a.alignedTurns-b.alignedTurns||(field?a[field]-b[field]:0)||total(a)-total(b);
}
export function missingHand(base,limits,message){
 const goal=base.goal;return {name:'未找到合规手跑路线',hand:true,feasible:false,message,limits,path:[],phrases:[],baseline:usage(base),
 plan:{goal,segs:[],tiles:[],events:[],report:compare(goal,[],0),reasons:new Map()}};
}
export function planHand(score,cfg,input={},base=arrange(score,straightPath(score,cfg),cfg),hooks={}){
 const limits=handConstraints(input),baseline=usage(base),all=[],rejected=[],seen=new Set(),gs=groupOnsets(base.goal);
 function offer(path,precomputed,name){
   if(!path||path.length<2)return;const key=JSON.stringify(path);if(seen.has(key))return;seen.add(key);
   const ss=segments(path),length=routeLength(ss);if(gs.length&&(length+EPS<gs.at(-1)[0].d||length>Math.max(Math.ceil(score.beats*cfg.speed*60/cfg.bpm),Math.ceil(gs.at(-1)[0].d)+4)+EPS))return;
   let plan=precomputed||arrangeOnRoute(base,path,cfg,Math.min(WINDOW,limits.maxMs*cfg.speed/1000));
   if(!plan||plan.report.extra.length||plan.report.missing.length||plan.report.split.length)return;
   let a=handAudit(score,cfg,plan);
   if((limits.maxWidth&&a.siteWidth>limits.maxWidth||limits.maxHeight&&a.siteHeight>limits.maxHeight)&&
      (!limits.maxWidth||a.siteHeight<=limits.maxWidth)&&(!limits.maxHeight||a.siteWidth<=limits.maxHeight)){
     // Mirroring about x=y swaps the build dimensions without changing time.
     path=path.map(p=>({x:p.y,y:p.x}));const tiles=plan.tiles.map(t=>({...t,x:t.y,y:t.x})),segs=segments(path),events=simulate(tiles,segs,cfg);
     plan={...plan,tiles,segs,events,report:compare(plan.goal,events,routeLength(segs))};a=handAudit(score,cfg,plan);
   }
   const errs=violations(a,limits),summary={...a,phrases:undefined};
   if(errs.length){rejected.push({stats:summary,reasons:errs});return}
   const choice={name,hand:true,shared:true,feasible:true,path,plan,baseline,stats:usage(plan),limits,handStats:summary,phrases:a.phrases};all.push(choice);hooks.onCandidate?.(choice);
 }
 offer(straightPath(score,cfg),base,'直线手跑');
 const local=hooks.local??compactPlan(score,cfg,base,false);
 offer(local.path,local.plan,'少折返手跑');
 if(cfg.retrigger&&gs.length>3&&gs.length<=1500){
   const end=Math.ceil(gs.at(-1)[0].d)+3,motifs=findMotifs(gs),rs=phraseRecipes(gs,limits.minRun,motifs);
   const geom=handSeeds.slice();
   // Also vary folding and clearances from the requested minimum, independently
   // of the example. Only timed full-route replay decides whether a layout works.
   for(const s of handSeeds.filter((_,i)=>i%3===0)){
     const m=limits.minRun;
     geom.push({...s,m,shape:{...s.shape,branch:Math.max(m,s.shape.branch),margin:Math.max(m,s.shape.margin),lane:Math.max(m,s.shape.lane)},connect:{...s.connect,
       prefix:{...s.connect.prefix,gap:Math.max(m,s.connect.prefix.gap)},tail:{...s.connect.tail,gap:Math.max(m,s.connect.tail.gap)}}});
   }
   for(const s of geom){const recipe=rs[s.recipe];if(!recipe)continue;
     const work=buildCircuit(gs,recipe,s.shape,s.connect,Math.max(limits.minRun,s.m),end);if(!work)continue;
     const p=s.transfer?connectRestPhrase(base,cfg,work,s.transfer,Math.max(limits.minRun,s.m)):work.path;
     for(const path of entryVariants(p)){
       const plan=arrangeOnRoute(base,path,cfg,Math.min(WINDOW,Math.min(limits.maxMs,52)*cfg.speed/1000));
       if(plan)offer(path,plan,'乐句直道与回程支路');
     }
   }
   // A single long shared phrase can use a six-turn loop; no interlude is skipped.
   const endEven=snapTile(Math.ceil(gs.at(-1)[0].d)+4);
   for(const run of motifs.sort((a,b)=>b.n-a.n).slice(0,12)){
     for(const h of new Set([snapTile(limits.minRun),Math.max(8,snapTile(limits.minRun)),Math.max(12,snapTile(limits.minRun))]))for(const bias of [-4,-2,0,2,4]){
       const a=Math.max(0,snapTile(Math.round(gs[run.i][0].d)+bias));
       for(const bOff of [4,2]){
         const b=snapTile(Math.ceil(gs[run.i+run.n-1][0].d)+bOff);
         for(const path of entryVariants(lassoPath(a,b,2*Math.round(run.p/2),h,endEven,1)))offer(path,null,'长直道单圈复奏');
       }
     }
   }
 }
 if(!all.length){const fail=missingHand(base,limits,'本轮搜索未找到同时满足限制、和音与节奏的路线。');rejected.sort((a,b)=>a.reasons.length-b.reasons.length||priority(a.stats,b.stats,limits,baseline));fail.closest=rejected[0];return fail}
 all.sort((a,b)=>priority(a.handStats,b.handStats,limits,baseline));const best=all[0];
 best.previous={name:local.name,stats:local.stats};best.options=Object.fromEntries(['tiles','space','turns'].map(p=>[p,[...all].sort((a,b)=>priority(a.handStats,b.handStats,{...limits,priority:p},baseline))[0].handStats]));return best;
}
