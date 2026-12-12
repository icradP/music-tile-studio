import {runFolds,openingLoops} from './run-folds.js';
import {reusableRuns} from './reusable-runs.js';
import {BODY_HALF,siteBounds} from './runner.js';
import {compareTiming,nearestEntries,turnClearance} from './timing.js';
import {fitIntegerRoute,precisionTurns,splicePrecisionSuffix} from './precision-layout.js';
import {refinePlacement} from './fixed-route.js';
// Universal automatic 2D route & tile-reuse planner.
// Enumerate, verify and rank routes. An incomplete or out-of-limits preview is always marked as such.
import {P,SIZE,BODY_SIZE,entryVariants,EPS,WINDOW,snapTile,ceilTile,floorTile,straightPath,arrange,groupOnsets,segments,routeLength,simulate,compare,overlaps,metrics} from './model.js';
import {compactPlan,usage} from './compact.js';
import {planHand,handAudit,violations,handConstraints} from './hand-plan.js';
import {findMotifs,findOnsetMotifs,arrangeOnRoute,lassoPath,appendPoint} from './hand-route.js';
import {sharedFieldCandidates} from './shared-field.js';
import {foldedReusePaths} from './folded-reuse.js';
import {quietTail} from './quiet-tail.js';
import {compileLand,rasterizeRegion} from './land.js';
import {searchBoard} from './board-search.js';
import {cleanPath,checkedPlan,complete,improveWalk,refineCorridors} from './route-improve.js';
import {loopExitPaths,chainedLoopPaths,evenSweeps} from './loop-exit.js';
import {hubLoopPaths} from './hub-loops.js';

const signature=g=>g.map(t=>t.pitch).sort((a,b)=>a-b).join('.');

function maxLinearSpan(u){return Math.max(u.siteWidth,u.siteHeight)}

function uTurnBridgeScore(ds,sizes,t1,gap,running,relaxRapid=false,chordBuf=4.5){
 const t2=t1+gap;
 let l=0,r=ds.length;while(l<r){const m=(l+r)>>1;if(ds[m]<t1-10)l=m+1;else r=m}
 let min1=12,min2=12,near1_4=0,near2_4=0,near1_6=0,near2_6=0,onBridge=0,chordOnBridge=false,inRapid=false;
 for(let k=Math.max(0,l-2);k<ds.length&&ds[k]<=t2+10;k++){
   const d=ds[k],sz=sizes[k],d1=Math.abs(d-t1),d2=Math.abs(d-t2);
   if(running&&sz>1&&(d1<chordBuf-EPS||d2<chordBuf-EPS))return -1e9;
   if(d1<4-EPS)near1_4+=sz;
   if(d2<4-EPS)near2_4+=sz;
   if(d1<6-EPS)near1_6+=sz;
   if(d2<6-EPS)near2_6+=sz;
   if(d>=t1-2+EPS&&d<=t2+2-EPS){onBridge+=sz;if(sz>1)chordOnBridge=true}
   if(running&&k+1<ds.length&&ds[k+1]-d<6.8-EPS){
     if((t1>d-3.5+EPS&&t1<ds[k+1]+3.5-EPS)||(t2>d-3.5+EPS&&t2<ds[k+1]+3.5-EPS))inRapid=true;
   }
   min1=Math.min(min1,d1-(sz>1?2.4:0));
   min2=Math.min(min2,d2-(sz>1?2.4:0));
 }
 if(!running)return Math.min(min1,min2)*2.4+Math.min(4,min1+min2)*0.4;
 if(gap<=12&&chordOnBridge)return -1e9;
 const rapidViol=near1_4>=2||near2_4>=2||inRapid||(gap<=12&&onBridge>=2);
 if(rapidViol&&!relaxRapid)return -1e9;
 const emptyAll=near1_6===0&&near2_6===0&&onBridge===0;
 const emptyTurns=near1_6===0&&near2_6===0;
 return Math.min(min1,min2)*2.4+(emptyAll?42:emptyTurns?22:0)-onBridge*1.6-(rapidViol?150+(near1_4+near2_4)*20:0);
}

// Build quiet-corner 2D serpentine (S-curve) paths with >= 1 full brick clear grass between rows.
// In running mode, dynamically chooses per-row bridge height (12..24) so turns and transitions
// land inside musical rests / long notes ("拐弯和衔接处什么都不踩").
export function serpentinePaths(gs,totalLen,minRun=8,strategy='balanced',limits=null,running=false,pauses=null){
 const out=[],seen=new Set();
 const add=(path,name)=>{
   if(!path||path.length<2)return;
   const key=JSON.stringify(path);
   if(!seen.has(key)){seen.add(key);out.push({path,name})}
 };
 if(totalLen<=Math.max(20,minRun*2+4))return out;
 const ds=gs.map(g=>g[0].d),sizes=gs.map(g=>g.length);
 const stepSize=2;
 const scales=totalLen>600?[0.76,0.92,1.15]:running?[0.65,0.9,1.15,1.45,1.85]:[0.7,0.85,1.05,1.35,1.75];
 const gaps=minRun<=4&&totalLen<=240?[8,12,16]:running&&totalLen<=1800?[16,20,12]:[12,16];

 for(const laneGap of gaps){
   if(laneGap<minRun)continue;
   const rawGaps=totalLen>3000?[laneGap,12,16]:[laneGap,12,16,20,24];
   const gapChoices=running?[...new Set(rawGaps.filter(g=>g>=minRun))]:[laneGap];
   const idealSquare=Math.sqrt(totalLen*laneGap*1.25);
   const widths=scales.map(scale=>Math.round(idealSquare*scale));
   if(strategy==='wide')for(const rows of [3,4,6,8,12])widths.push(Math.ceil((totalLen-(rows-1)*laneGap)/rows));
   if(limits?.maxWidth)widths.unshift(limits.maxWidth-8);
   for(const requested of new Set(widths)){
     const baseW=Math.max(minRun+4,requested);
     if(baseW>=totalLen-minRun)continue;

     const path=[P(0,SIZE/2)];
     let curX=0,curY=SIZE/2,dir=1,s=0,ok=true;
     const wideOver=totalLen>2400?14:40;
     const windows=running?[[0.68,1.32,10,false,4.5],[0.45,1.72,wideOver,false,3.6],[0.55,1.45,14,true,3.6]]:[[0.72,1.28,8,false,3.6]];
     while(totalLen-s>baseW+laneGap+minRun){
       const rem=totalLen-s;
       let bestLen=null,bestGap=laneGap,bestScore=-Infinity;
       for(const [fLo,fHi,over,relaxRapid,cBuf] of windows){
         const loRaw=Math.max(minRun,Math.floor(baseW*fLo)),lo=loRaw+(loRaw&1);
         for(const gTry of gapChoices){
           const hi=Math.min(rem-gTry-minRun,Math.ceil(baseW*fHi));
           if(hi<lo)continue;
           for(let cand=lo;cand<=hi;cand+=stepSize){
             const nextX=curX+dir*cand;
             if(dir>0&&nextX>baseW+over||dir<0&&nextX<-over)continue;
             if(limits?.maxWidth&&(nextX<0||nextX>limits.maxWidth-BODY_SIZE))continue;
             // A pause can coincide with a turn. Otherwise leave room to
             // press and release the direction key between the two actions.
             if(pauses?.some(d=>[s+cand,s+cand+gTry].some(t=>Math.abs(t-d)>EPS&&Math.abs(t-d)<minRun)))continue;
             const bSc=uTurnBridgeScore(ds,sizes,s+cand,gTry,running,relaxRapid,cBuf);
             if(bSc<-1e8)continue;
             const widthPreference=-Math.abs(cand-baseW)*0.025-Math.abs(gTry-laneGap)*0.08;
             const sc=bSc+widthPreference;
             if(sc>bestScore){bestScore=sc;bestLen=cand;bestGap=gTry}
           }
         }
         // Stop widening if we already found an empty-turn or non-rapid bridge
         if(bestLen!==null&&(!running||relaxRapid||bestScore>=15||fLo<0.5))break;
       }
       if(bestLen===null){ok=false;break}
       curX+=dir*bestLen;
       appendPoint(path,curX,curY);
       curY+=bestGap;
       appendPoint(path,curX,curY);
       s+=bestLen+bestGap;
       dir=-dir;
     }
     if(!ok)continue;
     const tail=totalLen-s;
     if(tail>=(running?Math.min(minRun,8):1)){
       appendPoint(path,curX+dir*tail,curY);
       for(const trial of entryVariants(path))add(trial,'自动盘绕回路');
     }
   }
 }
 return out;
}

// Extended periodic loop & shuttle search (supports up to 180 onset groups with >= 2-brick lane height)
function extendedReusePaths(gs,cfg,end,minRun=8){
 const pairs=new Map(),folds=new Map(),pad=BODY_HALF;
 const cap=Math.min(gs.length,180);
 for(let i=0;i<cap;i++)for(let j=i+1;j<cap;j++){
   if(signature(gs[i])!==signature(gs[j]))continue;
   const a=gs[i][0].d,b=gs[j][0].d,period=2*Math.round((b-a)/2);
   if(period>=minRun*2)pairs.set(period,(pairs.get(period)||0)+1);
   const r=Math.round((a+b+SIZE+2*pad)/2);
   if(r>=minRun)folds.set(r,(folds.get(r)||0)+1);
 }
 const top=(m,n)=>[...m].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,n).map(x=>x[0]);
 const out=[],seen=new Set();
 const walk=(first,legs)=>{
   const p=[P(0,SIZE/2)];let left=end,i=0;
   while(left>0&&p.length<140){
     const [dx,dy,len]=i===0?first:legs[(i-1)%legs.length];
     const n=Math.min(len,left),a=p.at(-1);
     if(n<=0)return null;
     appendPoint(p,a.x+dx*n,a.y+dy*n);left-=n;i++;
   }
   return left===0?p:null;
 };
 const add=(p,name)=>{if(!p||p.length<3)return;const k=JSON.stringify(p);if(!seen.has(k)){seen.add(k);out.push({path:p,name})}};

 const left=Math.round(gs[0][0].d+SIZE/2+pad);
 for(const r of top(folds,6)){
   const span=r-left;
   if(r>=end||span<minRun)continue;
   add(walk([1,0,r],[[-1,0,end]]),'折返复用');
   add(walk([1,0,r],[[-1,0,span],[1,0,span]]),'往返复用');
 }
 for(const perimeter of top(pairs,4)){
   if(perimeter>=end||perimeter<Math.max(24,minRun*4))continue;
   const semi=perimeter/2;
   for(const height of new Set([Math.max(8,minRun,Math.floor(semi/3)),Math.max(12,minRun,Math.floor(semi/2))])){
     const width=semi-height;
     if(width<minRun||height<minRun)continue;
     for(const lead of new Set([Math.max(minRun,width-4),Math.max(minRun,Math.ceil(width/2))])){
       add(walk([1,0,lead],[[0,1,height],[-1,0,width],[0,-1,height],[1,0,width]]),'环形复用');
     }
   }
 }
 for(const run of [...findMotifs(gs),...findOnsetMotifs(gs,0.3)].sort((a,b)=>b.n-a.n).slice(0,10)){
   for(const h of new Set([Math.max(8,snapTile(minRun)),Math.max(12,snapTile(minRun))]))for(const bias of [-2,0,2]){
     const a=Math.max(0,snapTile(Math.round(gs[run.i][0].d)+bias)),b=snapTile(Math.ceil(gs[run.i+run.n-1][0].d)+4);
     add(lassoPath(a,b,2*Math.round(run.p/2),h,snapTile(end),1),'乐句回环复用');
   }
 }
 return out;
}

export function autoPlanRoute(score,cfg,options={}){
 const strategy=options.strategy||'balanced';
 if(options.board){
   const c=options.useLimits?handConstraints(options.limits):null;
   const b={...options.board};if(c){b.minRun=Math.max(b.minRun??1,c.minRun);b.maxTurns=Math.min(b.maxTurns??Infinity,c.maxTurns);b.tolerance=Math.min(b.tolerance??1,c.maxMs*cfg.speed/1000,WINDOW)}
   const result=searchBoard(score,cfg,b),s=usage(result.plan),a=handAudit(score,cfg,result.plan);
   const issues=c?violations(a,c):a.blockedTurns?['固定砖区存在偏心或多砖转弯']:[],ok=result.feasible&&!issues.length;
   return {...result,region:b.region,name:ok?'固定砖区演奏路线':'固定砖区（未找到合规跑法）',strategy,
     feasible:ok,status:result.feasible&&!ok?'unknown':result.status,baseline:s,stats:s,handStats:a,hand:true,shared:s.reused>0,phrases:a.phrases,limits:c,issues};
 }
 const region=options.region?(options.region.rows?options.region:rasterizeRegion(options.region)):null;
 const land=region?compileLand(region):null;
 const legal=(path,tiles)=>!land||(land.legalPath(path)&&tiles.every(t=>land.tile(t)));
 const basePath=straightPath(score,cfg),baseLength=basePath[1].x-basePath[0].x;
 const base=options.base||arrange(score,basePath,cfg);
 const baseline=usage(base);
 const gs=groupOnsets(base.goal);

 // A noncompliant reference preview stays editable, but is never a feasible result.
 const customLimits=options.useLimits?handConstraints(options.limits):null;
 function outside(){
   const reason='本轮未找到完整身位在场地内且可布砖的路线';
   const plan={segs:[],goal:base.goal,events:[],tiles:[],report:compare(base.goal,[]),reasons:new Map()};
   return {name:reason,reason,region,status:'unknown',feasible:false,strategy,path:[],plan,stats:usage(plan),baseline,issues:[reason],phrases:[]};
 }
 if(!gs.length){
   if(!legal(basePath,base.tiles))return outside();
   const audit=handAudit(score,cfg,base),issues=customLimits?violations(audit,customLimits):[];
   return {region,name:issues.length?'静音直线（参考预览，超出限制）':'静音直线',strategy,feasible:!issues.length,status:issues.length?'unknown':'feasible',issues,limits:customLimits,path:basePath,plan:base,baseline,stats:baseline,handStats:audit,phrases:[]};
 }
 const walkMode=cfg.speed<=8.5,runMode=!walkMode;
 const fitsStops=p=>!runMode||!options.canStop||p.segs.length<=1||options.canStop(p);
 const minRun=customLimits?customLimits.minRun:(strategy==='wide'?(walkMode?8:12):walkMode?2:strategy==='reuse'?4:8);
 const totalLen=Math.max(baseLength,Math.ceil(gs.at(-1)[0].d)+4);
 let partial=null;
 const cache=new Set();

 const candidates=[],preciseSuffixes=[];


 function admit(path,plan,name,meta={}){
   if(!path||!plan)return;
   path=cleanPath(path);
   if(routeLength(plan.segs)<baseLength-EPS&&complete(plan.report,plan.goal)){
     path=quietTail(path,plan.tiles,cfg,baseLength,Math.max(1,customLimits?.minRun??1));if(!path)return;
   }
   if(!legal(path,plan.tiles))return;
   const key=JSON.stringify([path,plan.tiles.map(t=>[t.x,t.y,t.pitch])]);
   const r=plan.report;
   if(!complete(r,plan.goal)){
     const defects=r.missing.length+r.extra.length+r.split.length;
     if(!partial||defects<partial.defects)partial={path,plan,name,defects};
     return;
   }
   if(cache.has(key))return;
   const checked=checkedPlan(base.goal,path,plan.tiles,cfg);
   if(!checked)return;
   // On a painted site the translation must also preserve the tile grid.
   // A runner reaching one cell past each end needs a full step per end.
   if(options.paintedBounds){
     const bounds=siteBounds(path,checked.tiles),{width,height}=options.paintedBounds;
     if(ceilTile(bounds.X)-floorTile(bounds.x)>width||ceilTile(bounds.Y)-floorTile(bounds.y)>height)return;
   }
   const st=usage(checked),audit=handAudit(score,cfg,checked);
   if(audit.blockedTurns)return;
   // In open terrain also leave room for approaching chords and rapid bridges.
   if(runMode&&!land&&checked.segs.length>1){
     if(audit.cornerDuals>0)return;
     if((strategy==='balanced'||strategy==='wide')&&audit.minRun!==null&&audit.minRun<8-EPS)return;
   }
   if(!fitsStops(checked))return;
   const candidate={name,path,plan:checked,stats:st,minSeg:audit.minRun??routeLength(checked.segs),
      meanMs:audit.meanMs,maxMs:audit.maxMs,phrases:audit.phrases,matrix:!!meta.matrix,
      shared:!!(meta.shared||audit.phrases.length||st.reused>0),handStats:audit};
   cache.add(key);candidates.push(candidate);
 }

 // 1. Always include straight baseline as last-resort safety net
 admit(basePath,base,'直线基准');
 if(runMode)for(const c of runFolds(base,baseLength,cfg,minRun,options.pauses))admit(c.path,c.plan,c.name);
 if(runMode&&strategy!=='wide'){
   for(const c of reusableRuns(base,cfg,minRun,options.pauses))admit(c.path,c.plan,c.name,{shared:true});
 }

 // Same precision pass for library songs, typed scores, MIDI and generated
 // duets. Only propose extra bends when the baseline sacrifices onset timing.
 if(!nearestEntries(base,cfg)){
   for(const path of precisionTurns(base,totalLen,cfg,{minRun,maxTurns:customLimits?.maxTurns})){
     const p=fitIntegerRoute(base.goal,segments(path),cfg,{allowTile:land?.tile,tolerance:Math.min(.5,customLimits?customLimits.maxMs*cfg.speed/1000:WINDOW),budget:320});
     if(p){admit(path,p,'按起音间距转弯');if(preciseSuffixes.length<2)preciseSuffixes.push(path)}
   }
 }
 // 2. Built-in local fold & compact loop search
 const localCompact=compactPlan(score,cfg,base,false);
 if(localCompact?.plan)admit(localCompact.path,localCompact.plan,localCompact.name);

 // 3. Expose verified circuit alternatives to this strategy under its own limits.
 let foundLongCircuit=false;
 if(cfg.retrigger&&gs.length>=12){
   const prio=strategy==='reuse'?'tiles':strategy==='wide'?'turns':'balanced';
   const handLimits=customLimits||{minRun:Math.max(4,minRun),
      maxTurns:strategy==='wide'?160:90,maxTiles:Math.max(500,base.goal.length),
      maxArea:Math.min(10000000,Math.max(90000,Math.ceil(baseline.siteArea*2))),
      maxMs:options.preference==='route'?80:52,minBars:0,priority:prio};
   const handRes=planHand(score,cfg,handLimits,base,{local:localCompact,
     onCandidate:c=>admit(c.path,c.plan,c.name)});

   if(handRes?.feasible&&handRes.plan){
     admit(handRes.path,handRes.plan,handRes.name);
     foundLongCircuit=handRes.plan.tiles.length<baseline.tiles*0.9;
   }
 }

 // 4. Quiet-corner 2D serpentine folding (works on ANY song, with or without repeated bars)
 {
   // Each fold has two entry alignments. Don't exhaust the short-score
   // search budget on the first few widths and discard the quiet corners.
   const maxSerp=gs.length<=48?24:strategy==='wide'?12:gs.length>140?4:6;
   for(const cand of serpentinePaths(gs,totalLen,Math.max(4,minRun),strategy,customLimits,runMode)){
     const p=gs.length>140?arrangeOnRoute(base,cand.path,cfg,WINDOW):arrange(score,cand.path,cfg,{probe:true});
     if(p)admit(cand.path,p,cand.name);
     if((!p||!complete(p.report,base.goal)||!nearestEntries(p,cfg))&&(!land||land.legalPath(cand.path))){
       const precise=fitIntegerRoute(base.goal,segments(cand.path),cfg,{tolerance:1,allowTile:land?.tile,budget:90});
       if(precise)admit(cand.path,precise,cand.name);
     }
     if(candidates.filter(c=>c.name==='自动盘绕回路').length>=maxSerp)break;
   }
 }

 if(runMode&&cfg.retrigger&&gs.length>=8&&(gs.length<=80||strategy==='reuse'||strategy==='shared')){
   let attempts=0;
   for(const loop of openingLoops(gs,baseLength,minRun)){
     for(const path of entryVariants(loop)){
       const segs=segments(path);
       if(options.pauses?.some(d=>segs.slice(1).some(s=>Math.abs(s.at-d)>EPS&&Math.abs(s.at-d)<cfg.speed*.25-SIZE/2)))continue;
       const allowTile=t=>(!land||land.tile(t))&&!turnClearance({segs,tiles:[t]},cfg).blockedTurns;
       const p=arrangeOnRoute(base,path,cfg,1,allowTile)||
         (gs.length<=80?fitIntegerRoute(base.goal,segs,cfg,{allowTile,tolerance:1.5,budget:180}):
           attempts++<10?arrange(score,path,cfg,{probe:true}):null);
       if(p)admit(path,p,'首句回环复用',{shared:true});
     }
   }
 }
 // 4b. Planar stacked multi-motif 2D square-folded reuse circuits
 if(cfg.retrigger&&gs.length>=16&&(strategy==='reuse'||strategy==='shared')){
   const foldMin=Math.max(8,minRun);
   const foldedList=runMode?[1,0].flatMap(phase=>foldedReusePaths(gs,totalLen,foldMin,true,phase)
     .map(c=>({...c,path:phase?entryVariants(c.path).next().value:c.path}))):foldedReusePaths(gs,totalLen,foldMin,false);
   for(const cand of foldedList)for(const path of runMode?[cand.path]:entryVariants(cand.path)){
     const p=arrangeOnRoute(base,path,cfg,1,land?.tile)||arrangeOnRoute(base,path,cfg,WINDOW,land?.tile);
     if(p)admit(path,p,cand.name,{shared:true});
   }
 }

 if(strategy==='wide'||customLimits?.maxWidth||customLimits?.maxHeight){
   for(const path of evenSweeps(base.goal,totalLen,Math.max(4,minRun),customLimits?.maxWidth,customLimits?.maxHeight,runMode)){
     const p=arrangeOnRoute(base,path,cfg,WINDOW);if(p)admit(path,p,'长直道等距盘绕');
   }
 }

 // 5. Extended motif & periodic reuse search for short/medium scores
 if(cfg.retrigger&&gs.length>2&&gs.length<=140){
   const end=Math.min(baseLength,Math.ceil(gs.at(-1)[0].d)+3);
   for(const cand of extendedReusePaths(gs,cfg,end,Math.max(4,minRun)))for(const path of entryVariants(cand.path)){
     const p=arrangeOnRoute(base,path,cfg,WINDOW)||(gs.length<=64?arrange(score,path,cfg,{repair:false}):null);
     if(p)admit(path,p,cand.name);
   }
 }

 // 5b. 日字 / 8字 interlocking loops: two rectangles meeting at one hub corner, switch straight through.
 if(strategy!=='wide'){
   let tried=0;
   for(const cand of hubLoopPaths(score,base.goal,cfg,totalLen)){
     if(++tried>12)break;
     for(const path of entryVariants(cand.path)){
       const p=arrangeOnRoute(base,path,cfg,1,land?.tile)||arrangeOnRoute(base,path,cfg,WINDOW,land?.tile);
       if(p)admit(path,p,cand.name,{shared:true});
     }
   }
 }

 if(gs.length<=180){
   for(const loop of chainedLoopPaths(base.goal,cfg,totalLen))for(const path of entryVariants(loop)){
     const p=arrangeOnRoute(base,path,cfg,WINDOW,land?.tile);if(p)admit(path,p,'多环循环绕圈',{shared:true});
   }
   for(const loop of loopExitPaths(base.goal,cfg,totalLen))for(const path of entryVariants(loop)){
     const p=arrangeOnRoute(base,path,cfg,WINDOW,land?.tile);if(p)admit(path,p,'循环绕圈复用',{shared:true});
   }
 }

 // 6. Cross-bar dense shared tile field: only for '共用砖阵'. '省砖复用' stays on closed loops
 // (日字/8字, rings, folded loops) so the run never zigzags through a cramped matrix.
 if(strategy==='shared'){
   for(const sh of sharedFieldCandidates(score,base,cfg,baseLength,{deep:strategy==='shared'})){
     admit(sh.path,sh.plan,sh.name,{shared:true,matrix:true});
   }
 }

 if(preciseSuffixes.length){
   const paths=new Map();
   for(const c of [...candidates.filter(c=>c.stats.turns>0).sort((a,b)=>a.stats.siteArea-b.stats.siteArea),...serpentinePaths(gs,totalLen,Math.max(4,minRun),strategy,customLimits,runMode)])
     if(!paths.has(JSON.stringify(c.path)))paths.set(JSON.stringify(c.path),c.path);
   for(const pre of [...paths.values()].slice(0,6))for(const suffix of preciseSuffixes)for(const p of splicePrecisionSuffix(pre,suffix,minRun)){
     if(land&&!land.legalPath(p))continue;
     const fit=fitIntegerRoute(base.goal,segments(p),cfg,{tolerance:1,allowTile:land?.tile,budget:100});if(fit)admit(p,fit,'错位布砖与分段折回');
   }
 }
 // Filter by explicit user limits if custom limit drawer was applied
 const pool=customLimits?candidates.filter(c=>!violations(c.handStats,customLimits).length):candidates.slice();
 // Rank according to selected strategy
 const baseSpan=Math.max(16,maxLinearSpan(baseline));
 const scoreCandidate=c=>{
   const s=c.stats;
   const spanRatio=maxLinearSpan(s)/baseSpan;
   const tileRatio=s.tiles/Math.max(1,baseline.tiles);
   const minDim=Math.max(16,Math.min(s.siteWidth,s.siteHeight));
   const aspect=Math.max(1,maxLinearSpan(s)/minDim);
   const aspectPenalty=Math.max(0,Math.log2(aspect)-0.7)*0.18;
   const shortPenalty=c.minSeg<minRun?(minRun-c.minSeg)*0.35:0;
   const straightPenalty=(totalLen>24&&s.turns===0)?(runMode?1.45:0.65):0;

   const touchPen=runMode?((c.handStats?.cornerRapid||0)*0.18+(c.handStats?.cornerTouches||0)*0.085+(c.handStats?.cornerSingles||0)*0.025):0;
   if(strategy==='shared'){
     const dualPen=runMode?Math.min(0.45,c.handStats.alignedTurns*.075+c.handStats.cornerRapid*.006):0;
     return tileRatio*6.0 + spanRatio*0.55 + aspectPenalty*0.5 + straightPenalty*0.4 + s.turns*0.0004 + c.meanMs*0.0015 + dualPen;
   }
   if(strategy==='reuse'){
     const reuseTouch=Math.min(0.12,touchPen*0.025)+Math.min(.30,c.handStats.alignedTurns*.075);
     const squareBias=runMode?Math.log2(Math.max(1,aspect/1.2))*.25:Math.max(0,aspect-1.2)*.9;
     // Easy to run: long straights between turns are worth a few extra tiles.
     const zigzag=Math.max(0,12-avgSeg(c))*0.06+s.turns/Math.max(1,baseline.tiles)*0.8;
     return tileRatio*(runMode?7:5.6) + spanRatio*0.65 + aspectPenalty*0.55 + squareBias + Math.min(runMode?5:Infinity,s.siteArea/Math.max(1,baseline.siteArea))*0.16 + shortPenalty + straightPenalty*0.5 + s.turns*0.002 + reuseTouch + zigzag;
   }
   if(strategy==='wide'){
     const minWide=walkMode?8:12;
     const tooTight=c.minSeg<minWide?(minWide-c.minSeg)*0.9:0;
     return tooTight + tileRatio*1.1 + spanRatio*0.85 + s.turns*0.024 + straightPenalty + touchPen;
   }
   // 'balanced': preserve tile-reusing loops, fold non-repeating songs into 2D parks, and prefer silent empty-grass turns
   const balAspect=options.preference==='route'?0:aspectPenalty*.45;
   const turnW=runMode?.30:.22;
   const areaRatio=Math.min(runMode?2.1:10,s.siteArea/Math.max(1,baseline.siteArea));
   const balTouch=runMode?((c.handStats?.cornerRapid||0)*0.16+(c.handStats?.cornerTouches||0)*0.016+(c.handStats?.cornerSingles||0)*0.005):0;
   return .42*tileRatio+.36*areaRatio+.1*spanRatio+balAspect+turnW*s.turns/90+shortPenalty+straightPenalty+c.meanMs*.0005+balTouch;
 };

 // Average straight length per segment (cells), and an operability tier for 省砖复用:
 // Running: no straight under 1.5 bricks and 1.75 bricks per straight on average (a small
 // square loop is fine; the cramped matrix zigzags every 1-2 cells). Walking is slow and easy,
 // so a half-brick sidestep is fine; only dense zigzags are ranked down.
 function avgSeg(c){return routeLength(c.plan.segs)/Math.max(1,c.plan.segs.length)}
 const operable=c=>c.stats.turns===0||(runMode?(c.minSeg>=6-EPS&&avgSeg(c)>=7-EPS):(c.minSeg>=2-EPS&&avgSeg(c)>=6-EPS));
 const operableRank=(a,b)=>strategy==='reuse'&&!customLimits?Number(!operable(a))-Number(!operable(b)):0;
 const explicitKey={turns:'turns',tiles:'tiles',space:'siteArea'}[customLimits?.priority];
 const runSafetyRank=(a,b)=>{
   if(!runMode)return 0;
   const aligned=a.handStats.alignedTurns-b.handStats.alignedTurns;
   if(aligned&&a.stats.turns&&b.stats.turns&&strategy!=='reuse'&&strategy!=='shared')return aligned;
   if(strategy==='shared')return 0;
   const dualDiff=(a.handStats?.cornerDuals||0)-(b.handStats?.cornerDuals||0);
   if(dualDiff)return dualDiff;
   if(strategy==='reuse')return 0;
   if(a.stats.turns>0&&b.stats.turns>0){
     return (a.handStats?.cornerRapid||0)-(b.handStats?.cornerRapid||0);
   }
   return 0;
 };
 const strategyRank=(a,b)=>runSafetyRank(a,b)||operableRank(a,b)||(explicitKey?a.stats[explicitKey]-b.stats[explicitKey]:0)||scoreCandidate(a)-scoreCandidate(b);
 // Tolerance tier in ms. One cell is 52 ms running but 175 ms walking, so walking
 // caps the tier at 60 ms: an exact layout beats a smaller-but-off-beat one.
 const cellMs=1000/cfg.speed;
 const reuseBoundMs=Math.min((gs.length>80?WINDOW:1)*cellMs,walkMode?60:Infinity)+1e-3;
 // Short repeated passages can straddle the two-cell grid. Allow up to
 // 10 ms extra peak error (60 ms ceiling) for a substantial saving.
 const inTier=c=>c.maxMs<=reuseBoundMs||
   (strategy==='reuse'&&runMode&&gs.length<=80&&c.stats.revisits>=baseline.tiles*.1&&
    c.maxMs<=Math.min(60,cellMs+10)&&c.meanMs<=cellMs*.55);
 const rank=(a,b)=>{
   if(options.preference==='route')return strategyRank(a,b)||compareTiming(a.handStats,b.handStats);
   if(strategy==='wide'||((strategy==='reuse'||strategy==='shared')&&(a.stats.reused>0||b.stats.reused>0))){
     const tierA=inTier(a)?0:1,tierB=inTier(b)?0:1;
     if(tierA!==tierB)return tierA-tierB;
     if(tierA===0)return strategyRank(a,b)||compareTiming(a.handStats,b.handStats);
   }
   // In running mode, prefer compact 2D routes with silent empty-grass corners over
   // sub-half-brick meanMs jitter or 1D straight baselines, while honoring exact 0 ms layouts.
   if(runMode&&(strategy==='balanced'||strategy==='reuse'||strategy==='shared')){
     const exactA=a.maxMs<=1e-5?0:1,exactB=b.maxMs<=1e-5?0:1;
     if(exactA!==exactB)return exactA-exactB;
     const tierA=a.maxMs<=reuseBoundMs?0:1,tierB=b.maxMs<=reuseBoundMs?0:1;
     if(tierA!==tierB)return tierA-tierB;
     if(tierA===0&&exactA===1){
       return strategyRank(a,b)||compareTiming(a.handStats,b.handStats);
     }
   }
   return compareTiming(a.handStats,b.handStats)||strategyRank(a,b);
 };
 // A recipe can contribute a useful walk even when its proposed brick array
 // is imprecise. Refit representative alternative walks before choosing one.
 const tested=new Set();let remaining=5;
 for(const c of [...candidates].sort((a,b)=>customLimits?violations(a.handStats,customLimits).length-violations(b.handStats,customLimits).length||rank(a,b):rank(a,b))){
   const key=JSON.stringify(c.path);
   if(!remaining||c.plan.segs.length===1||tested.has(key)||nearestEntries(c.plan,cfg))continue;
   tested.add(key);remaining--;
   const p=fitIntegerRoute(base.goal,c.plan.segs,cfg,{allowTile:land?.tile,tolerance:Math.min(1,customLimits?customLimits.maxMs*cfg.speed/1000:WINDOW),budget:200});
   if(!p)continue;
   const a=handAudit(score,cfg,p);if(a.blockedTurns||!fitsStops(p))continue;
   if(customLimits&&violations(a,customLimits).length)continue;
   if(runMode&&!land&&p.segs.length>1&&a.cornerDuals>0)continue;
   pool.push({...c,plan:p,stats:usage(p),handStats:a,meanMs:a.meanMs,maxMs:a.maxMs,shared:a.reused>0,phrases:a.phrases});
 }
 // Keep the existing editable preview on failure; never report it as a feasible answer.
 if(!pool.length){
   if(land&&!candidates.length&&!partial)return outside();
   const c=candidates.slice().sort((a,b)=>customLimits?violations(a.handStats,customLimits).length-violations(b.handStats,customLimits).length:0)[0]||partial||{name:'直线基准',path:basePath,plan:base};
   const issues=customLimits&&c.handStats?violations(c.handStats,customLimits):[];
   return {...c,region,name:c.name+'（参考预览，'+(issues.length?issues.join('，'):'未找到完整匹配')+'）',
     status:'unknown',feasible:false,strategy,baseline,stats:usage(c.plan),limits:customLimits,issues,phrases:c.phrases||[]};
 }
 pool.sort(rank);
 let best=pool[0];
 const walk=improveWalk(best,cfg,{minRun:customLimits?.minRun||0});
 const improved=refineCorridors(walk,cfg,{objective:strategy,passes:4,accept:p=>{
   const a=handAudit(score,cfg,p);
   const cornerOk=!runMode||(!a.blockedTurns&&a.alignedTurns<=best.handStats.alignedTurns&&a.cornerDuals<=(best.handStats?.cornerDuals||0)&&a.cornerRapid<=(best.handStats?.cornerRapid||0)&&a.cornerTouches<=(best.handStats?.cornerTouches||0));
   return cornerOk&&(!customLimits||!violations(a,customLimits).length)&&a.repeatBars>=best.handStats.repeatBars;
 }});
 if(improved!==best&&legal(improved.path,improved.plan.tiles)&&fitsStops(improved.plan)){
   const audit=handAudit(score,cfg,improved.plan);
   const candidate={...improved,stats:usage(improved.plan),meanMs:audit.meanMs,maxMs:audit.maxMs,handStats:audit,phrases:audit.phrases};
   if(!audit.blockedTurns&&(!customLimits||!violations(audit,customLimits).length)&&rank(candidate,best)<=EPS)best=candidate;
 }
 const refined=refinePlacement(best.plan,cfg,land?.tile,explicitKey==='tiles'||['reuse','shared'].includes(strategy));
 if(refined&&fitsStops(refined)){
   const a=handAudit(score,cfg,refined);
   const cornerOk=!runMode||(!a.blockedTurns&&a.alignedTurns<=best.handStats.alignedTurns&&a.cornerDuals<=(best.handStats?.cornerDuals||0)&&a.cornerRapid<=(best.handStats?.cornerRapid||0)&&a.cornerTouches<=(best.handStats?.cornerTouches||0));
   if(cornerOk&&a.repeatBars>=best.handStats.repeatBars&&(!customLimits||!violations(a,customLimits).length)){
     const st=usage(refined),candidate={...best,plan:refined,stats:st,handStats:a,meanMs:a.meanMs,maxMs:a.maxMs,phrases:a.phrases,shared:best.shared||st.reused>0};
     if(rank(candidate,best)<=EPS)best=candidate;
   }
 }
 return {
   name:best.name,region,status:'feasible',preference:options.preference??'timing',
   strategy,
   feasible:true,
   shared:best.shared,
   hand:true,
   path:best.path,
   plan:best.plan,
   baseline,
   stats:best.stats,
   handStats:best.handStats,
   phrases:best.phrases,
   limits:customLimits
 };
}

export {searchBoard};
