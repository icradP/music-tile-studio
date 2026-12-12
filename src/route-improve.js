import {BODY_HALF} from './runner.js';
import {siteBounds as bounds} from './runner.js';
// Local moves on a time-labelled walk. Only replace an interval if its length
// and its ordered physical entries (including chord members) are unchanged.
import {EPS,P,SIZE,snapTile,isAlignedTile,segments,routeLength,contacts,simulate,compare,groupOnsets} from './model-core.js';
import {runningCornerAudit} from './timing.js';

export function cleanPath(path){
 const p=[];for(const b of path){
   const a=p.at(-1),h=p.at(-2);if(a&&a.x===b.x&&a.y===b.y)continue;
   if(h&&((h.x===a.x&&a.x===b.x&&(a.y-h.y)*(b.y-a.y)>0)||(h.y===a.y&&a.y===b.y&&(a.x-h.x)*(b.x-a.x)>0)))p.pop();
   p.push(b);
 }
 return p;
}
export function complete(r,goal){
 if(r.missing.length||r.extra.length||r.split.length||r.matched.size!==goal.length)return false;
 let last=-Infinity;for(const g of groupOnsets(goal)){
   const d=r.matched.get(g[0].id).d;if(d<=last+EPS)return false;last=d;
 }
 return true;
}
export function checkedPlan(goal,path,tiles,cfg){
 const cells=new Set();for(const t of tiles){
   if(!isAlignedTile(t))return null;
   for(let x=t.x;x<t.x+SIZE;x++)for(let y=t.y;y<t.y+SIZE;y++){const k=x+','+y;if(cells.has(k))return null;cells.add(k)}
 }
 const segs=segments(path),events=simulate(tiles,segs,cfg),report=compare(goal,events,routeLength(segs));
 if(!complete(report,goal))return null;
 return {tiles,goal,segs,events,report,reasons:new Map()};
}
function entries(tiles,segs,cfg){
 const e=[];for(const t of tiles)for(const c of contacts(t,segs,cfg))if(c.d>EPS)e.push({d:c.d,id:t.id});
 return e.sort((a,b)=>a.d-b.d||a.id-b.id);
}
// Two elbows or a three-run detour have at most two outside solutions for each
// main axis. A monotone interval additionally permits an interior sliding turn.
function alternatives(a,b,L){
 const x=Math.abs(a.x-b.x),y=Math.abs(a.y-b.y),e=(L-x-y)/2,out=[];
 if(e< -EPS)return out;
 if(e<=EPS)out.push([a,P(a.x,b.y),b],[a,P(b.x,a.y),b]);
 const xs=e>EPS?[Math.min(a.x,b.x)-e,Math.max(a.x,b.x)+e]:[snapTile((a.x+b.x)/2)];
 const ys=e>EPS?[Math.min(a.y,b.y)-e,Math.max(a.y,b.y)+e]:[snapTile((a.y+b.y)/2)];
 for(const k of xs)if(Number.isInteger(k))out.push([a,P(k,a.y),P(k,b.y),b]);
 for(const k of ys)if(Number.isInteger(k))out.push([a,P(a.x,k),P(b.x,k),b]);
 return out.map(cleanPath);
}
export function improveWalk(candidate,cfg,{budget=4200,minRun=0}={}){
 const path=cleanPath(candidate.path),ss=segments(path),{goal,tiles}=candidate.plan;
 if(ss.length<4||!complete(candidate.plan.report,goal))return candidate;
 // The incumbent's site and shortest turn separation are both upper/lower bounds.
 const px=path.map(p=>p.x),py=path.map(p=>p.y),bounds=[Math.min(...px),Math.max(...px),Math.min(...py),Math.max(...py)];
 const floor=Math.max(minRun,Math.min(...ss.slice(1,-1).map(s=>s.len))),pad=BODY_HALF;
 const raw=entries(tiles,ss,cfg);
 // Dijkstra on acyclic waypoint indices with the incoming heading in the state.
 const layers=Array.from({length:path.length},()=>new Map());layers[0].set('',{cost:0,dir:'',prev:null});
 const id=(s)=>s.dx>0?1:s.dy>0?2:s.dx<0?3:4;
 function relax(i,j,points,legs){
   if(!legs.length)return;
   for(const st of layers[i].values()){
     let cost=st.cost,dir=st.dir;
     for(const s of legs){const h=id(s);if(dir&&dir!==h)cost+=1+(Math.abs(dir-h)===2?.05:0);dir=h}
     const old=layers[j].get(dir);if(!old||cost<old.cost-EPS)layers[j].set(dir,{cost,dir,prev:st,points});
   }
 }
 for(let i=0;i<ss.length;i++){
   relax(i,i+1,[path[i],path[i+1]],[ss[i]]);
   for(const count of [12,8,6,5,4,3]){
     const j=i+count;if(j>=path.length||budget<=0)continue;
     // Spread the work over the whole score, including its last measures.
     if(ss.length>220 && i%Math.ceil(ss.length/200)!==0)continue;
     const start=ss[i].at,end=ss[j-1].at+ss[j-1].len,L=end-start;
     const wanted=raw.filter(e=>e.d>start+EPS&&e.d<=end+EPS);
     if(wanted.length>32)continue;
     for(const pts of alternatives(path[i],path[j],L)){
       if(--budget<0)break;
       if(pts.some(p=>p.x<bounds[0]||p.x>bounds[1]||p.y<bounds[2]||p.y>bounds[3]))continue;
       const legs=segments(pts);if(!legs.length||Math.abs(routeLength(legs)-L)>EPS||legs.some(s=>s.len+EPS<floor))continue;
       const x=pts.map(p=>p.x),y=pts.map(p=>p.y),lo=Math.min(...x)-SIZE-pad,hi=Math.max(...x)+pad,top=Math.min(...y)-SIZE-pad,bottom=Math.max(...y)+pad;
       const got=entries(tiles.filter(t=>t.x>=lo&&t.x<=hi&&t.y>=top&&t.y<=bottom),legs,cfg);
       if(got.length!==wanted.length||got.some((e,k)=>e.id!==wanted[k].id||Math.abs(e.d+start-wanted[k].d)>EPS))continue;
       relax(i,j,pts,legs);
     }
   }
 }
 let st=[...layers.at(-1).values()].sort((a,b)=>a.cost-b.cost)[0],blocks=[];
 while(st?.prev){blocks.push(st.points);st=st.prev}
 const next=cleanPath(blocks.reverse().flat());if(next.length>=path.length)return candidate;
 const plan=checkedPlan(goal,next,tiles,cfg);
 if(!plan||plan.events.some((e,i)=>e.tile!==candidate.plan.events[i].tile||Math.abs(e.d-candidate.plan.events[i].d)>EPS))return candidate;
 if(cfg.speed>8.5){
   const oldC=runningCornerAudit(candidate.plan,cfg),newC=runningCornerAudit(plan,cfg);
   if(newC.blockedTurns||newC.alignedTurns>oldC.alignedTurns||newC.cornerDuals>oldC.cornerDuals||newC.cornerRapid>oldC.cornerRapid||newC.cornerTouches>oldC.cornerTouches)return candidate;
 }
 return {...candidate,path:next,plan};
}

// A larger neighbourhood can move tiles along with a rewritten section. Retain
// every tile used elsewhere; merge translated tiles only when pitch and integer
// origin agree. Replay the entire route (also before and after the changed span).

const cardinal=[[1,0],[0,1],[-1,0],[0,-1]];
function tails(anchor,L,old,bound){
 const out=[],step=(p,j,k)=>P(p.x+cardinal[j][0]*k,p.y+cardinal[j][1]*k);
 for(let d=0;d<4;d++){
   const edge=Math.abs([bound.X-anchor.x,bound.Y-anchor.y,bound.x-anchor.x,bound.y-anchor.y][d]);
   out.push([anchor,step(anchor,d,L)]);
   for(const f of new Set([snapTile(L/2),edge,Math.max(4,edge-4),old])){
     if(f<=0||f>=L)continue;const z=step(anchor,d,f);
     for(const k of [(d+1)%4,(d+3)%4])out.push([anchor,z,step(z,k,L-f)]);
   }
 }
 return out;
}
function segmentAt(ss,d){
 let l=0,r=ss.length-1;while(l<r){const m=(l+r)>>1;if(d>=ss[m].at+ss[m].len-EPS)l=m+1;else r=m}return l;
}
function at(s,d){const k=Math.max(0,Math.min(s.len,d-s.at));return P(s.a.x+k*s.dx,s.a.y+k*s.dy)}
export function refineCorridors(input,cfg,{objective='balanced',passes=2,accept=()=>true}={}){
 let best=input;
 for(let iteration=0;iteration<passes;iteration++){
   const path=cleanPath(best.path),ss=segments(path),n=ss.length,plan=best.plan,tiles=plan.tiles;
   if(n<2||n>240||tiles.length>1800)return best;
   const goal=plan.goal,events=plan.events,byId=new Map(tiles.map(t=>[t.id,t]));
   const box=bounds(path,tiles),min=Math.min(...ss.slice(1,-1).map(s=>s.len),24);
   const orig=events.map(e=>{
     let i=segmentAt(ss,e.d);if(i&&e.dir!==ss[i].dir&&Math.abs(e.d-ss[i].at)<EPS)i--;
     const s=ss[i],p=at(s,e.d),tile=byId.get(e.tile),x=tile.x+SIZE/2-p.x,y=tile.y+SIZE/2-p.y;
     return {tile,e,along:x*s.dx+y*s.dy,side:y*s.dx-x*s.dy};
   });
   let winner=null,win=0,evaluations=0;
   const counts=new Map();for(const e of events)counts.set(e.tile,(counts.get(e.tile)||0)+1);
   function window(i,j,options){
     const a=ss[i].at,b=ss[j-1].at+ss[j-1].len,L=b-a;
     const affected=orig.filter(o=>o.e.d>=a-EPS&&o.e.d<=b+EPS),inside=new Map();
     for(const o of affected)inside.set(o.tile.id,(inside.get(o.tile.id)||0)+1);
     const fixed=tiles.filter(t=>inside.get(t.id)!==counts.get(t.id));
     for(const raw of options){
       if(evaluations++>6500)return;
       const sub=cleanPath(raw);if(sub.length<2||sub.length>j-i+1)continue;
       const legs=segments(sub);if(Math.abs(routeLength(legs)-L)>EPS)continue;
       const newPath=cleanPath([...path.slice(0,i),...sub,...path.slice(j+1)]);
       const turns=newPath.length-2;if(turns>path.length-2)continue;
       const rough=bounds(newPath,[]);if(rough.area>box.area||rough.span>box.span)continue;
       const ns=segments(newPath);if(ns.slice(1,-1).some(s=>s.len+EPS<min))continue;
       const slot=new Map(fixed.map(t=>[t.x+','+t.y,t])),rebuilt=[];
       let ok=true;
       for(const o of affected){
         const d=o.e.d-a;let z=segmentAt(legs,d);
         if(z&&Math.abs(d-legs[z].at)<EPS)z--; // approach side of a bend
         const s=legs[z],p=at(s,d),x=p.x+s.dx*o.along-s.dy*o.side-SIZE/2,y=p.y+s.dy*o.along+s.dx*o.side-SIZE/2;
         const xx=Math.round(x),yy=Math.round(y);if(Math.abs(x-xx)>EPS||Math.abs(y-yy)>EPS||!isAlignedTile({x:xx,y:yy})){ok=false;break}
         const key=xx+','+yy,other=slot.get(key);if(other){if(other.pitch!==o.tile.pitch){ok=false;break}continue}
         const tile={x:xx,y:yy,pitch:o.tile.pitch};slot.set(key,tile);rebuilt.push(tile);
       }
       if(!ok||fixed.length+rebuilt.length>tiles.length)continue;
       const nt=[...fixed,...rebuilt],nb=bounds(newPath,nt);
       if(nb.area>box.area||nb.span>box.span)continue;
       const benefit=(tiles.length-nt.length)*(objective==='reuse'?8:3)+(path.length-2-turns)*(objective==='wide'?5:1)+(box.area-nb.area)/Math.max(100,box.area)*25;
       if(benefit<=win+EPS)continue;
       const np=checkedPlan(goal,newPath,nt.map((t,k)=>({...t,id:k+1})),cfg);
       if(!np||np.events.length!==events.length)continue;
       // Simultaneous events can be ordered differently after renumbering.
       if(goal.some(t=>Math.abs(np.report.matched.get(t.id).d-plan.report.matched.get(t.id).d)>EPS))continue;
       if(!accept(np))continue;
       win=benefit;winner={...best,path:newPath,plan:np};
     }
   }
   for(const len of [10,7,5,4,3,2,1]){
     if(len>n)continue;
     for(const head of [true,false]){
       const i=head?0:n-len,j=i+len,L=ss[j-1].at+ss[j-1].len-ss[i].at,anchor=head?path[j]:path[i];
       const opts=tails(anchor,L,head?ss[j-1].len:ss[i].len,box);
       window(i,j,head?opts.map(p=>p.reverse()):opts);
     }
   }
   for(const len of [8,6,4,3])for(let i=0;i+len<=n&&evaluations<6500;i++){
     const j=i+len,L=ss[j-1].at+ss[j-1].len-ss[i].at;
     window(i,j,alternatives(path[i],path[j],L));
   }
   if(!winner)break;best=winner;
 }
 return best;
}
