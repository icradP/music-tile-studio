import {BODY_HALF} from './runner.js';
// A fixed tile field is an instrument. A directed unit move is labelled with
// the pitches newly entered on that move; the score is the required label stream.
// Rest steps must have label zero. No jumping between pieces or bars.
import {EPS,P,WINDOW,snapTile,isAlignedTile,overlaps,simulate,segments,compare,routeLength,groupOnsets} from './model.js';
import {phraseIndex} from './phrase-index.js';

const names=g=>g.reduce((m,n)=>m|1<<n.pitch,0);

function buildField32(tiles){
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
 return {size,w,x0,y0,edge,startMask,delta,entered,big:false};
}

function buildField64(tiles){
 const pad=BODY_HALF,margin=3+pad,x0=Math.min(...tiles.map(t=>t.x))-margin,y0=Math.min(...tiles.map(t=>t.y))-margin;
 const w=Math.max(...tiles.map(t=>t.x+4))-x0+margin+1,h=Math.max(...tiles.map(t=>t.y+4))-y0+margin+1;
 const size=w*h,inside=new BigUint64Array(size),mid=new BigUint64Array(size*4),startMask=new Int16Array(size*4).fill(-1);
 const edge=new Int16Array(size*16).fill(-1),entered=new BigUint64Array(size*16);
 const cap=Math.min(tiles.length,62);
 for(let i=0;i<cap;i++){
   const t=tiles[i],bit=1n<<BigInt(i);
   for(let y=t.y-pad+1;y<t.y+4+pad;y++)for(let x=t.x-pad+1;x<t.x+4+pad;x++)inside[(y-y0)*w+x-x0]|=bit;
 }
 const label=ids=>{
   let bits=0,m=ids,idx=0;
   while(m){
     if(m&1n){const v=1<<tiles[idx].pitch;if(v&bits)return -1;bits|=v}
     m>>=1n;idx++;
   }
   return bits;
 };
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
 return {size,w,x0,y0,edge,startMask,delta,entered,big:true};
}

export function buildField(tiles){
 return tiles.length<=31?buildField32(tiles):buildField64(tiles);
}

function timetable(groups,runUntil=0){
 const first=groups[0][0].d<EPS?1:0,start=first?names(groups[0]):0;
 const end=Math.max(Math.ceil(groups.at(-1)[0].d)+2,runUntil);
 if(end>18000)return null;
 const ivs=[];
 for(let i=first;i<groups.length;i++){
   const d=groups[i][0].d,lo=Math.max(1,Math.ceil(d-1-EPS)),hi=Math.floor(d+1+EPS);
   if(lo>hi)return null;
   if(ivs.length&&lo<=ivs.at(-1).hi){
     const p=ivs.at(-1);
     let cut=Math.max(p.lo,Math.min(p.hi,Math.floor((p.d+d)/2)));
     if(cut+1>hi)cut=hi-1;
     if(cut<p.lo||cut>p.hi||cut+1<lo||cut+1>hi)return null;
     p.hi=cut;
     ivs.push({i,d,lo:cut+1,hi});
   }else{
     ivs.push({i,d,lo,hi});
   }
 }
 const want=new Uint16Array(end+1),deadline=new Uint8Array(end+1),target=new Float64Array(end+1),groupAt=new Int32Array(end+1).fill(-1),chordNear=new Uint8Array(end+2);
 for(const {i,d,lo,hi} of ivs){
   const mask=names(groups[i]),isChord=groups[i].length>=2;
   for(let t=lo;t<=hi;t++){want[t]=mask;target[t]=d;groupAt[t]=i}
   if(isChord){
     const cLo=Math.max(0,Math.floor(d-4)),cHi=Math.min(end+1,Math.ceil(d+4));
     for(let t=cLo;t<=cHi;t++)chordNear[t]=1;
   }
   deadline[hi]=1;
 }
 return {start,end,want,deadline,target,groupAt,chordNear,ivs};
}

function feasible(b,clock){
 const {size:S,startMask,edge,delta}=b,{start,end,want,deadline}=clock,Q=4*S,seen=new Int32Array(2*Q);
 let a=new Int32Array(2*Q),next=new Int32Array(2*Q),n=0;
 for(let v=0;v<Q;v++)if(startMask[v]===start)a[n++]=4*((v>>2)+delta[v%4])+v%4;
 if(!n)return false;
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

function traceFeasible(tiles,clock){
 const b=buildField(tiles);
 const {size:S,w,x0,y0,startMask,edge,delta}=b,{start,end,want,deadline,groupAt}=clock,Q=4*S,seen=new Int32Array(2*Q);
 let a=new Int32Array(2*Q),next=new Int32Array(2*Q),n=0;
 for(let v=0;v<Q;v++)if(startMask[v]===start)a[n++]=4*((v>>2)+delta[v%4])+v%4;
 if(!n)return {ok:false,tick:0,groupIdx:0,centers:[P(0,0)]};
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
   if(!count){
     const pts=[],uSeen=new Set();
     for(let k=0;k<n;k++){const c=((a[k]>=Q?a[k]-Q:a[k])>>2);if(!uSeen.has(c)){uSeen.add(c);pts.push(P(x0+c%w,y0+Math.floor(c/w)))}}
     return {ok:false,tick:t,groupIdx:groupAt[t],centers:pts};
   }
   [a,next]=[next,a];n=count;
 }
 return {ok:true,tick:end};
}

function recover(b,clock,minRun=1){
 const {size:S,w,x0,y0,startMask,edge,delta}=b,{start,end,want,deadline,target,chordNear}=clock;
 const phase=S*8,Q=phase*2,span=112,INF=1e30,pref=clock.prefer;
 let price=new Float64Array(Q),nextPrice=new Float64Array(Q),active=new Int32Array(Q),next=new Int32Array(Q),n=0;
 price.fill(INF);nextPrice.fill(INF);
 for(let c=0;c<S;c++)for(let j=0;j<4;j++)if(startMask[4*c+j]===start){const v=c*8+j*2+1;price[v]=0;active[n++]=v}
 if(!n)return null;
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
       const turnChordPen=!straight&&chordNear?.[tick]?((m&&(m&(m-1)))?55:28):0;
       const nc=cost+(straight?0:1+(mature?0:16)+turnChordPen+(Math.abs(heading-j)===2?.35:0))+(m?7*Math.abs(tick-target[tick])+(pref&&pref[tick]&&pref[tick]!==b.entered[eidx]?70:0):0);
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
 const variants=[],add=rows=>{const list=rows.filter(t=>pitches.includes(t[2])).map(([x,y,pitch],i)=>({id:i+1,x,y,pitch}));if(list.length)variants.push(list)};
 for(const r of [false,true])for(const off of [0,2,-2])for(const gap of new Set([2*pad+2,2*pad,2,0])){
   const other=r?[...bottom].reverse():bottom;
   add(top.map((p,i)=>[4*i,0,p]).concat(other.map((p,i)=>[4*i+off,4+gap,p])));
 }
 if(top.length+bottom.length>=4){
   const seq=[...top,...bottom],courtyard=[];
   if(seq[0]!==undefined)courtyard.push([-4,-8,seq[0]]);
   if(seq[1]!==undefined)courtyard.push([0,-8,seq[1]]);
   if(seq[2]!==undefined)courtyard.push([-4,4,seq[2]]);
   if(seq[3]!==undefined)courtyard.push([0,4,seq[3]]);
   if(seq[4]!==undefined)courtyard.push([-8,-4,seq[4]]);
   if(seq[5]!==undefined)courtyard.push([-8,0,seq[5]]);
   if(seq[6]!==undefined)courtyard.push([4,-4,seq[6]]);
   if(seq[7]!==undefined)courtyard.push([4,0,seq[7]]);
   add(courtyard);
 }
 const preset=[[0,-6,6],[0,0,0],[4,0,2],[8,0,4],[12,0,6],[0,6,1],[4,6,3],[8,6,5],[12,6,7],[16,6,1],[20,6,3],[4,12,7],[8,12,4],[12,12,4],[16,12,2]];
 if(pad)add(preset.map(([x,y,t])=>[x,y+y/6*(2*pad),t]));
 add(preset);
 return variants.sort((a,b)=>a.length-b.length);
}

function synthesizeBoard(gs,clock,seedTiles,budget,maxTiles=31){
 let tiles=seedTiles.map((t,i)=>({...t,id:i+1}));
 const maxIter=Math.max(28,maxTiles+6);
 for(let iter=0;iter<maxIter&&tiles.length<maxTiles;iter++){
   if(budget.ticks>budget.maxTicks||performance.now()>budget.deadline)return null;
   const res=traceFeasible(tiles,clock);
   budget.ticks+=res.tick+1;
   if(res.ok)return tiles;
   let gi=res.groupIdx;
   if(gi<0){gi=gs.findIndex(g=>g[0].d>=res.tick-2);if(gi<0)return null}
   const need=gs[gi].map(n=>n.pitch).sort((a,b)=>a-b);
   const candMap=new Map();
   // Extend an existing single into a chord before duplicating both notes.
   if(need.length===2)for(const t of tiles){
     const slot=need.indexOf(t.pitch);if(slot<0)continue;
     for(const [dx,dy] of [[4,0],[0,4],[-4,0],[0,-4]]){
       const p={id:tiles.length+1,pitch:need[1-slot],x:t.x+dx,y:t.y+dy};
       if(tiles.some(u=>overlaps(u,p)))continue;
       const dist=Math.min(...res.centers.map(c=>Math.abs(p.x+2-c.x)+Math.abs(p.y+2-c.y)));
       if(dist<=10)candMap.set('pair:'+p.x+','+p.y+','+p.pitch,{prop:[p],dist:dist-6});
     }
   }
   const stride=Math.max(1,Math.floor(res.centers.length/24));
   for(let idx=0;idx<res.centers.length;idx+=stride){
     const c=res.centers[idx];
     for(let dy=-8;dy<=8;dy+=2)for(let dx=-8;dx<=8;dx+=2){
       for(const horiz of (need.length===1?[true]:[true,false])){
         const bx=snapTile(c.x-2)+dx,by=snapTile(c.y-2)+dy;
         const key=bx+','+by+','+(horiz?1:0);
         if(candMap.has(key))continue;
         const prop=need.map((pitch,k)=>({id:tiles.length+1+k,x:bx+(horiz?k*4:0),y:by+(horiz?0:k*4),pitch}));
         if(prop.some(p=>tiles.some(t=>overlaps(p,t))))continue;
         candMap.set(key,{prop,dist:Math.abs(dx)+Math.abs(dy)});
       }
     }
   }
   const cands=[...candMap.values()].sort((a,b)=>a.dist-b.dist);
   let bestNext=null,bestTick=res.tick;
   for(const {prop} of cands.slice(0,28)){
     if(tiles.length+prop.length>maxTiles)continue;
     if(budget.ticks>budget.maxTicks||performance.now()>budget.deadline)break;
     const trial=[...tiles,...prop];
     const tr=traceFeasible(trial,clock);
     budget.ticks+=tr.tick+1;
     if(tr.ok)return trial;
     if(tr.tick>bestTick){bestTick=tr.tick;bestNext=trial}
   }
   if(!bestNext)return null;
   tiles=bestNext;
 }
 return null;
}

function prune(tiles,clock){
 let kept=tiles;
 for(const t of [...tiles].reverse()){
   if(kept.filter(q=>q.pitch===t.pitch).length<2)continue;
   const trial=kept.filter(q=>q!==t);
   if(feasible(buildField(trial),clock))kept=trial;
 }
 return kept.map((t,i)=>({...t,id:i+1}));
}

function replay(base,tiles,path,cfg){
 const segs=segments(path),events=simulate(tiles,segs,cfg),report=compare(base.goal,events,routeLength(segs));
 if(report.extra.length||report.split.length||report.missing.length)return null;
 return {tiles,segs,events,report,goal:base.goal,reasons:new Map()};
}

export function sharedFieldCandidates(score,base,cfg,runUntil=0,opts={}){
 const deep=!!opts.deep;
 const gs=groupOnsets(base.goal),pad=BODY_HALF;
 if(gs.length<12||!cfg.retrigger||!Number.isInteger(pad)||gs.some((g,i)=>g.length>(i===0&&g[0].d<EPS?4:2)||cfg.voices&&g.length>cfg.voices))return [];
 const clock=timetable(gs,runUntil);if(!clock)return [];
 const {first}=phraseIndex(score,gs),result=[],seen=new Set();
 const minDistinct=new Set(base.goal.map(n=>n.pitch)).size;
 let best=Infinity;

 const ivByGroup=new Map(clock.ivs?.map(o=>[o.i,o])||[]);
 function admitBoard(rawTiles,name='跨小节共用砖区'){
   if(!rawTiles||!rawTiles.every(isAlignedTile))return false;
   const key=JSON.stringify(rawTiles.map(t=>[t.x,t.y,t.pitch]));
   if(seen.has(key))return false;seen.add(key);
   if(!feasible(buildField(rawTiles),clock))return false;
   const tiles=prune(rawTiles,clock);
   if(tiles.length>best)return false;
   const field=buildField(tiles);clock.prefer=null;
   let path=recover(field,clock,2),plan=path&&replay(base,tiles,path,cfg);
   if(!plan){path=recover(field,clock,1);plan=path&&replay(base,tiles,path,cfg)}
   if(!plan)return false;
   const prefer=field.big?new BigUint64Array(clock.end+1):new Uint32Array(clock.end+1);
   const roots=new Set([...first].filter((r,i)=>r!==i));
   for(let i=0;i<gs.length;i++)if(roots.has(first[i])){
     const bits=field.big
       ?gs[first[i]].reduce((m,t)=>m|(1n<<BigInt(plan.report.matched.get(t.id).tile-1)),0n)
       :gs[first[i]].reduce((m,t)=>m|1<<(plan.report.matched.get(t.id).tile-1),0)>>>0;
     const iv=ivByGroup.get(i);
     const lo=iv?iv.lo:Math.max(1,Math.ceil(gs[i][0].d-1-EPS));
     const hi=iv?iv.hi:Math.floor(gs[i][0].d+1+EPS);
     for(let t=lo;t<=hi;t++)prefer[t]=bits;
   }
   if(roots.size){
     clock.prefer=prefer;
     for(const mr of [2,1]){
       const again=recover(field,clock,mr);
       const second=again&&replay(base,tiles,again,cfg);
       if(second){path=again;plan=second;break}
     }
   }
   const used=new Set(plan.events.map(e=>e.tile));
   if(used.size<tiles.length){
     const compactTiles=tiles.filter(t=>used.has(t.id)).map((t,i)=>({...t,id:i+1}));
     plan=replay(base,compactTiles,path,cfg);if(!plan)return false;
   }
   result.push({name,path,plan,shared:true,phrases:phraseIndex(score,gs,plan.report.matched).runs});
   best=Math.min(best,plan.tiles.length);
   return true;
 }

 const presetBoards=layouts(gs,pad);
 for(const tiles of presetBoards){
   if(tiles.length>best)continue;
   admitBoard(tiles,'跨小节共用砖区');
   if(best===minDistinct)return result;
 }

 const maxGs=deep?780:220,maxEnd=deep?14500:3400,maxBoardTiles=deep?52:34;
 if(gs.length<=maxGs&&clock.end<=maxEnd&&best>minDistinct){
   const g0=gs[0].map(n=>n.pitch).sort((a,b)=>a-b);
   const minimalSeed=g0.map((pitch,k)=>({id:k+1,x:(k%2)*4,y:Math.floor(k/2)*4,pitch}));
   const seeds=[minimalSeed];
   if(presetBoards[0])seeds.push(presetBoards[0]);
   const budget={ticks:0,maxTicks:deep?520000:260000,deadline:performance.now()+(deep?2800:1200)};
   for(const seed of seeds){
     if(budget.ticks>budget.maxTicks||performance.now()>budget.deadline)break;
     const grown=synthesizeBoard(gs,clock,seed,budget,maxBoardTiles);
     if(grown)admitBoard(grown,'紧凑八音琴盘');
     if(best===minDistinct)break;
   }
 }
 return result.sort((a,b)=>a.plan.tiles.length-b.plan.tiles.length||a.plan.segs.length-b.plan.segs.length);
}
