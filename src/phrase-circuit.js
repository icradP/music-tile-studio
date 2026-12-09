import {P,EPS,segments,routeLength} from './model.js';
import {appendPoint as point,findMotifs as matches} from './hand-route.js';
const dirs=[[1,0],[0,1],[-1,0],[0,-1]],mod4=i=>(i+4)%4;
function append(out,path){for(const p of path)point(out,p.x,p.y)}
const sig=g=>g.map(n=>n.pitch).sort().join('+');
export function phraseRecipes(gs,min,runs=matches(gs)){
 const votes=new Map();
 for(const r of runs){const k=Math.round(r.p*1e4)/1e4;if(k>min*6)votes.set(k,(votes.get(k)||0)+r.n)}
 const periods=[...votes.keys()].sort((a,b)=>votes.get(b)-votes.get(a)).slice(0,7),plans=[];
 for(const p of periods)for(const q of periods.filter(q=>q>=p)){
   const first=runs.filter(r=>Math.abs(r.p-p)<1e-4&&r.n>=4);
   for(const start of first){
     const a=gs[start.i][0].d;if(a+p>gs.at(-1)[0].d)continue;
     const valid=runs.filter(r=>gs[r.i][0].d>=a-EPS&&gs[r.i+r.n-1][0].d<a+p-10);
     const ends=q===p?[null]:valid.filter(r=>Math.abs(r.p-q)<1e-4&&r.n>=4);
     for(const cut of ends){
       const boundary=cut?gs[cut.i][0].d:Infinity;
       const picked=valid.filter(r=>Math.abs(r.p-(gs[r.i][0].d>=boundary-EPS?q:p))<1e-4&&(gs[r.i][0].d>=boundary-EPS||gs[r.i+r.n-1][0].d<boundary-EPS)).sort((a,b)=>a.i-b.i);
       const pre=picked.filter(r=>gs[r.i][0].d<boundary-EPS);if(!pre.length||!picked.length)continue;
       const last=picked.at(-1),b=gs[last.i+last.n-1][0].d;
       const preEnd=gs[pre.at(-1).i+pre.at(-1).n-1][0].d;
       // Find a genuinely quiet port for the longer second-pass excursion.
       let cutAt=null;if(cut){let best=-1;
         for(let x=Math.ceil(preEnd+2);x<=boundary-2;x+=2){
           const near=Math.min(...gs.map(g=>Math.min(Math.abs(g[0].d-x),Math.abs(g[0].d-(x+p)),Math.abs(g[0].d-(x+q)))));
           if(near>best){best=near;cutAt=x}
         }
         if(best<4)continue;
       }
       const value=picked.reduce((s,r)=>s+r.n,0);
       plans.push({a,b,p,q,cutAt,value});
     }
   }
 }
 const seen=new Set();return plans.sort((a,b)=>b.value-a.value).filter(r=>{const k=[r.a,r.b,r.p,r.q,r.cutAt].join(',');if(seen.has(k))return false;seen.add(k);return true});
}
function program(gs,r,opt,min){
 const h=opt.branch,a=Math.round(r.a)-opt.lead,b=Math.round(r.b)+opt.trail;
 const period=2*Math.round(r.p/2),extra=2*Math.round((r.q-r.p)/2),n=b-a,split=(r.cutAt??Infinity)-a;
 if(a<0||n>=period||n<min)return null;
 const A=gs.filter(g=>g[0].d>=a-EPS&&g[0].d<=b+EPS).map(g=>({t:g[0].d-a,s:sig(g)}));
 const B=gs.map(g=>{let v=g[0].d-a-r.p;if(v<split)return {t:v,s:sig(g)};v-=r.q-r.p;return v>=split?{t:v,s:sig(g)}:null}).filter(k=>k&&k.t>=-EPS&&k.t<=n+EPS);
 const un=[];
 for(const [x,y] of [[A,B],[B,A]])for(const e of x)if(!y.some(k=>Math.abs(e.t-k.t)<.001&&e.s===k.s))un.push(e.t);
 const windows=[];for(const t of un.sort((a,b)=>a-b)){
   let lo=Math.floor(t-opt.pad),hi=Math.ceil(t+opt.pad);
   const need=2*h+min+2-(hi-lo);if(need>0){lo-=Math.floor(need/2);hi+=Math.ceil(need/2)}
   lo=Math.max(0,lo);hi=Math.min(n,hi);const last=windows.at(-1);
   if(last&&lo-last[1]<min+3)last[1]=Math.max(last[1],hi);else windows.push([lo,hi]);
 }
 if(windows.some(([lo,hi])=>hi-lo<2*h+min||lo<min||n-hi<min||lo<=split&&hi>=split))return null;
 const C=period-2*h*windows.length;if(C<4*min)return null;
 const linear=sign=>{
   const path=[P(0,0)];let saved=0;
   for(const [lo,hi] of windows){const x=lo-saved,z=hi-saved-2*h;point(path,x,0);point(path,x,sign*h);point(path,z,sign*h);point(path,z,0);saved+=2*h}
   point(path,C,0);return path;
 };
 return {a,b,n,split,period,extra,C,first:linear(1),second:linear(-1),windows};
}
// A folded racecourse, with a separate return corridor on the left side.
// Its integer perimeter is exact, including short vertical connectors.
function ring(C,rows,h,gap){
 const w=Math.floor((C+(rows-2)*gap-2*(rows-1)*h)/rows),rem=(C-(rows*w-(rows-2)*gap+2*(rows-1)*h))/2;
 if(w<=gap+4||!Number.isInteger(rem))return null;
 const p=[P(0,0)];for(let r=0;r<rows;r++){const x=r%2?(r===rows-1?0:gap):(r===0?w+rem:w);point(p,x,r*h);if(r<rows-1)point(p,x,(r+1)*h)}
 point(p,0,0);return p;
}
function remap(path,guide){
 const maps=[];let cross=1,ox=0,oy=0,c=0;const seg=segments(guide);
 for(let j=0;j<seg.length;j++){
   const a=seg[j],b=seg[j+1];c+=a.len;
   const slope=b?cross*(-a.dy*b.dx+a.dx*b.dy):0;
   maps.push({c:b?c:Infinity,slope,dx:a.dx,dy:a.dy,ox,oy,cross});
   if(b){ox+=(a.dx-b.dx)*c;oy+=(a.dy-b.dy)*c;cross=-cross}
 }
 function at(x,y){const m=maps.find(z=>x<=z.c+z.slope*y+EPS);return P(m.ox+x*m.dx-m.cross*y*m.dy,m.oy+x*m.dy+m.cross*y*m.dx)}
 const out=[];
 for(const [i,a] of path.entries()){
   const p=at(a.x,a.y);point(out,p.x,p.y);const b=path[i+1];if(!b)continue;const cuts=[];
   for(const m of maps){if(!Number.isFinite(m.c))break;const l=a.x-m.c-m.slope*a.y,r=b.x-m.c-m.slope*b.y;if(l*r<0)cuts.push(l/(l-r))}
   for(const t of cuts.sort((a,b)=>a-b)){const k=at(Math.round(a.x+t*(b.x-a.x)),Math.round(a.y+t*(b.y-a.y)));point(out,k.x,k.y)}
 }
 return out;
}
function slice(path,a,b){
 const out=[];for(const s of segments(path)){
   const lo=Math.max(s.at,a),hi=Math.min(b,s.at+s.len);if(hi<=lo)continue;
   for(const d of [lo,hi])point(out,s.a.x+s.dx*(d-s.at),s.a.y+s.dy*(d-s.at));
 }
 return out;
}
function move(p,dir,l){return P(p.x+dirs[dir][0]*l,p.y+dirs[dir][1]*l)}
// Shift the entry port along the top straight. Cut the ring once and concatenate
// its two halves; both passes use exactly the same shifted transformation.
function cycleGuide(C,opt){
 const g=ring(C,opt.rows,opt.lane,opt.margin);if(!g)return null;
 const width=g[1].x,phase=Math.max(0,Math.min(width-1,Math.round((opt.phase||0)*width)));
 if(!phase)return g;
 const out=[];append(out,slice(g,phase,C));append(out,slice(g,0,phase));return out.map(q=>P(q.x-phase,q.y));
}
function coreParts(pr,opt){
 const gd=cycleGuide(pr.C,opt);if(!gd)return null;
 const a=remap(pr.first,gd),b=remap(pr.second,gd);
 if([a,b].some(v=>v.some((q,i)=>i&&q.x!==v[i-1].x&&q.y!==v[i-1].y)||routeLength(segments(v))!==pr.period))return null;
 const parts=[{at:pr.a,path:a}];
 if(pr.extra){parts.push({at:pr.a+pr.period,path:slice(b,0,pr.split)},{at:pr.a+pr.period+pr.extra+pr.split,path:slice(b,pr.split,pr.n)})}
 else parts.push({at:pr.a+pr.period,path:slice(b,0,pr.n)});
 return {parts,guide:gd};
}
function packedFan(anchor,dir,hand,entry,first,width,gap,len){
 const p=[anchor];let left=len,side=mod4(dir+hand);
 function go(k,n){if(left>0){const m=Math.min(n,left),q=move(p.at(-1),k,m);point(p,q.x,q.y);left-=m}}
 go(dir,entry);go(side,first);while(left>0){go(dir,gap);side=mod4(side+2);go(side,width)}return p;
}
function addLoop(anchor,len,s){
 const start=move(anchor,s.dir,s.spur),path=[anchor];
 point(path,start.x,start.y);
 const swing=()=>{const b=move(start,mod4(s.dir+2),s.swing);point(path,b.x,b.y);point(path,start.x,start.y)};
 for(let i=0;i<s.pre;i++)swing();
 const remain=len-2*s.spur-2*(s.pre+s.post)*s.swing;
 if(remain<=0)return null;
 const g=cycleGuide(remain,{rows:s.rows,lane:s.gap,margin:s.gap,phase:s.phase});
 if(!g)return null;
 const v=dirs[mod4(s.dir+s.hand)],n=dirs[s.dir];
 for(const q of g)point(path,start.x+q.x*v[0]+q.y*n[0],start.y+q.x*v[1]+q.y*n[1]);
 for(let i=0;i<s.post;i++)swing();
 point(path,anchor.x,anchor.y);return path;
}

export function buildCircuit(gs,recipe,shape,connect,min,end){
 const pr=program(gs,recipe,shape,min);if(!pr)return null;
 const core=coreParts(pr,shape);if(!core)return null;
 const {prefix:u,tail:v,insert:s}=connect,parts=core.parts.slice();
 let prefix=packedFan(P(0,0),u.dir,u.hand,u.entry,u.first,u.width,u.gap,pr.a).reverse();
 if(connect.pickup){prefix=pickupPath(prefix,gs,pr.a,connect.pickup);if(!prefix)return null}
 parts.push({at:0,path:prefix});
 const last=core.parts.at(-1).path.at(-1),at=pr.b+pr.period+pr.extra;
 if(end<at)return null;
 parts.push({at,path:packedFan(last,v.dir,v.hand,v.entry,v.first,v.width,v.gap,end-at)});
 if(pr.extra){
   if(!s)return null;
   const anchor=core.parts[1].path.at(-1),side=mod4(s.dir+1),a=move(anchor,side,s.shift);
   const ex=addLoop(a,pr.extra-2*Math.abs(s.shift),s);if(!ex)return null;
   const path=[];append(path,[anchor,...ex,anchor]);parts.push({at:pr.a+pr.period+pr.split,path});
 }
 const path=[];for(const p of parts.sort((x,y)=>x.at-y.at))append(path,p.path);
 if(path.some((q,i)=>i&&path[i-1].x!==q.x&&path[i-1].y!==q.y)||Math.abs(routeLength(segments(path))-end)>EPS)return null;
 return {path,parts};
}
function pickupPath(remaining,gs,cfgEnd,s){
 const start=gs[0][0].d,word=sig(gs[0]),j=s.index;
 if(start>EPS||!gs[j]||sig(gs[j])!==word)return null;
 const C=2*Math.round(gs[j][0].d/2),len=Math.round(s.cut*gs[j][0].d);
 if(len>=cfgEnd||C<16)return null;
 const g=cycleGuide(C,{rows:2,lane:s.gap,margin:8,phase:s.phase});if(!g)return null;
 const pat=[];for(let left=len;left>0;left-=C)append(pat,slice(g,0,Math.min(C,left)));
 const tail=slice(remaining,len,cfgEnd),anchor=tail[0],last=pat.at(-1),v=dirs[s.dir],n=dirs[mod4(s.dir+s.hand)],out=[];
 if(!anchor)return null;
 for(const p of pat){const x=p.x-last.x,y=p.y-last.y;point(out,anchor.x+x*v[0]+y*n[0],anchor.y+x*v[1]+y*n[1])}append(out,tail);return out;
}
