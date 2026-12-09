import {BODY_HALF,bodyOnPlate,siteBounds} from './runner.js';
// Complete a trailing rest at running speed. The original tip may still touch
// its last brick; leaving is safe, re-entering it is not.
import {P,EPS,segments,routeLength} from './model-core.js';
import {cleanPath} from './route-improve.js';
const DIR=[[1,0],[0,1],[-1,0],[0,-1]];
export function quietTail(path,tiles,cfg,distance,minRun){
 const ss=segments(path),left=distance-routeLength(ss);
 if(left<=EPS)return path;if(!ss.length||!Number.isSafeInteger(left))return null;
 const pad=BODY_HALF,tip=path.at(-1),last=ss.at(-1);
 const bounds=siteBounds(path,tiles),box=[bounds.x,bounds.X,bounds.y,bounds.Y];
 function clearance(a,k,from){
   let d=left;for(const t of tiles){const along=k%2?a.y:a.x,cross=k%2?a.x:a.y,x=k%2?t.y:t.x,y=k%2?t.x:t.y;
     if(cross<=y-pad||cross>=y+4+pad)continue;
     const s=k<2?x-pad-along:along-(x+4+pad);
     if(s>0)d=Math.min(d,Math.floor(s));
     else if(s===0&&!bodyOnPlate(a.x-DIR[from][0]*.5,a.y-DIR[from][1]*.5,t))return 0;
   }return d;
 }
 const dir=DIR.findIndex(([x,y])=>x===last.dx&&y===last.dy),initial={p:tip,dir,run:last.len,remaining:left,legs:[],box};
 let frontier=[initial],best=null;const area=b=>(b[1]-b[0])*(b[3]-b[2]);
 const rank=s=>(area(s.box)-area(box))/Math.max(16,area(box))+s.legs.length*.015+(s.legs.length&&s.first!==dir?.01:0);
 for(let depth=0;depth<8&&frontier.length;depth++){
   const next=[];for(const state of frontier)for(let k=0;k<4;k++){
     if(depth&&k===state.dir||k!==state.dir&&state.run<minRun)continue;
     const a=state.p,[dx,dy]=DIR[k],allowed=Math.min(clearance(a,k,state.dir),state.remaining);
     const boundary=Math.floor([box[1]-a.x,box[3]-a.y,a.x-box[0],a.y-box[2]][k]-BODY_HALF+EPS);
     for(const n of new Set([allowed,Math.min(allowed,boundary),Math.min(allowed,Math.ceil(state.remaining/2)),minRun])){
       if(n<=0||n>allowed||n!==state.remaining&&n<minRun)continue;
       const p=P(a.x+dx*n,a.y+dy*n),b=state.box;
       const s={p,dir:k,first:depth?state.first:k,run:n,remaining:state.remaining-n,legs:[...state.legs,p],box:[Math.min(b[0],p.x-BODY_HALF),Math.max(b[1],p.x+BODY_HALF),Math.min(b[2],p.y-BODY_HALF),Math.max(b[3],p.y+BODY_HALF)]};
       if(!s.remaining){if(!best||rank(s)<rank(best))best=s}
       else if(!best||rank(s)<rank(best))next.push(s);
     }
   }
   next.sort((a,b)=>rank(a)-rank(b)||a.remaining-b.remaining);
   const seen=new Set();frontier=next.filter(s=>{const k=[s.p.x,s.p.y,s.dir,s.remaining].join(',');if(seen.has(k))return false;seen.add(k);return true}).slice(0,12);
 }
 return best?cleanPath([...path,...best.legs]):null;
}
