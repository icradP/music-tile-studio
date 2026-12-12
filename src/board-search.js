import {alignedTurn} from './timing.js';
import {BODY_HALF} from './runner.js';
// Known layout + arbitrary walk mask: product of integer position and score progress.
// Unit moves consume time even during rests. Fresh entries can occur between lattice
// points with a fractional trigger width. History is retained only while it matters.
import {EPS,targets,groupOnsets,compare,simulate,overlaps,P} from './model-core.js';
import {compileLand,rasterizeRegion} from './land.js';
import {cleanPath,checkedPlan} from './route-improve.js';
const dirs=[[1,0,'D'],[0,1,'S'],[-1,0,'A'],[0,-1,'W']];
export function searchBoard(score,cfg,{region,tiles,start,end,distance,heading=null,tolerance=1,budget=350000,minRun=1,maxTurns=Infinity}){
 const m=compileLand(region.rows?region:rasterizeRegion(region)),goal=targets(score,cfg),gs=groupOnsets(goal);
 if(!Array.isArray(tiles)||new Set(tiles.map(t=>t.id)).size!==tiles.length||tiles.some((t,i)=>!Number.isInteger(t.id)||!Number.isInteger(t.pitch)||t.pitch<0||t.pitch>7||!m.tile(t)||tiles.slice(i+1).some(b=>overlaps(t,b))))throw Error('锁定砖非法、重叠或落在禁摆区域');
 if(!Number.isInteger(distance)||distance<0||distance>18000||!Number.isSafeInteger(budget)||budget<1||!Number.isFinite(tolerance)||tolerance<0||tolerance>1.5||!Number.isSafeInteger(minRun)||minRun<1||!(maxTurns===Infinity||Number.isSafeInteger(maxTurns)&&maxTurns>=0)||heading!==null&&!dirs.some(d=>d[2]===heading))throw Error('无效的时间或操作限制');
 const failed=(status,reason)=>({feasible:false,status,reason,path:[],plan:{goal,tiles,segs:[],events:[],report:compare(goal,[]),reasons:new Map()}});
 const begin=m.index(start.x,start.y),finish=m.index(end.x,end.y);if(!m.walk[begin]||!m.walk[finish])return failed('infeasible','起点或终点放不下 2×2 人物');
 // Reverse BFS lower bound on distance to the endpoint (also detects separate components).
 const n=m.walk.length,back=new Int32Array(n).fill(-1),queue=new Int32Array(n);back[finish]=0;queue[0]=finish;let last=1;
 const neighbours=(c,fn)=>{const x=c%m.w,y=Math.floor(c/m.w);for(let k=0;k<4;k++){const u=x+dirs[k][0],v=y+dirs[k][1],j=v*m.w+u;if(u>=0&&u<m.w&&v>=0&&v<m.h&&m.walk[j])fn(j,k)}};
 for(let q=0;q<last;q++){const c=queue[q];neighbours(c,j=>{if(back[j]<0){back[j]=1+back[c];queue[last++]=j}})}
 if(back[begin]<0||back[begin]>distance||(distance-back[begin])%2)return failed('infeasible','给定路程内无法到达终点');
 // All plate boundaries and vertices are integral. On an open unit edge
 // the covered tiles are exactly the union of its strictly covered endpoints.
 const pad=BODY_HALF,foot=Array.from({length:n},()=>[]),edges=new Map();
 for(const [i,t] of tiles.entries())for(let y=Math.max(m.origin.y,t.y-pad+1);y<Math.min(m.origin.y+m.h,t.y+4+pad);y++)
   for(let x=Math.max(m.origin.x,t.x-pad+1);x<Math.min(m.origin.x+m.w,t.x+4+pad);x++)foot[m.index(x,y)].push(i);
 function occupied(c,j){const key=Math.min(c,j)*n+Math.max(c,j);
   if(!edges.has(key))edges.set(key,[...new Set([...foot[c],...foot[j]])].sort((a,b)=>tiles[a].id-tiles[b].id));
   return edges.get(key);
 }
 function entering(s,j){
   const last=s.prev?occupied(s.prev.c,s.c):[];
   return occupied(s.c,j).filter(i=>!last.includes(i)).map(i=>({i,f:0}));
 }
 const sound=g=>g.map(n=>n.pitch).sort((a,b)=>a-b).join(','),symbols=gs.map(sound),history=!cfg.retrigger||cfg.cooldown>0;
 function advance(list,t,at,saved){
   let mem=saved,err=0,peak=0;
   for(let j=0;j<list.length;){
     const d=t+list[j].f,p=[];let emitted=0;
     do{const i=list[j++].i,old=mem?.get(i);if(old!==undefined&&(!cfg.retrigger||(d-old)*1000/cfg.speed+EPS<cfg.cooldown))continue;
       if(cfg.voices&&emitted>=cfg.voices)continue;emitted++;p.push(tiles[i].pitch);
       if(history){if(mem===saved)mem=new Map(saved);mem.set(i,d)}
     }while(j<list.length&&Math.abs(t+list[j].f-d)<=EPS);
     if(!p.length)continue;
     if(at>=gs.length||p.sort((a,b)=>a-b).join(',')!==symbols[at]||Math.abs(gs[at][0].d-d)>tolerance+EPS)return null;
     const deviation=Math.abs(gs[at][0].d-d);err+=deviation*gs[at].length;peak=Math.max(peak,deviation);at++;
   }
   return {at,mem,err,peak};
 }
 const axes=dirs.map(([dx,dy])=>({dx,dy}));
 const init={at:0,err:0,peak:0,singles:0,mem:history?new Map():null};
 let layer=[{...init,c:begin,dir:-1,run:minRun,turns:0,prev:null}],visits=0;
 for(let t=0;t<distance;t++){const next=new Map();
   for(const s of layer){if(++visits>budget)return failed('unknown','搜索预算用尽');
     neighbours(s.c,(j,k)=>{
       const remaining=distance-t-1;if(back[j]<0||back[j]>remaining||(!t&&heading&&heading!==dirs[k][2]))return;
       const change=s.dir!==-1&&k!==s.dir,turns=s.turns+Number(change);if(change&&s.run<minRun||turns>maxTurns)return;
       let singles=s.singles;
       if(change&&cfg.speed>8.5){
         const before=occupied(s.prev.c,s.c),after=occupied(s.c,j);
         const i=before[0]??after[0];
         if(i!==undefined){
           if(before.length>1||after.length>1||after.length&&after[0]!==i)return;
           const p=P(s.c%m.w+m.origin.x,Math.floor(s.c/m.w)+m.origin.y);
           if(!alignedTurn(p,axes[s.dir],axes[k],tiles[i]))return;
           singles++;
         }
       }
       const v=advance(entering(s,j),t,s.at,s.mem);if(!v||v.at<gs.length&&t+1>gs[v.at][0].d+tolerance+EPS)return;
       const run=change?1:Math.min(minRun,s.run+1),err=s.err+v.err;
       const stamp=history?[...v.mem].filter(([,d])=>!cfg.retrigger||(t+1-d)*1000/cfg.speed<cfg.cooldown).sort((a,b)=>a[0]-b[0]).map(([i,d])=>cfg.retrigger?i+'@'+d:i).join(','):'';
       const peak=Math.max(s.peak,v.peak),key=[j,v.at,k,run,stamp].join('/'),front=next.get(key)||[];
       // A more accurate state with more turns may hit a later turn cap.
       // Retain nondominated histories for the same position and music state.
       if(front.some(q=>q.peak<=peak+EPS&&q.err<=err+EPS&&q.turns<=turns&&q.singles<=singles))return;
       const keep=front.filter(q=>!(peak<=q.peak+EPS&&err<=q.err+EPS&&turns<=q.turns&&singles<=q.singles));
       keep.push({c:j,at:v.at,dir:k,run,turns,singles,err,peak,mem:v.mem,prev:s});next.set(key,keep);
     });
   }
   layer=[...next.values()].flat();if(!layer.length)return failed('infeasible','在给定场地、砖位和路程下没有匹配的跑法');
 }
 const best=layer.filter(s=>s.c===finish&&s.at===gs.length).sort((a,b)=>a.singles-b.singles||a.peak-b.peak||a.err-b.err||a.turns-b.turns)[0];
 if(!best)return failed('infeasible','无法同时匹配全谱与指定终点');
 const points=[];for(let s=best;s;s=s.prev)points.push(P(s.c%m.w+m.origin.x,Math.floor(s.c/m.w)+m.origin.y));
 const path=cleanPath(points.reverse()),plan=checkedPlan(goal,path,tiles,cfg);
 if(!plan||!m.legalPath(path))return failed('unknown','候选未通过独立回放');
 return {feasible:true,status:'feasible',path,plan,expanded:visits};
}
