import {fitIntegerRoute} from './precision-layout.js';
import {timingAudit,compareTiming,nearestEntries} from './timing.js';
// Public model API shared by the editor, simulations and automatic route search.
export * from './model-core.js';
import {EPS,SIZE,WINDOW,segments,routeLength,targets,groupOnsets,candidates,simulate,compare,overlaps} from './model-core.js';
import {freeStraight} from './free-straight.js';
import {arrangeOnRoute} from './hand-route.js';
import {complete} from './route-improve.js';
import {compileLand,rasterizeRegion} from './land.js';
import {repairLayout} from './fixed-route.js';
function partialLayout(score,path,cfg){
  const segs=segments(path), len=routeLength(segs),goal=targets(score,cfg);
  const tiles=[],reasons=new Map();
  const peers=new Map();
  for(const g of groupOnsets(goal))if(g.length>1)g.forEach((t,i)=>peers.set(t.id,{g,side:(i-(g.length-1)/2)*SIZE}));
  let events=[],report=compare(goal,events,len);
  for(const t of goal){
    if(!segs.length || t.d>len+EPS){reasons.set(t.id,'路线太短，还需 '+Math.max(0,t.d-len).toFixed(1)+' 格');continue}
    if(report.matched.has(t.id))continue;
    let best=null;
    for(const c of candidates(t,segs,cfg,peers.get(t.id)?.side)){
      if(tiles.some(tile=>overlaps(tile,c)))continue;
      const tile={id:tiles.length+1,pitch:t.pitch,x:c.x,y:c.y};
      const own=simulate([tile],segs,cfg);
      if(!own.some(e=>Math.abs(e.d-t.d)<=WINDOW+EPS))continue;
      // Replay the candidate along the full route, including all later crossings.
      const trial=cfg.voices?simulate([...tiles,tile],segs,cfg):[...events,...own].sort((a,b)=>a.d-b.d||a.tile-b.tile);
      const r=compare(goal,trial,len), e=r.matched.get(t.id);
      if(!e || r.split.length || r.extra.length || [...report.matched.keys()].some(id=>!r.matched.has(id)))continue;
      const cost=Math.abs(e.d-t.d)*10+c.cost-(own.length-1)*0.08;
      if(!best || cost<best.cost)best={tile,cost};
      if(c.cost===0 && Math.abs(e.d-t.d)<EPS)break;
    }
    if(best){tiles.push(best.tile);events=simulate(tiles,segs,cfg);report=compare(goal,events,len)}
    else if(t.d>WINDOW&&peers.get(t.id)?.g.length>2)reasons.set(t.id,'同一时刻需要新踩 '+peers.get(t.id).g.length+' 块砖；沿四向路线前进时，2×2 身体前沿最多同时压进两块。');
    else reasons.set(t.id,peers.has(t.id)?(cfg.voices&&cfg.voices<peers.get(t.id).g.length?'超过当前同刻发声上限':'未找到能与同拍音同时进入、且不重叠或误踩的砖位'):'邻近整数位置会重叠、漏踩或在别处误响');
  }
  return {tiles,goal,segs,events,report,reasons};
}

export function arrange(score,path,cfg,options={}){
 const goal=targets(score,cfg),segs=segments(path);
 if(options.region||options.lockedTiles||options.allowTile){
   const land=options.region?compileLand(options.region.rows?options.region:rasterizeRegion(options.region)):null,locked=options.lockedTiles||[];
   const allowed=t=>(!land||land.tile(t))&&(!options.allowTile||options.allowTile(t));
   if(locked.some((t,i)=>!Number.isSafeInteger(t.id)||!Number.isInteger(t.pitch)||t.pitch<0||t.pitch>7||!Number.isInteger(t.x)||!Number.isInteger(t.y)||!allowed(t)||locked.slice(i+1).some(q=>overlaps(q,t)))||new Set(locked.map(t=>t.id)).size!==locked.length)throw Error('锁定砖非法、重叠、编号重复或位于禁摆区');
   const events=simulate(locked,segs,cfg),report=compare(goal,events,routeLength(segs));
   const base={goal,segs,tiles:locked.slice(),events,report,reasons:new Map()};
   if(land&&!land.legalPath(path))return {...base,status:'infeasible',feasible:false,reason:'人物 2×2 碰撞体越出可走区域或撞到障碍'};
   if(complete(report,goal))return {...base,feasible:true,status:'feasible'};
   if(!locked.length&&segs.length===1){const p=freeStraight(goal,segs,cfg,{allowTile:allowed});if(p)return {...p,feasible:true,status:'feasible'}}
   if(!locked.length&&segs.length>1){
     for(const tolerance of [.5,WINDOW]){const p=fitIntegerRoute(goal,segs,cfg,{allowTile:allowed,tolerance,budget:options.budget??240});if(p)return {...p,feasible:true,status:'feasible'}}
   }
   let repaired=null;
   for(const tolerance of [.5,WINDOW]){
     repaired=repairLayout(base,cfg,{...options,tolerance,allowTile:allowed,lockedTiles:locked});
     if(repaired)break;
   }
   return repaired?{...repaired,feasible:true,status:'feasible'}:{...base,feasible:false,status:'unknown',reason:'候选范围与搜索预算内未找到完整布砖'};
 }
 if(goal.length&&segs.length&&goal.at(-1).d<=routeLength(segs)+EPS){
   const direct=arrangeOnRoute({goal},path,cfg,WINDOW);
   if(direct&&complete(direct.report,goal)){
     if(segs.length>1&&!options.probe&&options.repair!==false&&!nearestEntries(direct,cfg)){
       const p=fitIntegerRoute(goal,segs,cfg,{tolerance:.5,budget:240});
       if(p&&compareTiming(timingAudit(p,cfg),timingAudit(direct,cfg))<0&&(!options.minimizeTiles||p.tiles.length<=direct.tiles.length))return p;
     }
     if(segs.length!==1&&options.minimizeTiles&&goal.length<=96)return repairLayout(direct,cfg,{...options,incumbent:direct})||direct;
     return direct;
   }
 }
 if(!options.probe&&options.repair!==false&&goal.length&&segs.length>1){
   for(const tolerance of [.5,WINDOW]){const p=fitIntegerRoute(goal,segs,cfg,{tolerance,budget:options.budget??220});if(p)return p}
 }
 const partial=partialLayout(score,path,cfg);
 if(options.repair!==false&&partial.report.missing.length&&goal.length<=96&&segs.length&&goal.at(-1).d<=routeLength(segs)+EPS){
   return repairLayout(partial,cfg,options)||partial;
 }
 return partial;
}
