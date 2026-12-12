// JSON-lines geometry oracle for the optional solver. The browser and offline
// engines share the same continuous entry tests, chord matcher and WASD replay.
import {createInterface} from 'node:readline';
import {defaults,parseScore,targets,groupOnsets,segments,routeLength,simulate,overlaps,EPS,WINDOW} from '../src/model-core.js';
import {compileLand,rasterizeRegion} from '../src/land.js';
import {buildDualTrack} from '../src/chord-track.js';
import {checkedPlan,cleanPath} from '../src/route-improve.js';
import {loopExitPaths} from '../src/loop-exit.js';
import {constructionData} from '../src/plan-export.js';
import {designerRoute} from '../src/designer-route.js';
import {handConstraints,handAudit,violations} from '../src/hand-plan.js';
let job,region,land,score,cfg,goal,groups,tolerance,limits;
const pk=p=>p.x+','+p.y;
function checkPath(p){
 if(!Array.isArray(p)||!p.length||!land.legalPath(p))throw Error('2×2 人物扫过禁区，或路线含非四向移动');
 const path=cleanPath(p),s=segments(path);
 if(pk(path[0])!==pk(job.start)||pk(path.at(-1))!==pk(job.end)||routeLength(s)!==job.distance||job.heading&&s[0]?.dir.at(-1)!==job.heading)throw Error('起终点、方向或总步数不符合输入');
 return {path,s};
}
function init(input){
 job=input;region=job.region?.rows?job.region:rasterizeRegion(job.region);land=compileLand(region);region={...region,origin:land.origin};
 if(job.designerLayout){if(job.path)throw Error('请选择一种路线来源');job.path=designerRoute(job.designerLayout,job.start,job.scale??1)}
 if(job.path?.length){job.start??=job.path[0];job.end??=job.path.at(-1);job.distance??=routeLength(segments(job.path))}
 limits=job.limits?handConstraints({minRun:1,maxTurns:20000,maxTiles:20000,maxArea:10000000,maxMs:2000,minBars:0,...job.limits}):null;
 cfg={...defaults,...job.settings};score=buildDualTrack(parseScore(job.text||''),job.accompaniment||'',{voicing:job.voicing||'arpeggio',thirds:!!job.thirds});if(score.errors.length)throw Error(score.errors.join('，'));
 tolerance=job.tolerance??1;if(!Number.isFinite(tolerance)||tolerance<0||tolerance>WINDOW||!Number.isFinite(cfg.speed)||cfg.speed<=0||!Number.isFinite(cfg.bpm)||cfg.bpm<=0)throw Error('无效速度、曲速或距离容差');
 if(!Number.isSafeInteger(job.distance)||job.distance<1||job.distance>18000||job.heading&&!['W','A','S','D'].includes(job.heading))throw Error('无效步数或方向');
 if(!land.walk[land.index(job.start.x,job.start.y)]||!land.walk[land.index(job.end.x,job.end.y)])throw Error('起点或终点放不下 2×2 人物');
 const locked=job.lockedTiles||[];if(new Set(locked.map(t=>t.id)).size!==locked.length||locked.some((t,i)=>!Number.isSafeInteger(t.id)||t.id<1||!Number.isInteger(t.pitch)||t.pitch<0||t.pitch>7||!land.tile(t)||locked.slice(i+1).some(q=>overlaps(t,q))))throw Error('锁定砖非法');
 goal=targets(score,cfg);groups=groupOnsets(goal);const hints=[];
 for(const p of loopExitPaths(goal,cfg,job.distance)){
   const path=p.map(q=>({x:q.x-p[0].x+job.start.x,y:q.y-p[0].y+job.start.y}));
   try{checkPath(path);hints.push(path)}catch{}
 }
 if(job.path)checkPath(job.path);
 return {region,centerRows:land.centerRows(),spec:{start:job.start,end:job.end,distance:job.distance,path:job.path},groups:groups.map(g=>g.map(n=>n.id)),goal:goal.map(n=>({id:n.id,pitch:n.pitch,d:n.d})),hints};
}
function prepare(pts){
 const {s}=checkPath(pts),rows=[],locks=job.lockedTiles||[],forced=new Map(locks.map(t=>[pk(t),t])),byPitch=Array.from({length:8},()=>[]);let truncated=false;
 for(const n of goal)byPitch[n.pitch].push(n);
 for(let y=land.origin.y;y<land.origin.y+land.h-3;y++)for(let x=land.origin.x;x<land.origin.x+land.w-3;x++){
   const t={x,y,id:1,pitch:0},lock=forced.get(pk(t));if(!land.tile(t)||!lock&&locks.some(q=>overlaps(q,t)))continue;
   const ds=simulate([t],s,cfg).map(e=>e.d);
   if(!ds.length){if(lock)rows.push({x,y,p:lock.pitch,hits:[]});continue}
   for(const [p,pool] of byPitch.entries()){
     if(lock&&p!==lock.pitch||ds.length>pool.length)continue;
     const choices=ds.map(d=>pool.filter(n=>Math.abs(d-n.d)<=tolerance+EPS));if(choices.some(a=>!a.length))continue;
     const hits=[];let paths=0;
     function dfs(k,last){if(paths>=128||rows.length>=50000){truncated=true;return}
       if(k===ds.length){rows.push({x,y,p,hits:hits.slice()});paths++;return}
       for(const n of choices[k])if(n.id>last){hits.push([n.id,Math.round(ds[k]*1e6)]);dfs(k+1,n.id);hits.pop()}
     }
     dfs(0,0);
   }
 }
 return {rows,truncated};
}
function verify(pts,tiles){
 const {path}=checkPath(pts);
 if(tiles.some(t=>!land.tile(t))||(job.lockedTiles||[]).some(t=>!tiles.some(q=>q.id===t.id&&q.x===t.x&&q.y===t.y&&q.pitch===t.pitch)))return null;
 const plan=checkedPlan(goal,path,tiles,cfg);
 if(!plan||goal.some(n=>Math.abs(plan.report.matched.get(n.id).d-n.d)>tolerance+EPS))return null;
 const a=handAudit(score,cfg,plan);if(a.blockedTurns||limits&&violations(a,limits).length)return null;
 const out=constructionData(job.title||'圈地方案',score,cfg,{plan,path,region,feasible:true,hand:true,limits,handStats:a});if(!out.check.controlsReplayed)return null;return out;
}
for await(const line of createInterface({input:process.stdin})){
 try{const q=JSON.parse(line);let data;
   if(q.op==='init')data=init(q.job);else if(q.op==='prepare')data=prepare(q.path);else if(q.op==='verify')data=verify(q.path,q.tiles);else throw Error('未知请求');
   process.stdout.write(JSON.stringify({data})+'\n');
 }catch(e){process.stdout.write(JSON.stringify({error:e.message})+'\n')}
}
