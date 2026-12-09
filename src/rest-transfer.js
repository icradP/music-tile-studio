import {BODY_HALF} from './runner.js';
// Join separated phrase arms during a written rest, still running at the original
// speed. A shuttle may spend surplus distance only on a checked, empty straight.
import {P,segments,routeLength} from './model.js';
import {appendPoint as point,arrangeOnRoute} from './hand-route.js';
const D=[[1,0],[0,1],[-1,0],[0,-1]],key=(x,y)=>100000*x+y;
export function footprintMask(tiles,paths=[],pad=BODY_HALF){
 const solid=new Set(),past=new Set();
 for(const t of tiles)for(let x=Math.floor(t.x-pad)+1;x<t.x+4+pad;x++)for(let y=Math.floor(t.y-pad)+1;y<t.y+4+pad;y++)solid.add(key(x,y));
 for(const p of paths)for(const s of segments(p))for(let k=0;k<=s.len;k++)past.add(key(s.a.x+k*s.dx,s.a.y+k*s.dy));
 return {solid,past};
}
function clear(a,b,solid){
 const dx=Math.sign(b.x-a.x),dy=Math.sign(b.y-a.y),n=Math.abs(b.x-a.x)+Math.abs(b.y-a.y);
 if(dx&&dy)return false;for(let t=0;t<=n;t++)if(solid.has(key(a.x+t*dx,a.y+t*dy)))return false;return true;
}
export function clearTransfer(a,b,budget,min,solid){
 const distance=Math.abs(a.x-b.x)+Math.abs(a.y-b.y);if(distance>budget||(budget-distance)%2)return null;
 const segClear=new Map();const ok=(a,b)=>{const k=[a.x,a.y,b.x,b.y].join('/');if(!segClear.has(k))segClear.set(k,clear(a,b,solid));return segClear.get(k)};
 let best=null;
 function offer(points){
   const p=[];for(const v of points)point(p,v.x,v.y);
   const ss=segments(p),l=routeLength(ss);if(!ss.length||l>budget||ss.some(s=>s.len<min||!ok(s.a,s.b)))return;
   const slack=(budget-l)/2;if(!Number.isInteger(slack)||slack>0&&slack<min)return;
   const at=ss.reduce((i,s,j)=>s.len>ss[i].len?j:i,0),n=slack?Math.ceil(slack/ss[at].len):0;
   if(n&&Math.floor(slack/n)<min)return;
   const count=ss.length+2*n;if(best&&best.count<=count)return;
   const out=[p[0]];
   for(const [i,s] of ss.entries()){point(out,s.b.x,s.b.y);if(i===at&&n){let left=slack;for(let j=0;j<n;j++){const r=Math.floor(left/(n-j));point(out,s.b.x-r*s.dx,s.b.y-r*s.dy);point(out,s.b.x,s.b.y);left-=r}}}
   best={path:out,count};
 }
 const join=(s,e,pre=[],post=[])=>{
  offer([a,...pre,P(s.x,e.y),...post,b]);offer([a,...pre,P(e.x,s.y),...post,b]);
 };
 join(a,b);
 const lenSet=[min,min+2,2*min,3*min,4*min,6*min,8*min,12*min];
 for(const len of lenSet)for(const [x,y] of D){
   const p=P(a.x+x*len,a.y+y*len);if(!ok(a,p))continue;join(p,b,[p]);
   for(const tail of [min,2*min,4*min,8*min])for(const [xx,yy] of D){
     const q=P(b.x+xx*tail,b.y+yy*tail);if(len+tail+Math.abs(q.x-p.x)+Math.abs(q.y-p.y)>budget||!ok(q,b))continue;join(p,q,[p],[q]);
   }
 }
 return best?.path??null;
}
export function activeArm(anchor,L,opt){
 const p=[anchor];let left=L,dir=opt.dir,side=opt.side;
 const go=(v,l)=>{const k=Math.min(l,left),a=p.at(-1);point(p,a.x+D[v][0]*k,a.y+D[v][1]*k);left-=k};
 go(dir,opt.first);while(left>0){go(side,opt.gap);go((dir+2)%4,opt.width);dir=(dir+2)%4}return p;
}
export function connectRestPhrase(base,cfg,built,s,min,gapIndex=3){
 const p=built.parts[gapIndex];if(!p)return null;const L=routeLength(segments(p.path)),anchor=p.path[0],other=built.parts.filter(q=>q!==p);
 const hits=base.goal.filter(t=>t.d>=p.at&&t.d<p.at+L);if(!hits.length)return null;
 const A=Math.floor(hits[0].d)-p.at-s.lead,B=Math.ceil(hits.at(-1).d)-p.at+s.trail;
 if(A<=0||B>=L||B<=A)return null;
 const arm=activeArm(P(anchor.x+s.dx,anchor.y+s.dy),B-A,s.arm);
 const local=arrangeOnRoute({goal:hits.map(t=>({...t,d:t.d-p.at-A}))},arm,cfg);
 const segs=other.flatMap(q=>segments(q.path).map(t=>({...t,at:q.at+t.at})));
 const fixed=local&&arrangeOnRoute({goal:base.goal.filter(t=>t.d<p.at||t.d>=p.at+L)},{segs},cfg);
 if(!fixed)return null;
 const solid=footprintMask([...fixed.tiles,...local.tiles],[],BODY_HALF).solid,start=arm[0],end=arm.at(-1);
 const pre=clearTransfer(anchor,start,A,min,solid),post=pre&&clearTransfer(end,anchor,L-B,min,solid);if(!post)return null;
 const path=[];for(const part of built.parts)for(const v of part===p?[...pre,...arm,...post]:part.path)point(path,v.x,v.y);return path;
}
