import {BODY_HALF} from './runner.js';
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
export const CORNER_CHORD_BUFFER=3, CORNER_BURST_BUFFER=2;

// Physical corner ergonomics audit for running gait (speed > 8.5 small cells/s).
// At a 90-degree turn, pressing WASD slightly early/late shifts the runner off a
// two-brick seam, so simultaneous dual-note chords within 1 full brick (4 cells)
// and rapid multi-note double-steps within +-2.5 cells of a 90-degree turn are flagged.
export function runningCornerAudit(plan,cfg){
 const segs=plan?.segs||[];
 if(segs.length<=1){
   return {running:cfg.speed>8.5,cornerDuals:0,cornerBursts:0,cornerSingles:0,tightRunLegs:0};
 }
 const evGroups=[];
 for(const e of (plan.events||[])){
   if(!evGroups.length||Math.abs(evGroups.at(-1)[0].d-e.d)>1e-6)evGroups.push([]);
   evGroups.at(-1).push(e);
 }
 let cornerDuals=0,cornerBursts=0,cornerSingles=0;
 for(let k=1;k<segs.length;k++){
   const prev=segs[k-1],cur=segs[k],td=cur.at;
   const isNinety=(prev.dx*cur.dx+prev.dy*cur.dy)===0;
   const chordBuf=isNinety?CORNER_CHORD_BUFFER:3;
   let hasDual=false,nearBurstNotes=0,nearSingle=false;
   for(const g of evGroups){
     const dist=Math.abs(g[0].d-td);
     if(g.length>=2&&dist<chordBuf-EPS)hasDual=true;
     if(isNinety&&dist<CORNER_BURST_BUFFER-EPS)nearBurstNotes+=g.length;
     if(isNinety&&dist<4-EPS)nearSingle=true;
   }
   if(hasDual)cornerDuals++;
   if(isNinety&&nearBurstNotes>=2)cornerBursts++;
   else if(isNinety&&nearSingle)cornerSingles++;
 }
 const inner=segs.slice(1,-1);
 const tightRunLegs=cfg.speed>8.5?inner.filter(s=>s.len<8-EPS).length:0;
 return {running:cfg.speed>8.5,cornerDuals,cornerBursts,cornerSingles,tightRunLegs};
}

export function tempoOrder(a,b,originalBpm){
 const defects=r=>r.missing+r.extra+(r.split||0);
 return Number(!!a.unavailable)-Number(!!b.unavailable)||defects(a)-defects(b)
   ||compareTiming(a.timing,b.timing)||a.m.rank-b.m.rank||Math.abs(a.b-originalBpm)-Math.abs(b.b-originalBpm);
}
