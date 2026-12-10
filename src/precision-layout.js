import {BODY_HALF} from './runner.js';
// Fit complete rectilinear routes. Split only when two sets of possible
// integer rectangles cannot conflict, share a brick, or exchange onset order.
import {EPS,SIZE,WINDOW,snapTile,candidates,groupOnsets,segments,locate,routeLength,simulate,compare} from './model-core.js';
import {freeStraight} from './free-straight.js';
import {repairLayout} from './fixed-route.js';
import {complete} from './route-improve.js';

function clusters(goal,segs,cfg,tol,allowed){
 const gs=groupOnsets(goal),parent=gs.map((_,i)=>i),columns=new Map();
 const root=i=>{while(parent[i]!==i)i=parent[i]=parent[parent[i]];return i};
 const join=(a,b)=>{a=root(a);b=root(b);if(a!==b)parent[b]=a};
 for(let i=0;i<gs.length;i++){
   if(i&&gs[i][0].d-gs[i-1][0].d<=2*tol+EPS)join(i,i-1);
   let any=false;
   for(const c of candidates(gs[i][0],segs,cfg,0,tol)){
     if(allowed&&!allowed(c))continue;any=true;
     let col=columns.get(c.x);if(!col)columns.set(c.x,col=new Map());
     const owner=col.get(c.y);if(owner!==undefined)join(i,owner);else col.set(c.y,i);
   }
   if(!any)return null;
 }
 for(const [x,col] of columns)for(const [y,i] of col)for(let dx=0;dx<SIZE;dx++){
   const other=columns.get(x+dx);if(!other)continue;
   for(let dy=dx?1-SIZE:1;dy<SIZE;dy++){const j=other.get(y+dy);if(j!==undefined&&j!==i)join(i,j)}
 }
 const pieces=new Map();gs.forEach((g,i)=>{const r=root(i);if(!pieces.has(r))pieces.set(r,[]);pieces.get(r).push(...g)});
 return [...pieces.values()];
}
function replay(goal,segs,tiles,cfg,tol){
 const events=simulate(tiles,segs,cfg),report=compare(goal,events,routeLength(segs));
 if(!complete(report,goal)||goal.some(n=>Math.abs(report.matched.get(n.id).d-n.d)>tol+EPS))return null;
 return {tiles,segs,events,goal,report,reasons:new Map()};
}
export function fitIntegerRoute(goal,segs,cfg,{allowTile=null,tolerance=WINDOW,budget=220}={}){
 if(!goal.length||!segs.length||goal.at(-1).d>routeLength(segs)+EPS)return null;
 if(segs.length===1)return freeStraight(goal,segs,cfg,{allowTile,tolerance});
 const pieces=clusters(goal,segs,cfg,tolerance,allowTile);if(!pieces)return null;
 const tiles=[];
 for(const targets of pieces){
   const seg=locate(segs,targets[0].d).s;
   let local=null;
   if(targets.at(-1).d<=seg.at+seg.len+EPS){
     const shifted=targets.map(n=>({...n,d:n.d-seg.at})),ss=[{...seg,at:0}];
     const straight=freeStraight(shifted,ss,cfg,{allowTile,tolerance});
     // A local entrance is not sufficient: the very same tile might also
     // be hit before this segment, after a corner, or on the return leg.
     if(straight)local=replay(targets,segs,straight.tiles,cfg,tolerance);
   }
   if(!local)local=repairLayout({goal:targets,segs},cfg,{allowTile:allowTile||undefined,tolerance,budget});
   if(!local)return null;
   for(const t of local.tiles)tiles.push({...t,id:tiles.length+1});
 }
 // Independently verify even the decomposition's non-overlap guarantee.
 const cells=new Set();for(const t of tiles)for(let i=0;i<SIZE;i++)for(let j=0;j<SIZE;j++){
   const xy=(t.x+i)+','+(t.y+j);if(cells.has(xy))return null;cells.add(xy)
 }
 return replay(goal,segs,tiles,cfg,tolerance);
}

// Distances of turns are free integers. Fit local turns against the actual
// notes of BOTH staves. A different dense chord may need different turn
// offsets and even a different number of turns. Every proposal is replayed
// as one complete walk before it can compete with a straight baseline.
const point=(x,y)=>({x,y});
function walk(start,ux,uy,end,turns){
 const path=[start];let last=start,at=0;
 for(const [d,sense] of [...turns,[end,0]]){
   if(d<=at||d>end)return null;
   last=point(last.x+ux*(d-at),last.y+uy*(d-at));path.push(last);at=d;
   [ux,uy]=[-uy*sense,ux*sense];
 }
 return path;
}
export function precisionTurns(plan,end,cfg,{minRun=4,maxTurns=Infinity}={}){
 if(plan.segs.length!==1||!end||maxTurns<1)return [];
 const s=plan.segs[0],groups=groupOnsets(plan.goal),pad=BODY_HALF;
 const radius=Math.max(Math.ceil(SIZE+2*pad)+6,Math.min(32,minRun+6));
 const peaks=groups.map(g=>{const n=g[0],e=plan.report.matched.get(n.id);return {
   d:snapTile(n.d), excess:e?Math.abs(e.d-n.d)-Math.abs(snapTile(n.d)-n.d):Infinity
 }}).filter(o=>o.excess>EPS).sort((a,b)=>b.excess-a.excess);
 if(!peaks.length)return [];
 const picked=[];for(const p of peaks){if(picked.every(q=>Math.abs(q.d-p.d)>radius))picked.push(p);if(picked.length===8)break}
 picked.sort((a,b)=>a.d-b.d);
 let frontier=[[]],tested=0;
 for(let i=0;i<picked.length;i++){
   const d=picked[i].d,lo=Math.max(0,d-radius,i?Math.ceil((picked[i-1].d+d)/2):0),
     hi=Math.min(end,d+radius,i+1<picked.length?Math.ceil((picked[i+1].d+d)/2):end),len=hi-lo,mid=d-lo;
   const local=plan.goal.filter(n=>n.d>=lo&&n.d<=hi).map(n=>({...n,d:n.d-lo}));
   const recipes=[];
   const test=turns=>{
     if(tested++>=850)return false;
     const p=walk(point(0,0),1,0,len,turns);if(!p)return false;
     const segs=segments(p);
     return !!fitIntegerRoute(local,segs,cfg,{tolerance:1,budget:100});
   };
   const ints=Array.from({length:Math.max(0,len-1)},(_,k)=>k+1).sort((a,b)=>Math.abs(a-mid)-Math.abs(b-mid));
   for(const k of ints){const t=[[k,1]];if(test(t))recipes.push(t);if(recipes.length>=2)break}
   if(!recipes.length&&maxTurns>=2){
     outer:for(const b of ints)for(const a of ints)if(b-a>=minRun)for(const sign of [-1,1]){
       const t=[[a,1],[b,sign]];if(test(t)){recipes.push(t);if(recipes.length>=2)break outer}
     }
   }
   if(!recipes.length)continue;
   const next=[];
   for(const r of recipes)for(const mirror of [1,-1])for(const prev of frontier){
     const t=r.map(([k,sign])=>[k+lo,sign*mirror]);
     if(prev.length+t.length<=maxTurns&&(!prev.length||t[0][0]-prev.at(-1)[0]>=minRun))next.push([...prev,...t]);
   }
   if(next.length)frontier=next.slice(0,12);
 }
 return frontier.filter(t=>t.length).map(t=>walk(s.a,s.dx,s.dy,end,t)).filter(Boolean);
}

// Preserve an existing compact/reusable prefix, then continue in its heading
// to the timing-sensitive turns. Rebuilding alone is never an admission test.
export function splicePrecisionSuffix(prefix,suffix,clearance=8){
 if(prefix.length<3||suffix.length<3)return [];
 const qs=segments(suffix),cut=qs[0].len,ss=segments(prefix);
 const turns=ss.slice(1).filter(s=>s.at+clearance<=cut);
 if(!turns.length)return [];
 const end=routeLength(qs),start=ss[0].a;
 const handed=(a,b)=>a.dx*b.dy-a.dy*b.dx;
 const out=[];
 for(const mirror of [1,-1]){
   const pts=[start,...turns.map(s=>s.a)];
   let last=pts.at(-1),at=turns.at(-1).at,ux=turns.at(-1).dx,uy=turns.at(-1).dy;
   for(let i=0;i<qs.length;i++){
     const d=i+1<qs.length?qs[i+1].at:end,b=point(last.x+ux*(d-at),last.y+uy*(d-at));
     pts.push(b);at=d;last=b;
     if(i+1<qs.length){const k=handed(qs[i],qs[i+1])*mirror;[ux,uy]=[-uy*k,ux*k]}
   }
   out.push(pts);
 }
 return out;
}
