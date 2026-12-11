// Closed returns between occurrences of a motif, with long straight approaches.
// The same fixed physical tiles must play both visits. All candidates are
// independently replayed against the complete score before they are admitted.
import {P,SIZE,EPS,candidates,groupOnsets,segments,routeLength,simulate,compare,overlaps} from './model-core.js';
import {freeStraight} from './free-straight.js';
import {phraseIndex} from './phrase-index.js';
const sig=g=>g.map(n=>n.pitch+':'+n.length.toFixed(5)).sort().join('+');
const onsetSig=g=>g.map(n=>n.pitch).sort((a,b)=>a-b).join('+');
export function findMotifs(gs){
 const word=gs.map(sig),pairs=[],postings=new Map(),keys=[];
 for(let i=0;i+2<gs.length;i++){
   const k=word[i]+'|'+word[i+1]+'|'+word[i+2];keys[i]=k;
   if(!postings.has(k))postings.set(k,[]);postings.get(k).push(i);
 }
 for(let i=0;i<keys.length;i++)for(const j of postings.get(keys[i])){
   if(j<i+3)continue;
   const p=gs[j][0].d-gs[i][0].d;
   if(i&&word[i-1]===word[j-1]&&Math.abs(gs[j-1][0].d-gs[i-1][0].d-p)<EPS)continue;
   let n=0;while(i+n<j&&j+n<gs.length&&word[i+n]===word[j+n]&&Math.abs(gs[j+n][0].d-gs[i+n][0].d-p)<EPS)n++;
   if(n>=3)pairs.push({i,j,n,p});
 }
 return pairs;
}
export function findOnsetMotifs(gs,tol=0.35){
 const word=gs.map(onsetSig),pairs=[],postings=new Map(),keys=[];
 for(let i=0;i+2<gs.length;i++){
   const k=word[i]+'|'+word[i+1]+'|'+word[i+2];keys[i]=k;
   if(!postings.has(k))postings.set(k,[]);postings.get(k).push(i);
 }
 for(let i=0;i<keys.length;i++){
   const hits=postings.get(keys[i]);
   let checked=0;
   for(const j of hits){
     if(j<i+3)continue;
     if(++checked>36)break;
     const p0=gs[j][0].d-gs[i][0].d;
     if(i&&word[i-1]===word[j-1]&&Math.abs(gs[j-1][0].d-gs[i-1][0].d-p0)<=tol)continue;
     let n=0,sumP=0;
     while(i+n<j&&j+n<gs.length&&word[i+n]===word[j+n]&&Math.abs(gs[j+n][0].d-gs[i+n][0].d-p0)<=tol){
       sumP+=gs[j+n][0].d-gs[i+n][0].d;
       n++;
     }
     if(n>=4)pairs.push({i,j,n,p:sumP/n});
   }
 }
 return pairs;
}
function arrangeOnRoutePass(goal,segs,len,cfg,limit,allowTile,staggerSign){
 const tiles=[],notesByPitch=Array.from({length:8},()=>[]),matched=new Set(),atBeat=new Map(),sides=new Map();
 const ogs=groupOnsets(goal);
 let laneFlip=staggerSign||1;
 for(let gi=0;gi<ogs.length;gi++){
   const g=ogs[gi];
   if(g.length>1||!staggerSign){
     g.forEach((n,i)=>{notesByPitch[n.pitch].push(n);sides.set(n.id,(i-(g.length-1)/2)*SIZE)});
   }else{
     const prevGap=gi>0?g[0].d-ogs[gi-1][0].d:99;
     const nextGap=gi+1<ogs.length?ogs[gi+1][0].d-g[0].d:99;
     if(Math.min(prevGap,nextGap)<SIZE+0.35){
       if(prevGap>=SIZE+0.35)laneFlip=staggerSign;else laneFlip=-laneFlip;
       sides.set(g[0].id,laneFlip*(SIZE/2));
     }else{
       sides.set(g[0].id,0);
     }
     notesByPitch[g[0].pitch].push(g[0]);
   }
 }
 // Four-cell hash buckets accelerate overlap queries; candidate coordinates remain integer small cells.
 const byCell=new Map(),cell=(x,y)=>Math.floor(x/4)+','+Math.floor(y/4);
 for(const t of goal){
   if(matched.has(t.id))continue;
   let best=null;
   for(const c of candidates(t,segs,cfg,sides.get(t.id),limit)){
     if(allowTile&&!allowTile(c))continue;
     const existing=byCell.get(cell(c.x,c.y));if(existing?.some(o=>overlaps(o,c)))continue;
     const tile={id:tiles.length+1,pitch:t.pitch,x:c.x,y:c.y};
     const hits=simulate([tile],segs,cfg),taken=[];let worst=0,sum=0,valid=true;
     for(const e of hits){
       const pool=notesByPitch[t.pitch];let l=0,r=pool.length;
       while(l<r){const mid=(l+r)>>1;if(pool[mid].d<e.d)l=mid+1;else r=mid}
       let pick=null,delta=Infinity;
       for(let k=Math.max(0,l-1);k<=Math.min(l,pool.length-1);k++){
         const q=pool[k],v=Math.abs(q.d-e.d);
         if(v<=limit+EPS&&v<delta&&!matched.has(q.id)&&!taken.some(a=>a.q.id===q.id)&&(!atBeat.has(q.beat)||Math.abs(atBeat.get(q.beat)-e.d)<EPS)){pick=q;delta=v}
       }
       if(!pick){valid=false;break}taken.push({q:pick,d:e.d});worst=Math.max(worst,delta);sum+=delta;
     }
     if(!valid||!taken.some(o=>o.q.id===t.id))continue;
     const cost=worst*10+sum/taken.length+c.cost;
     if(!best||cost<best.cost)best={tile,taken,cost};
     if(c.cost===0&&worst<=.5+EPS)break;
   }
   if(!best)return null;
   const {tile,taken}=best;tiles.push(tile);
   for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){const key=cell(tile.x+i*4,tile.y+j*4);if(!byCell.has(key))byCell.set(key,[]);byCell.get(key).push(tile)}
   for(const o of taken){matched.add(o.q.id);atBeat.set(o.q.beat,o.d)}
 }
 const events=simulate(tiles,segs,cfg),report=compare(goal,events,len);
 if(report.extra.length||report.split.length||report.missing.length)return null;
 return {tiles,segs,events,report,goal,reasons:new Map()};
}

// Bounded backtracking reuse solver for tight cyclic / multi-ring routes where
// greedy corner choices can collide across inner and outer half-brick lanes.
function arrangeOnRouteDfs(goal,segs,len,cfg,limit,allowTile,budget=1400){
 if(!goal.length||goal.length>160)return null;
 const notesByPitch=Array.from({length:8},()=>[]);
 for(const n of goal)notesByPitch[n.pitch].push(n);
 const optionsById=new Map();
 for(const t of goal){
   const opts=[];
   for(const c of candidates(t,segs,cfg,0,limit)){
     if(allowTile&&!allowTile(c))continue;
     const hits=simulate([{id:1,pitch:t.pitch,x:c.x,y:c.y}],segs,cfg),taken=[];
     let valid=true,worst=0,sum=0;
     for(const e of hits){
       const pool=notesByPitch[t.pitch];let l=0,r=pool.length;
       while(l<r){const mid=(l+r)>>1;if(pool[mid].d<e.d)l=mid+1;else r=mid}
       let pick=null,delta=Infinity;
       for(let k=Math.max(0,l-1);k<=Math.min(l,pool.length-1);k++){
         const q=pool[k],v=Math.abs(q.d-e.d);
         if(v<=limit+EPS&&v<delta&&!taken.some(a=>a.q.id===q.id)){pick=q;delta=v}
       }
       if(!pick){valid=false;break}
       taken.push({q:pick,d:e.d});worst=Math.max(worst,delta);sum+=delta;
     }
     if(!valid||!taken.some(o=>o.q.id===t.id))continue;
     const cost=-taken.length*4+worst*10+sum/taken.length+c.cost;
     opts.push({x:c.x,y:c.y,pitch:t.pitch,taken,cost});
   }
   if(!opts.length)return null;
   opts.sort((a,b)=>a.cost-b.cost);
   optionsById.set(t.id,opts);
 }
 const tiles=[],matched=new Set(),beatD=new Map(),beatRefs=new Map();
 let steps=0;
 function dfs(idx){
   while(idx<goal.length&&matched.has(goal[idx].id))idx++;
   if(idx>=goal.length)return true;
   if(++steps>budget)return false;
   const opts=optionsById.get(goal[idx].id);
   for(let i=0;i<opts.length;i++){
     const opt=opts[i];
     if(opt.taken.some(o=>matched.has(o.q.id)||(beatRefs.get(o.q.beat)>0&&Math.abs(beatD.get(o.q.beat)-o.d)>=EPS)))continue;
     if(tiles.some(u=>overlaps(u,opt)))continue;
     tiles.push({id:tiles.length+1,pitch:opt.pitch,x:opt.x,y:opt.y});
     for(const o of opt.taken){
       matched.add(o.q.id);
       const rc=beatRefs.get(o.q.beat)||0;
       if(!rc)beatD.set(o.q.beat,o.d);
       beatRefs.set(o.q.beat,rc+1);
     }
     if(dfs(idx+1))return true;
     tiles.pop();
     for(const o of opt.taken){
       matched.delete(o.q.id);
       const rc=beatRefs.get(o.q.beat)-1;
       if(rc<=0){beatRefs.delete(o.q.beat);beatD.delete(o.q.beat)}
       else beatRefs.set(o.q.beat,rc);
     }
   }
   return false;
 }
 if(!dfs(0))return null;
 const events=simulate(tiles,segs,cfg),report=compare(goal,events,len);
 if(report.extra.length||report.split.length||report.missing.length)return null;
 return {tiles,segs,events,report,goal,reasons:new Map()};
}

export function arrangeOnRoute(base,path,cfg,limit=1,allowTile=null){
 const segs=Array.isArray(path)?segments(path):path.segs,goal=base.goal,len=routeLength(segs);
 if(segs.length===1){const p=freeStraight(goal,segs,cfg,{allowTile,tolerance:limit});if(p)return p}
 return arrangeOnRoutePass(goal,segs,len,cfg,limit,allowTile,0)
   ||arrangeOnRoutePass(goal,segs,len,cfg,limit,allowTile,1)
   ||arrangeOnRoutePass(goal,segs,len,cfg,limit,allowTile,-1)
   ||arrangeOnRouteDfs(goal,segs,len,cfg,limit,allowTile);
}
export function appendPoint(path,x,y){
 const a=path.at(-1),p=P(x,y);if(a&&a.x===x&&a.y===y)return;
 const b=path.at(-2);if(b&&((b.x===x&&a.x===x&&(y-a.y)*(a.y-b.y)>0)||(b.y===y&&a.y===y&&(x-a.x)*(a.x-b.x)>0)))path.pop();
 path.push(p);
}
// A straight motif is played eastbound; its interlude leads back to its entrance.
// On the second visit, continue east instead of turning at the end of the motif.
export function lassoPath(a,b,period,h,end,sign){
 const R=b-a,K=period/2-R-2*h,path=[P(0,0)];
 if(K<1)return null;
 appendPoint(path,b,0);appendPoint(path,b,sign*h);appendPoint(path,b+K,sign*h);appendPoint(path,b+K,sign*2*h);
 appendPoint(path,a,sign*2*h);appendPoint(path,a,0);appendPoint(path,end-period,0);return path;
}
