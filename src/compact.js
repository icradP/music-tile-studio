import {turnClearance} from './timing.js';
import {BODY_HALF} from './runner.js';
import {siteBounds} from './runner.js';
// Search alternative player routes. Tile geometry, voices and score timing are
// rechecked on each entire route, including all passes through previously built tiles.
import {P,SIZE,START_X,EPS,groupOnsets,arrange,straightPath,segments,simulate,compare,overlaps,metrics} from './model.js';

import {sharedFieldCandidates} from './shared-field.js';

export function footprint(tiles){
 if(!tiles.length)return {width:0,height:0,area:0,occupied:0};
 const width=Math.max(...tiles.map(t=>t.x))-Math.min(...tiles.map(t=>t.x))+SIZE;
 const height=Math.max(...tiles.map(t=>t.y))-Math.min(...tiles.map(t=>t.y))+SIZE;
 return {width,height,area:width*height,occupied:tiles.length*SIZE**2};
}
export function usage(plan){
 const counts=new Map();
 for(const e of plan.report.matched.values())counts.set(e.tile,(counts.get(e.tile)||0)+1);
 const bounds=siteBounds(plan.segs.flatMap(s=>[s.a,s.b]),plan.tiles);
 const siteWidth=bounds.X-bounds.x,siteHeight=bounds.Y-bounds.y;
 return {tiles:plan.tiles.length,...footprint(plan.tiles),siteWidth,siteHeight,siteArea:siteWidth*siteHeight,turns:Math.max(0,plan.segs.length-1),
   reused:[...counts.values()].filter(n=>n>1).length,revisits:[...counts.values()].reduce((s,n)=>s+n-1,0)};
}
const signature=g=>g.map(t=>t.pitch).sort((a,b)=>a-b).join('.');
const peakError=p=>p.goal.reduce((v,t)=>Math.max(v,p.report.matched.has(t.id)?Math.abs(p.report.matched.get(t.id).d-t.d):0),0);
function assessed(tiles,path,base,cfg){
 const segs=segments(path),events=simulate(tiles,segs,cfg),len=segs.length?segs.at(-1).at+segs.at(-1).len:0;
 const report=compare(base.goal,events,len);
 return {tiles,segs,events,report,goal:base.goal,reasons:new Map(base.reasons)};
}
export function gradualFolds(base,gs,cfg,end,inset,maxPairs=Infinity){
 const byId=new Map(base.tiles.map(t=>[t.id,t])),tiles=[],path=[P(START_X,SIZE/2)];
 const groups=gs.map(g=>({g,key:signature(g),pieces:g.map(t=>byId.get(base.report.matched.get(t.id)?.tile)).filter(Boolean)}));
 const pad=BODY_HALF;let shift=0,prev=null;
 end+=START_X;
 for(const [i,current] of groups.entries()){
   const {g,key,pieces}=current;
   if((path.length-1)/2<maxPairs&&prev?.key===key&&prev.complete&&pieces.length===g.length&&prev.pieces.every(t=>t.x===prev.pieces[0].x)){
     const far=prev.pieces[0].x+SIZE+pad;
     const turn=Math.round((START_X+g[0].d+far-shift)/2),back=Math.ceil(far)-inset;
     const nextShift=shift+2*(turn-back),next=groups.slice(i+1).find(o=>o.pieces.length);
     // Do not cross the next new station on the way out, or overlap its tiles.
     if(turn>=far+1-EPS&&turn>path.at(-1).x&&back<far&&
       (!next||Math.min(...next.pieces.map(t=>t.x))-nextShift-pad>turn+EPS)&&
       back+nextShift<=end){
       path.push(P(turn,2),P(back,2));shift=nextShift;continue;
     }
   }
   const placed=pieces.map((t,j)=>({...t,x:t.x-shift,id:tiles.length+j+1}));
   if(placed.some(t=>tiles.some(old=>overlaps(t,old))))return null;
   tiles.push(...placed);prev={key,pieces:placed,complete:g.length===placed.length};
 }
 if(path.length===1 || end-shift<path.at(-1).x)return null;
 if(end-shift!==path.at(-1).x)path.push(P(end-shift,2));
 return {path,plan:assessed(tiles,path,base,cfg),name:'同音折返'};
}
// Trace a repeating orthogonal pattern, stopping a little past the final attack.
// The remaining notated time is played standing at the end so rests are preserved.
function walkPattern(end,first,legs){
 const path=[P(START_X,SIZE/2)];let left=end,i=0;
 while(left>0&&path.length<100){
   const [dx,dy,length]=i===0?first:legs[(i-1)%legs.length];
   const n=Math.min(length,left),a=path.at(-1);
   if(n<=0)return null;
   path.push(P(a.x+dx*n,a.y+dy*n));left-=n;i++;
 }
 return left===0?path:null;
}
function trialPaths(gs,cfg,end){
 const pairs=new Map(),folds=new Map(),pad=BODY_HALF;
 for(let i=0;i<gs.length;i++)for(let j=i+1;j<gs.length;j++){
   if(signature(gs[i])!==signature(gs[j]))continue;
   const a=gs[i][0].d,b=gs[j][0].d,period=2*Math.round((b-a)/2);
   if(period>0)pairs.set(period,(pairs.get(period)||0)+1);
   const r=Math.round((a+b+SIZE+2*pad)/2);folds.set(r,(folds.get(r)||0)+1);
 }
 const best=(m,n)=>[...m].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,n).map(x=>x[0]);
 const out=[],seen=new Set();
 const add=(path,name)=>{if(!path||path.length<3)return;const key=JSON.stringify(path);if(!seen.has(key)){seen.add(key);out.push({path,name})}};
 const left=Math.round(gs[0][0].d+SIZE/2+pad);
 for(const r of best(folds,7)){
   const span=r-left;if(r>=end||span<2)continue;
   add(walkPattern(end,[1,0,r],[[-1,0,end]]),'单次折返');
   add(walkPattern(end,[1,0,r],[[-1,0,span],[1,0,span]]),'往返复用');
 }
 for(const perimeter of best(pairs,3)){
   if(perimeter>=end||perimeter<16)continue;
   const semi=perimeter/2;
   for(const height of new Set([Math.floor(semi/2),Math.max(5,Math.round(semi/3))])){
     const width=semi-height;if(width<4||height<4)continue;
     for(const lead of new Set([Math.max(1,width-3),Math.ceil(width/2)])){
       add(walkPattern(end,[1,0,lead],[[0,1,height],[-1,0,width],[0,-1,height],[1,0,width]]),'矩形绕圈');
     }
   }
 }
 return out;
}
export function compactPlan(score,cfg,base=arrange(score,straightPath(score,cfg),cfg),allowShared=true){
 const path=straightPath(score,cfg),baseline=usage(base),gs=groupOnsets(base.goal);
 let best={path,plan:base,name:'保留直线'},bestStats=baseline;
 const baseMean=metrics(base,cfg).mean,basePeak=peakError(base);
 function consider(candidate){
   if(!candidate||turnClearance(candidate.plan,cfg).blockedTurns)return;
   const p=candidate.plan,s=usage(p),r=p.report;
   if(r.extra.length||r.split.length||[...base.report.matched.keys()].some(id=>!r.matched.has(id)))return;
   if(s.siteArea>baseline.siteArea||s.tiles>baseline.tiles||s.area>baseline.area||s.tiles===baseline.tiles&&s.area===baseline.area)return;
   if(peakError(p)>Math.max(1,basePeak)+EPS||metrics(p,cfg).mean>baseMean+350/cfg.speed+EPS)return;
   const old=best.plan.report;
   if(r.missing.length>old.missing.length)return;
   if(r.missing.length===old.missing.length&&(s.tiles>bestStats.tiles||
     s.tiles===bestStats.tiles&&(s.area>bestStats.area||s.area===bestStats.area&&s.turns>=bestStats.turns)))return;
   best=candidate;bestStats=s;
 }
 if(gs.length>1&&cfg.retrigger){
   const end=Math.min(path[1].x-path[0].x,Math.ceil(gs.at(-1)[0].d)+2);
   for(const inset of [2,1])consider(gradualFolds(base,gs,cfg,end,inset));
   if(gs.length<=48)for(const opt of trialPaths(gs,cfg,end))consider({...opt,plan:arrange(score,opt.path,cfg)});
 }
 const previous={name:best.name,stats:bestStats};
 if(allowShared)for(const candidate of sharedFieldCandidates(score,base,cfg))consider(candidate);
 return {...best,baseline,stats:bestStats,previous};
}
