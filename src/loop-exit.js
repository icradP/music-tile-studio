import {P,EPS,snapTile,groupOnsets} from './model-core.js';
import {cleanPath} from './route-improve.js';
// A motif need not fill the entire score. Infer a cycle from matching attacks
// and intervals, then try an actual exit instead of winding another silent lap.
export function* loopExitPaths(goal,cfg,total){
 if(!cfg.retrigger)return;
 const gs=groupOnsets(goal);if(gs.length<5||gs.length>180)return;
 const key=gs.map(g=>g.map(n=>n.pitch).sort().join('+')),matches=[];
 for(let i=0;i<gs.length;i++)for(let k=2;k<=Math.min(32,(gs.length-i)/2);k++){
   const gap=gs[i+k][0].d-gs[i][0].d;let n=k;
   while(i+n<gs.length&&key[i+n]===key[i+n-k]&&Math.abs(gs[i+n][0].d-gs[i+n-k][0].d-gap)<EPS)n++;
   const laps=Math.floor(n/k);if(laps>=2)matches.push({i,k,gap,laps,n:k*laps});
 }
 matches.sort((a,b)=>b.n-a.n||a.k-b.k||a.i-b.i);
 const seen=new Set(),directions=[[1,0],[0,1],[-1,0],[0,-1]];
 for(const {i,k,gap,laps} of matches.slice(0,6)){
   const period=2*Math.round(gap/2),half=period/2;if(half<9)continue;
   const step=gap/k;
   for(const lead of new Set([Math.min(gs[i][0].d,Math.round(step/2)),0])){
     const entry=Math.max(0,Math.round(gs[i][0].d-lead)),tail=total-entry-laps*period;
     if(tail<0)continue;
     for(const h of new Set([Math.floor(half/2),Math.ceil(half/3),Math.max(4,Math.round(step))])){
       const w=half-h;if(w<4||h<4)continue;
       for(const exit of [3,0,2]){
         const p=[P(-entry,0),P(0,0)];for(let j=0;j<laps;j++)p.push(P(w,0),P(w,h),P(0,h),P(0,0));
         const [dx,dy]=directions[exit];p.push(P(dx*tail,dy*tail));
         const path=cleanPath(p),hash=JSON.stringify(path);if(seen.has(hash))continue;
         seen.add(hash);yield path;if(seen.size>=32)return;
       }
     }
   }
 }
}

// Fix the row count first. Quantise the cumulative turn distance, rather than
// letting a slightly short row create a large last-row overshoot.
export function* evenSweeps(goal,total,minRun,widthLimit=0,heightLimit=0){
 const gs=groupOnsets(goal),ds=gs.map(g=>g[0].d);
 const clearance=d=>{
   let a=0,b=ds.length;while(a<b){const m=(a+b)>>1;if(ds[m]<d)a=m+1;else b=m}
   let v=8;for(let i=Math.max(0,a-2);i<Math.min(ds.length,a+2);i++)v=Math.min(v,Math.abs(ds[i]-d)-(gs[i].length>1?2:0));return v;
 };
 const h=snapTile(Math.max(12,minRun));
 const counts=new Set([2,3,4,5,6,8,10,12,16]);
 if(widthLimit>8)counts.add(Math.ceil((total+h)/(widthLimit-8+h)));
 for(const rows of counts){
   if(rows<2||rows>150||heightLimit&&(rows-1)*h+4>heightLimit)continue;
   const w=(total-(rows-1)*h)/rows;if(w<minRun+4||widthLimit&&w>widthLimit)continue;
   for(const slack of [0,4]){
     const path=[P(0,2)];let x=0,y=2,dir=1,at=0,ok=true;
     for(let r=1;r<rows;r++){
       const aim=Math.round(w*r+h*(r-1));let best=-Infinity,end=null;
       for(let s=aim-slack;s<=aim+slack;s++){
         const q=x+dir*(s-at);if(s-at<minRun||q< -6||q>w+6)continue;
         const val=Math.min(clearance(s),clearance(s+h))-.08*Math.abs(s-aim)-.1*Math.abs(q-(dir>0?w:0));
         if(val>best){best=val;end=s}
       }
       if(end===null){ok=false;break}
       x+=dir*(end-at);path.push(P(x,y),P(x,y+=h));at=end+h;dir=-dir;
     }
     if(ok&&total>at){path.push(P(x+dir*(total-at),y));yield path}
   }
 }
}
