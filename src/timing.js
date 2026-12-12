import {BODY_HALF,sweptBody} from './runner.js';
// Compare actual pressure-plate entries against the unrounded cumulative
// beat times. All scores use the same ranking, regardless of their origin.
import {EPS,SIZE,TILE_STEP,snapTile,locate,groupOnsets} from './model-core.js';

export function timingAudit(plan,cfg){
 const gaps=new Set(),groups=groupOnsets(plan.goal),scale=1000/cfg.speed;
 const parts={};
 let peak=0,total=0,count=0,gapPeak=0,prev=null,prevGoal=null,chords=0,maxSpread=0;
 for(const g of groups){
   const ds=[];
   for(const n of g){
     const hit=plan.report.matched.get(n.id);if(!hit)continue;
     const delta=Math.abs(hit.d-n.d);total+=delta;peak=Math.max(peak,delta);count++;ds.push(hit.d);
     const labels=n.parts?.map(p=>p.role==='backing'?'副轨':'主轨')??n.written?.map(w=>w.hand?'副轨':'主轨')??(n.part||'主旋律').split('＋').map(x=>/伴奏|和弦|试配|副轨|下谱表/.test(x)?'副轨':'主轨');
     for(const label of new Set(labels)){
       const p=parts[label]??={count:0,maxMs:0,meanMs:0};p.count++;p.meanMs+=delta*scale;p.maxMs=Math.max(p.maxMs,delta*scale);
     }
   }
   if(ds.length!==g.length){prev=null;continue}
   if(ds.length>1){chords++;maxSpread=Math.max(maxSpread,Math.max(...ds)-Math.min(...ds))}
   const d=Math.min(...ds);
   if(prev!==null){const gap=d-prev;gapPeak=Math.max(gapPeak,Math.abs(gap-(g[0].d-prevGoal)));gaps.add(+gap.toFixed(6))}
   prev=d;prevGoal=g[0].d;
 }
 for(const p of Object.values(parts))p.meanMs/=p.count;
 return {parts,maxPartMeanMs:Math.max(0,...Object.values(parts).map(p=>p.meanMs)),gridCells:TILE_STEP,smallCellMs:scale,matched:count,expected:plan.goal.length,maxMs:peak*scale,meanMs:count?total*scale/count:0,
   maxGapErrorMs:gapPeak*scale,sameBeatGroups:chords,maxChordSpreadMs:maxSpread*scale,gaps:[...gaps].sort((a,b)=>a-b)};
}
// Units are milliseconds. Ignore roundoff only; do not let route aesthetics
// select a worse physical clock. Hard site/hand limits are filtered upstream.
export function compareTiming(a,b){
 for(const key of ['maxMs','maxPartMeanMs','meanMs','maxGapErrorMs']){
   const d=(a[key]??0)-(b[key]??0);if(Math.abs(d)>1e-5)return d;
 }
 return 0;
}
export function nearestEntries(plan,cfg){
 const pad=BODY_HALF;
 if(!Number.isInteger(pad)||!plan.segs.length||!plan.segs.every(s=>Number.isInteger(s.a.x)&&Number.isInteger(s.a.y)&&Number.isInteger(s.b.x)&&Number.isInteger(s.b.y)))return false;
 return plan.goal.every(n=>{
   const e=plan.report.matched.get(n.id);if(!e)return false;
   const s=locate(plan.segs,n.d)?.s;if(!s)return false;
   const along=s.dx?s.a.x:s.a.y,dir=s.dx||s.dy,face=dir>0?pad:-SIZE-pad;
   const nearI=snapTile(along+dir*Math.max(0,n.d-s.at)+face);
   const nearD=s.at+Math.max(0,(nearI-along-face)*dir);
   return Math.abs(n.d-e.d)<=Math.abs(n.d-nearD)+EPS;
 });
}
export const CORNER_CHORD_BUFFER=3.5, CORNER_SILENT_BUFFER=6, RAPID_PAIR_GAP=6.8, SHORT_BRIDGE_LEN=12;

// Physical corner & transition (衔接处) ergonomics audit for running gait (speed > 8.5 small cells/s).
// Walking gait (speed <= 8.5) has NO corner restrictions (`running: false`, all hazard counts treated as unconstrained).
// For running gait, evaluates:
// - cornerDuals: simultaneous dual-note seam triggers near any turn OR anywhere on a short (<=3-brick) U-turn bridge (衔接处).
// - cornerRapid: turns cutting inside high-frequency rapid runs (onset gap < 6.8 cells / <350ms) or >=2 triggers near a turn / short U-turn bridge.
// - cornerTouches: any brick triggered within +-1.5 bricks (6 cells) of a 90-degree turn or on a short U-turn bridge (0 = "拐弯什么都不踩").
// - silentTurns: number of turns with zero triggers in their +-6-cell zone.
export const TURN_MARGIN=BODY_HALF;
export function alignedTurn(p,a,b,t){
 const x=t.x+SIZE/2-p.x,y=t.y+SIZE/2-p.y;
 return Math.abs(a.dx*y-a.dy*x)<=EPS&&Math.abs(b.dx*y-b.dy*x)<=EPS;
}
// Look at occupied floor, not just onsets. A plate can still be held across
// the turn, or be pressed from the start with no new onset at all.
export function turnClearance(plan,cfg){
 const counts={emptyTurns:0,alignedTurns:0,blockedTurns:0};
 if(cfg.speed<=8.5)return counts;
 const segs=plan?.segs||[],tiles=plan?.tiles||[];
 const overlaps=(r,t)=>r.x<t.x+SIZE-EPS&&r.X>t.x+EPS&&r.y<t.y+SIZE-EPS&&r.Y>t.y+EPS;
 for(let i=1;i<segs.length;i++){
   const a=segs[i-1],b=segs[i],p=b.a;
   const sweep=(s,sign)=>sweptBody(p,{x:p.x+sign*s.dx*Math.min(TURN_MARGIN,s.len),y:p.y+sign*s.dy*Math.min(TURN_MARGIN,s.len)});
   const before=sweep(a,-1),after=sweep(b,1);
   let kind='emptyTurns';
   for(const t of tiles){
     if(!overlaps(before,t)&&!overlaps(after,t))continue;
     // Centre on both lanes. On a reversal the two lanes coincide.
     if(kind!=='emptyTurns'||!alignedTurn(p,a,b,t)){
       kind='blockedTurns';break;
     }
     kind='alignedTurns';
   }
   counts[kind]++;
 }
 return counts;
}

export function runningCornerAudit(plan,cfg){
 const clearance=turnClearance(plan,cfg);
 const isRunning=cfg.speed>8.5;
 const segs=plan?.segs||[];
 if(!isRunning||segs.length<=1){
   return {...clearance,running:isRunning,cornerDuals:0,cornerBursts:0,cornerRapid:0,cornerSingles:0,cornerTouches:0,silentTurns:Math.max(0,segs.length-1),tightRunLegs:0};
 }
 const evGroups=[];
 for(const e of (plan.events||[])){
   if(!evGroups.length||Math.abs(evGroups.at(-1)[0].d-e.d)>1e-6)evGroups.push([]);
   evGroups.at(-1).push(e);
 }
 let cornerDuals=0,cornerBursts=0,cornerRapid=0,cornerSingles=0,cornerTouches=0,silentTurns=0;
 for(let k=1;k<segs.length;k++){
   const prev=segs[k-1],cur=segs[k],td=cur.at;
   const isNinety=(prev.dx*cur.dx+prev.dy*cur.dy)===0;
   const chordBuf=isNinety?CORNER_CHORD_BUFFER:3.5;
   let hasDual=false,nearBurstNotes=0,near4Notes=0,near6Notes=0,inRapidPair=false;
   for(let gi=0;gi<evGroups.length;gi++){
     const g=evGroups[gi],d=g[0].d,dist=Math.abs(d-td);
     if(g.length>=2&&dist<chordBuf-EPS)hasDual=true;
     if(isNinety&&dist<2.5-EPS)nearBurstNotes+=g.length;
     if(isNinety&&dist<4-EPS)near4Notes+=g.length;
     if(isNinety&&dist<CORNER_SILENT_BUFFER-EPS)near6Notes+=g.length;
     if(isNinety&&gi+1<evGroups.length){
       const dNext=evGroups[gi+1][0].d;
       if(dNext-d<RAPID_PAIR_GAP-EPS&&td>d-3.5+EPS&&td<dNext+3.5-EPS)inRapidPair=true;
     }
   }
   if(hasDual)cornerDuals++;
   if(isNinety&&(nearBurstNotes>=2||near4Notes>=2))cornerBursts++;
   if(isNinety&&(inRapidPair||near4Notes>=2))cornerRapid++;
   if(isNinety&&near4Notes===1)cornerSingles++;
   if(isNinety){
     if(near6Notes===0)silentTurns++;
     else cornerTouches+=near6Notes;
   }else if(!hasDual){
     silentTurns++;
   }
 }
 // Also audit short 180-degree U-turn connecting bridges (衔接处: anti-parallel row-to-row connectors with len <= 12 cells = 3 bricks)
 for(let k=1;k<segs.length-1;k++){
   const prev=segs[k-1],s=segs[k],next=segs[k+1];
   const isUTurn=(prev.dx*next.dx+prev.dy*next.dy)===-1;
   if(!isUTurn||s.len>SHORT_BRIDGE_LEN+EPS)continue;
   const a=s.at,b=s.at+s.len;
   const onBridge=evGroups.filter(g=>g[0].d>=a-2+EPS&&g[0].d<=b+2-EPS);
   if(onBridge.some(g=>g.length>=2))cornerDuals++;
   const bridgeNotes=onBridge.reduce((sum,g)=>sum+g.length,0);
   if(bridgeNotes>=2)cornerRapid++;
   const strictInside=evGroups.filter(g=>g[0].d>=a+CORNER_SILENT_BUFFER-EPS&&g[0].d<=b-CORNER_SILENT_BUFFER+EPS);
   cornerTouches+=strictInside.reduce((sum,g)=>sum+g.length,0);
 }
 const inner=segs.slice(1,-1);
 const tightRunLegs=inner.filter(s=>s.len<8-EPS).length;
 return {...clearance,running:true,cornerDuals,cornerBursts,cornerRapid,cornerSingles,cornerTouches,silentTurns,tightRunLegs};
}

export function tempoOrder(a,b,originalBpm){
 const defects=r=>r.missing+r.extra+(r.split||0);
 return Number(!!a.unavailable)-Number(!!b.unavailable)||defects(a)-defects(b)
   ||compareTiming(a.timing,b.timing)||a.m.rank-b.m.rank||Math.abs(a.b-originalBpm)-Math.abs(b.b-originalBpm);
}
