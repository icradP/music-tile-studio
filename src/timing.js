import {BODY_HALF} from './runner.js';
// Compare actual pressure-plate entries against the unrounded cumulative
// beat times. All scores use the same ranking, regardless of their origin.
import {EPS,groupOnsets} from './model-core.js';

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
 return {parts,maxPartMeanMs:Math.max(0,...Object.values(parts).map(p=>p.meanMs)),gridCells:1,smallCellMs:scale,matched:count,expected:plan.goal.length,maxMs:peak*scale,meanMs:count?total*scale/count:0,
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
 if(!Number.isInteger(pad)||!plan.segs.every(s=>Number.isInteger(s.a.x)&&Number.isInteger(s.a.y)&&Number.isInteger(s.b.x)&&Number.isInteger(s.b.y)))return false;
 return plan.goal.every(n=>{const e=plan.report.matched.get(n.id);return e&&Math.abs(n.d-e.d)<=Math.abs(n.d-Math.round(n.d))+EPS});
}
export function tempoOrder(a,b,originalBpm){
 const defects=r=>r.missing+r.extra+(r.split||0);
 return Number(!!a.unavailable)-Number(!!b.unavailable)||defects(a)-defects(b)
   ||compareTiming(a.timing,b.timing)||a.m.rank-b.m.rank||Math.abs(a.b-originalBpm)-Math.abs(b.b-originalBpm);
}
