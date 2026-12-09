// Inverse placement for a prescribed route. No per-note time shifts or changes to the path.
import {EPS,SIZE,WINDOW,groupOnsets,candidates,contactOrigins,locate,overlaps,routeLength,simulate,compare} from './model-core.js';
function replay(goal,segs,tiles,cfg){
 const events=simulate(tiles,segs,cfg),report=compare(goal,events,routeLength(segs));
 if(report.extra.length||report.split.length||report.missing.length)return null;
 let prev=-Infinity;for(const g of groupOnsets(goal)){
   const d=report.matched.get(g[0].id).d;if(d<=prev+EPS)return null;prev=d;
 }
 return {tiles,segs,goal,events,report,reasons:new Map()};
}
// Each row is one physical brick and one ordered assignment of ALL its entries.
// Branch on the uncovered note with the fewest compatible rows. A search limit
// means unknown. The caller retains its previous plan when the search is exhausted.
export function repairLayout(base,cfg,{budget=5000,allowTile=()=>true,lockedTiles=[],incumbent=null,wholeGrid=false,minimizeTiles=false,tolerance=WINDOW}={}){
 const {goal,segs}=base;if(!goal.length||!segs.length||!budget)return null;
 const groups=groupOnsets(goal),len=routeLength(segs);
 if(goal.at(-1).d>len+EPS||cfg.voices&&groups.some(g=>g.length>cfg.voices))return null;
 const locked=compare(goal,simulate(lockedTiles,segs,cfg),len);
 if(locked.extra.length||locked.split.length)return null;
 const unlocked=goal.filter(n=>!locked.matched.has(n.id));
 const byPitch=Array.from({length:8},()=>[]),group=new Map(),domain=Array.from(goal,()=>[]),idx=new Map(goal.map((n,i)=>[n.id,i]));
 groups.forEach((g,k)=>g.forEach(n=>{group.set(n.id,k);if(!locked.matched.has(n.id))byPitch[n.pitch].push(n)}));
 const cache=new Map(),assigned=new Set();
 // For short jobs evaluate every origin in the swept strip. On longer jobs
 // generate only origins capable of an entry inside a target's timing window;
 // this is exact pruning, not snapping or subsampling the transverse axis.
 function* options(){
   if(wholeGrid||len<=40&&goal.length<=16){
     for(const c of contactOrigins(segs,cfg,allowTile)){
       const ds=simulate([{...c,id:0,pitch:0}],segs,cfg).map(e=>e.d);
       if(!ds.length)continue;
       cache.set(c.x+','+c.y,ds);
       for(let pitch=0;pitch<8;pitch++)if(byPitch[pitch].some(n=>Math.abs(n.d-ds[0])<=tolerance+EPS))yield {c,pitch};
     }
   }else for(const t of unlocked)for(const c of candidates(t,segs,cfg,0,tolerance))yield {c,pitch:t.pitch};
 }
 for(const {c,pitch} of options()){
   const xy=c.x+','+c.y,key=xy+':'+pitch;
   if(assigned.has(key))continue;assigned.add(key);
   const tile={id:0,x:c.x,y:c.y,pitch};if(!allowTile(tile)||lockedTiles.some(t=>overlaps(t,tile)))continue;
   if(!cache.has(xy))cache.set(xy,simulate([tile],segs,cfg).map(e=>e.d));
   const ds=cache.get(xy),pool=byPitch[pitch];if(!ds.length||ds.length>pool.length)continue;
   const choices=ds.map(d=>pool.filter(n=>Math.abs(n.d-d)<=tolerance+EPS));if(choices.some(q=>!q.length))continue;
   const cost=ds.reduce((sum,d)=>{const p=locate(segs,d),axis=p.s.dx?'y':'x';return sum+(p[axis]-tile[axis]-SIZE/2)**2},0);
   const used=[];let built=0;
   function assign(k,prev){
     if(built>=24)return;
     if(k===ds.length){
       built++;const ids=used.map(n=>idx.get(n.id)),err=used.reduce((a,n,i)=>a+Math.abs(n.d-ds[i]),0);
       const row={tile,ids,groups:used.map(n=>group.get(n.id)),ds,err,cost};
       for(const i of ids)domain[i].push(row);return;
     }
     for(const n of choices[k])if(n.beat>prev){used.push(n);assign(k+1,n.beat);used.pop()}
   }
   assign(0,-Infinity);
 }

 for(const d of domain)d.sort((a,b)=>(minimizeTiles?b.ids.length-a.ids.length:0)||a.err/a.ids.length-b.err/b.ids.length||b.ids.length-a.ids.length||a.cost-b.cost);
 const used=new Uint8Array(goal.length),times=new Array(groups.length),selected=[];
 for(const [id,e] of locked.matched){used[idx.get(id)]=1;times[group.get(id)]=e.d}
 if(domain.some((d,i)=>!used[i]&&!d.length))return null;
 const compatible=row=>row.ids.every(i=>!used[i])&&row.groups.every((gi,j)=>times[gi]===undefined||Math.abs(times[gi]-row.ds[j])<EPS)&&!selected.some(r=>overlaps(row.tile,r.tile));
 const vector=(peak,sum,numTiles,edge)=>minimizeTiles?[numTiles,peak,sum,edge]:[peak,sum,numTiles,edge];
 const quality=p=>{
   let peak=0,sum=0,edge=0;const tiles=new Map(p.tiles.map(t=>[t.id,t]));
   for(const n of goal){const e=p.report.matched.get(n.id),delta=Math.abs(e.d-n.d),q=locate(segs,e.d),axis=q.s.dx?'y':'x',t=tiles.get(e.tile);
     peak=Math.max(peak,delta);sum+=delta;edge+=(q[axis]-t[axis]-SIZE/2)**2;
   }
   return vector(peak,sum,p.tiles.length,edge);
 };
 const less=(a,b)=>a.some((v,i)=>v<b[i]-EPS&&a.slice(0,i).every((k,j)=>Math.abs(k-b[j])<=EPS));
 let left=budget,answer=null,best=incumbent?quality(incumbent):null;
 const maxCover=Array(8).fill(1);for(const rows of domain)for(const r of rows)maxCover[r.tile.pitch]=Math.max(maxCover[r.tile.pitch],r.ids.length);
 function bound(){const counts=Array(8).fill(0);for(let i=0;i<goal.length;i++)if(!used[i])counts[goal[i].pitch]++;return counts.reduce((v,c,i)=>v+Math.ceil(c/maxCover[i]),0)}
 const id0=1+Math.max(0,...lockedTiles.map(t=>t.id));
 function dfs(n,peak=0,sum=0,edge=0){
   if(--left<0)return false;
   if(n===goal.length){
     const p=replay(goal,segs,[...lockedTiles,...selected.map((r,i)=>({...r.tile,id:id0+i}))],cfg);
     if(p){const q=quality(p);if((!best||less(q,best))&&(!incumbent||!minimizeTiles||p.tiles.length<=incumbent.tiles.length)){answer=p;best=q}}
     return false;
   }
   const minTiles=selected.length+lockedTiles.length+bound();
   if(incumbent&&minimizeTiles&&minTiles>incumbent.tiles.length||best&&!less(vector(peak,sum,minTiles,edge),best))return false;
   let options=null;
   for(let i=0;i<goal.length;i++)if(!used[i]){
     const rows=[];for(const r of domain[i])if(compatible(r)){rows.push(r);if(options&&rows.length>=options.length)break}
     if(!rows.length)return false;if(!options||rows.length<options.length)options=rows;
   }
   for(const r of options){if(left<=0)break;
     const saved=r.groups.map(k=>times[k]);r.ids.forEach(i=>used[i]=1);r.groups.forEach((k,j)=>times[k]=r.ds[j]);selected.push(r);
     const peakRow=Math.max(...r.ids.map((id,i)=>Math.abs(goal[id].d-r.ds[i])));
     dfs(n+r.ids.length,Math.max(peak,peakRow),sum+r.err,edge+r.cost);
     selected.pop();r.groups.forEach((k,j)=>times[k]=saved[j]);r.ids.forEach(i=>used[i]=0);
   }
   return false;
 }
 dfs(locked.matched.size);return answer;
}

// Optimize the selected route collectively after the route search, rather than
// running a branching search on every speculative walk. Keep the feasible seed
// if the node budget expires or if an improvement would sacrifice a source tile.
export function refinePlacement(plan,cfg,allowTile,minimizeTiles=false){
 if(plan.segs.length<2||!plan.goal.length)return null;
 if(plan.goal.length<=192)return repairLayout(plan,cfg,{incumbent:plan,allowTile,minimizeTiles,budget:plan.goal.length<=48?350:70});
 // Long scores: reopen neighbouring bricks at the largest timing errors or
 // most exposed contacts. Other tiles stay fixed. Every trial is scored and
 // replayed on the complete walk, including all returns to these positions.
 let current=plan;const explored=new Set();
 for(let pass=0;pass<2;pass++){
   const tileById=new Map(current.tiles.map(t=>[t.id,t]));
   const targets=current.goal.map(n=>{
     const e=current.report.matched.get(n.id),t=tileById.get(e.tile),p=locate(current.segs,e.d),axis=p.s.dx?'y':'x';
     return {t,d:e.d,cost:Math.abs(e.d-n.d)*10+Math.abs(t[axis]+SIZE/2-p[axis])};
   });
   const center=targets.filter(h=>!explored.has(h.t.id)).sort((a,b)=>b.cost-a.cost)[0];if(!center)break;
   const distance=h=>Math.abs(h.t.x-center.t.x)+Math.abs(h.t.y-center.t.y);
   const local=new Set();for(const h of targets.sort((a,b)=>distance(a)-distance(b)||Math.abs(a.d-center.d)-Math.abs(b.d-center.d))){local.add(h.t.id);if(local.size>=8)break}
   for(const id of local)explored.add(id);
   const improved=repairLayout(current,cfg,{lockedTiles:current.tiles.filter(t=>!local.has(t.id)),allowTile,incumbent:current,minimizeTiles,budget:160});
   if(improved)current=improved;
 }
 return current===plan?null:current;
}
