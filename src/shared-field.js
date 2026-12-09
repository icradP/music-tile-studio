import {BODY_HALF} from './runner.js';
// A fixed tile field is an instrument. A directed unit move is labelled with
// the pitches newly entered on that move; the score is the required label stream.
// Rest steps must have label zero. No jumping between pieces or bars.
import {EPS,P,simulate,segments,compare,routeLength,groupOnsets} from './model.js';
import {phraseIndex} from './phrase-index.js';
const names=g=>g.reduce((m,n)=>m|1<<n.pitch,0);
export function buildField(tiles){
 const pad=BODY_HALF,margin=3+pad,x0=Math.min(...tiles.map(t=>t.x))-margin,y0=Math.min(...tiles.map(t=>t.y))-margin;
 const w=Math.max(...tiles.map(t=>t.x+4))-x0+margin+1,h=Math.max(...tiles.map(t=>t.y+4))-y0+margin+1;
 const size=w*h,inside=new Uint32Array(size),mid=new Uint32Array(size*4),startMask=new Int16Array(size*4).fill(-1);
 const edge=new Int16Array(size*16).fill(-1),entered=new Uint32Array(size*16);
 for(const [i,t] of tiles.entries())for(let y=t.y-pad+1;y<t.y+4+pad;y++)for(let x=t.x-pad+1;x<t.x+4+pad;x++)inside[(y-y0)*w+x-x0]|=1<<i;
 const label=ids=>{let bits=0;while(ids){const i=31-Math.clz32(ids&-ids),v=1<<tiles[i].pitch;if(v&bits)return -1;bits|=v;ids&=ids-1}return bits};
 const delta=[1,w,-1,-w];
 for(let c=0;c<size;c++)for(let j=0;j<4;j++){
   const u=c+delta[j];if(u<0||u>=size||j===0&&u%w===0||j===2&&c%w===0)continue;
   const q=c*4+j;mid[q]=inside[c]|inside[u];startMask[q]=label(mid[q]);
 }
 for(let c=0;c<size;c++)for(let j=0;j<4;j++){
   const q=c*4+j,u=c+delta[j];
   if(u<0||u>=size||j===0&&u%w===0||j===2&&c%w===0)continue;
   for(let k=0;k<4;k++){
     const v=c*16+k*4+j,mask=mid[q]&~mid[c*4+((k+2)%4)];
     edge[v]=label(mask);entered[v]=mask;
   }
 }
 return {size,w,x0,y0,edge,startMask,delta,entered};
}
function timetable(groups,runUntil=0){
 const first=groups[0][0].d<EPS?1:0,start=first?names(groups[0]):0;
 const end=Math.max(Math.ceil(groups.at(-1)[0].d)+2,runUntil);
 if(end>18000)return null;
 const want=new Uint16Array(end+1),deadline=new Uint8Array(end+1),target=new Float64Array(end+1);
 let prev=0;
 for(let i=first;i<groups.length;i++){
   const d=groups[i][0].d,lo=Math.max(1,Math.ceil(d-1-EPS)),hi=Math.floor(d+1+EPS);
   if(lo<=prev)return null;prev=hi;
   for(let t=lo;t<=hi;t++){want[t]=names(groups[i]);target[t]=d}
   deadline[hi]=1;
 }
 return {start,end,want,deadline,target};
}
// Feasibility prefilter, allowing at most one grid unit of absolute timing error.
// 'hit' records an early attack within a window. It must be set by the deadline.
function feasible(b,clock){
 const {size:S,startMask,edge,delta}=b,{start,end,want,deadline}=clock,Q=4*S,seen=new Int32Array(2*Q);
 let a=new Int32Array(2*Q),next=new Int32Array(2*Q),n=0;
 for(let v=0;v<Q;v++)if(startMask[v]===start)a[n++]=4*((v>>2)+delta[v%4])+v%4;
 for(let t=1;t<end;t++){
   const sound=want[t],close=deadline[t];let count=0;
   for(let k=0;k<n;k++){
     const raw=a[k],hit=raw>=Q,v=hit?raw-Q:raw,c=v>>2;
     for(let dir=0;dir<4;dir++){
       const m=edge[4*v+dir];if(m<0||m!==0&&(hit||m!==sound))continue;
       const yes=hit||m!==0;if(close&&!yes)continue;
       const u=4*(c+delta[dir])+dir+(yes&&!close?Q:0);
       if(seen[u]!==t){seen[u]=t;next[count++]=u}
     }
   }
   if(!count)return false;[a,next]=[next,a];n=count;
 }
 return true;
}
// Minimum-cost continuous walk on a fixed board. State remembers heading and
// whether the last run was only one cell. Checkpoints avoid a whole-song parent matrix.
function recover(b,clock,minRun=1){
 const {size:S,w,x0,y0,startMask,edge,delta}=b,{start,end,want,deadline,target}=clock;
 const phase=S*8,Q=phase*2,span=112,INF=1e30,pref=clock.prefer;
 let price=new Float64Array(Q),nextPrice=new Float64Array(Q),active=new Int32Array(Q),next=new Int32Array(Q),n=0;
 price.fill(INF);nextPrice.fill(INF);
 for(let c=0;c<S;c++)for(let j=0;j<4;j++)if(startMask[4*c+j]===start){const v=c*8+j*2+1;price[v]=0;active[n++]=v}
 const snapshot=()=>({v:active.slice(0,n),p:Float64Array.from(active.subarray(0,n),v=>price[v])});
 function restore(s){price.fill(INF);nextPrice.fill(INF);active.set(s.v);n=s.v.length;for(let i=0;i<n;i++)price[s.v[i]]=s.p[i]}
 function step(t,parents,at){
   let count=0;const tick=t-1,sound=want[tick],close=deadline[tick];
   for(let k=0;k<n;k++){
     const old=active[k],hit=old>=phase,v=hit?old-phase:old,c=v>>3,heading=(v>>1)&3,mature=v&1,cost=price[old];
     for(let j=0;j<4;j++){
       if(t===1&&heading!==j)continue;
       const eidx=16*c+4*heading+j,m=t===1?0:edge[eidx];if(m<0||m!==0&&(hit||m!==sound))continue;
       const yes=hit||m!==0;if(close&&!yes)continue;
       const straight=heading===j;if(!straight&&!mature&&minRun>=2)continue;
       const u=(c+delta[j])*8+j*2+(straight?1:0)+(yes&&!close?phase:0);
       const nc=cost+(straight?0:1+(mature?0:16)+(Math.abs(heading-j)===2?.35:0))+(m?7*Math.abs(tick-target[tick])+(pref&&pref[tick]&&pref[tick]!==b.entered[eidx]?70:0):0);
       if(nc<nextPrice[u]-1e-9){
         if(nextPrice[u]===INF)next[count++]=u;nextPrice[u]=nc;
         if(parents)parents[at+u]=old;
       }
     }
     price[old]=INF;
   }
   [price,nextPrice]=[nextPrice,price];[active,next]=[next,active];n=count;
 }
 const checkpoints=[snapshot()];
 for(let t=1;t<=end;t++){step(t,null,0);if(!n)return null;if(t%span===0&&t<end)checkpoints.push(snapshot())}
 let v=active[0];for(let i=1;i<n;i++)if(price[active[i]]<price[v])v=active[i];
 const cells=new Int32Array(end+1),parents=new Int32Array(span*Q);
 for(let i=checkpoints.length-1;i>=0;i--){
   const a=i*span,z=Math.min(end,a+span);restore(checkpoints[i]);
   for(let t=a+1;t<=z;t++)step(t,parents,(t-a-1)*Q);
   for(let t=z;t>a;t--){cells[t]=(v%phase)>>3;v=parents[(t-a-1)*Q+v]}
 }
 cells[0]=(v%phase)>>3;
 const path=[];for(let i=0;i<cells.length;i++){
   if(i&&i<end&&cells[i]-cells[i-1]===cells[i+1]-cells[i])continue;
   path.push(P(x0+cells[i]%w,y0+Math.floor(cells[i]/w)));
 }
 return path;
}
// Form pitch chains from the score's actual dyads, placing the most frequent
// neighbours on common seams. Also try a compact multi-row field found by
// varying pitch assignments and deleting dispensable tiles on this game's scale.
// These are board candidates only. There are no stored routes or note times.
function layouts(groups,pad){
 const pitches=[...new Set(groups.flatMap(g=>g.map(n=>n.pitch)))].sort((a,b)=>a-b);
 const present=new Set(pitches),wt=Array.from({length:8},()=>Array(8).fill(0));
 for(const g of groups)if(g.length===2){const a=g[0].pitch,b=g[1].pitch;wt[a][b]++;wt[b][a]++}
 const chains=[];while(present.size){
   const degree=a=>[...present].filter(b=>wt[a][b]).length;
   let c=[...present].sort((a,b)=>degree(a)-degree(b)||a-b)[0],chain=[];
   while(c!==undefined){chain.push(c);present.delete(c);c=[...present].filter(b=>wt[c][b]).sort((a,b)=>wt[c][b]-wt[c][a]||a-b)[0]}
   chains.push(chain);
 }
 let top=[],bottom=[];for(const chain of chains.sort((a,b)=>b.length-a.length))(top.length<=bottom.length?top:bottom).push(...chain);
 const variants=[],add=(rows)=>{const list=rows.filter(t=>pitches.includes(t[2])).map(([x,y,pitch],i)=>({id:i+1,x,y,pitch}));if(list.length)variants.push(list)};
 for(const r of [false,true])for(const off of [0,2,-2])for(const gap of new Set([2*pad+2,2*pad+1,2,1])){
   const other=r?[...bottom].reverse():bottom;
   add(top.map((p,i)=>[4*i,0,p]).concat(other.map((p,i)=>[4*i+off,4+gap,p])));
 }
 const preset=[[0,-6,6],[0,0,0],[4,0,2],[8,0,4],[12,0,6],[0,6,1],[4,6,3],[8,6,5],[12,6,7],[16,6,1],[20,6,3],[4,12,7],[8,12,4],[12,12,4],[16,12,2]];
 if(pad)add(preset.map(([x,y,t])=>[x,y+y/6*(2*pad),t]));
 add(preset);
 return variants.sort((a,b)=>a.length-b.length);
}
// Re-run the reachability check before removing any duplicate pitch. A copy
// used by one short, tight transition can be indispensable several bars later.
function prune(tiles,clock,pad){
 let kept=tiles;
 for(const t of tiles){
   if(kept.filter(q=>q.pitch===t.pitch).length<2)continue;
   const trial=kept.filter(q=>q!==t);
   if(feasible(buildField(trial,pad),clock))kept=trial;
 }
 return kept.map((t,i)=>({...t,id:i+1}));
}
function replay(base,tiles,path,cfg){
 const segs=segments(path),events=simulate(tiles,segs,cfg),report=compare(base.goal,events,routeLength(segs));
 if(report.extra.length||report.split.length||report.missing.length)return null;
 return {tiles,segs,events,report,goal:base.goal,reasons:new Map()};
}
export function sharedFieldCandidates(score,base,cfg,runUntil=0){
 const gs=groupOnsets(base.goal),pad=BODY_HALF;
 if(gs.length<12||!cfg.retrigger||!Number.isInteger(pad)||gs.some(g=>g.length>2||cfg.voices&&g.length>cfg.voices))return [];
 const clock=timetable(gs,runUntil);if(!clock)return [];
 const {first}=phraseIndex(score,gs),result=[],seen=new Set();let best=Infinity;
 for(let tiles of layouts(gs,pad)){
   if(tiles.length>best)continue;
   const key=JSON.stringify(tiles);if(seen.has(key))continue;seen.add(key);
   if(!feasible(buildField(tiles,pad),clock))continue;
   tiles=prune(tiles,clock,pad);
   const field=buildField(tiles,pad);clock.prefer=null;
   let path=recover(field,clock,2)??recover(field,clock);if(!path)continue;
   let plan=replay(base,tiles,path,cfg);if(!plan)continue;
   // Canonical earlier phrases vote for the very same tile IDs on later visits.
   // This affects tie-breaking, never the required event mask or timing window.
   const prefer=new Uint32Array(clock.end+1),roots=new Set([...first].filter((r,i)=>r!==i));
   for(let i=0;i<gs.length;i++)if(roots.has(first[i])){
     const bits=gs[first[i]].reduce((m,t)=>m|1<<(plan.report.matched.get(t.id).tile-1),0)>>>0;
     for(let t=Math.max(1,Math.ceil(gs[i][0].d-1-EPS));t<=Math.floor(gs[i][0].d+1+EPS);t++)prefer[t]=bits;
   }
   if(roots.size){
     clock.prefer=prefer;const again=recover(field,clock,2)??recover(field,clock);
     const second=again&&replay(base,tiles,again,cfg);if(second){path=again;plan=second}
   }
   const used=new Set(plan.events.map(e=>e.tile));
   if(used.size<tiles.length){plan=replay(base,tiles.filter(t=>used.has(t.id)),path,cfg);if(!plan)continue}
   result.push({name:'跨小节共用砖区',path,plan,shared:true,phrases:phraseIndex(score,gs,plan.report.matched).runs});best=plan.tiles.length;
   if(best===new Set(base.goal.map(n=>n.pitch)).size)break;
 }
 return result;
}

