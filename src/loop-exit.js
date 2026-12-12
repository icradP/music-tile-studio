import {P,EPS,START_X,BODY_SIZE,snapTile,groupOnsets} from './model-core.js';
import {cleanPath} from './route-improve.js';
function findPeriodicLoops(gs,tol=0.35){
 const key=gs.map(g=>g.map(n=>n.pitch).sort().join('+')),matches=[];
 for(let i=0;i<gs.length;i++)for(let k=2;k<=Math.min(40,Math.floor((gs.length-i)/2));k++){
   const gap0=gs[i+k][0].d-gs[i][0].d;if(gap0<15.5)continue;
   if(i>0&&key[i-1]===key[i+k-1]&&Math.abs(gs[i+k-1][0].d-gs[i-1][0].d-gap0)<=tol)continue;
   let n=k;
   while(i+n<gs.length&&key[i+n]===key[i+n-k]&&Math.abs(gs[i+n][0].d-gs[i+n-k][0].d-gap0)<=tol)n++;
   const laps=Math.floor(n/k);
   if(laps>=2){
     const gap=(gs[i+k*(laps-1)][0].d-gs[i][0].d)/(laps-1);
     matches.push({i,k,gap,laps,n:k*laps});
   }
 }
 matches.sort((a,b)=>b.n-a.n||a.k-b.k||a.i-b.i);
 return matches;
}

// A motif need not fill the entire score. Infer a cycle from matching attacks
// and intervals, then try an actual exit instead of winding another silent lap.
export function* loopExitPaths(goal,cfg,total){
 if(!cfg.retrigger)return;
 const gs=groupOnsets(goal);if(gs.length<5||gs.length>180)return;
 const matches=findPeriodicLoops(gs);
 const seen=new Set(),directions=[[1,0],[0,1],[-1,0],[0,-1]];
 const emit=p=>{
   const path=cleanPath(p),hash=JSON.stringify(path);
   if(seen.has(hash))return false;
   seen.add(hash);return path;
 };
 for(const {i,k,gap,laps} of matches.slice(0,8)){
   const period=2*Math.round(gap/2),half=period/2;if(half<8)continue;
   const step=gap/k;
   for(const lead of new Set([0,Math.min(gs[i][0].d,Math.round(step/2))])){
     const entry=Math.max(0,Math.round(gs[i][0].d-lead)),tail=total-entry-laps*period;
     if(tail<0)continue;
     for(const h of new Set([snapTile(Math.floor(half/2))||4,Math.floor(half/2),Math.ceil(half/3),Math.max(4,Math.round(step))])){
       const w=half-h;if(w<4||h<4)continue;
       // Keyhole offset=2 entry clears the corner spawn box when notes land at period - 4
       if(w>=4&&(entry===0||entry>=6)&&tail+2>=0){
         const kp=entry===0?[P(2,0)]:[P(2,-entry),P(2,0)];
         for(let j=0;j<laps;j++)kp.push(P(w,0),P(w,h),P(0,h),P(0,0));
         if(tail+2>0)kp.push(P(0,-(tail+2)));
         const out=emit(kp);if(out){yield out;if(seen.size>=40)return}
       }
       for(const exit of [3,0,2]){
         const p=[P(-entry,0),P(0,0)];for(let j=0;j<laps;j++)p.push(P(w,0),P(w,h),P(0,h),P(0,0));
         const [dx,dy]=directions[exit];p.push(P(dx*tail,dy*tail));
         const out=emit(p);if(out){yield out;if(seen.size>=40)return}
       }
     }
   }
 }
}

// Multi-ring keyhole cyclic loop planner: connects 2..4 disjoint repeating
// sections (e.g. Chorus ring + Verse ring + Reprise ring) into one continuous walk.
export function* chainedLoopPaths(goal,cfg,total){
 if(!cfg.retrigger)return;
 const gs=groupOnsets(goal);if(gs.length<10||gs.length>180)return;
 const raw=findPeriodicLoops(gs).filter(m=>{
   const period=2*Math.round(m.gap/2);
   return period>=16&&period/2>=10;
 });
 if(raw.length<2)return;

 // Dynamic programming to pick the highest-reuse chain of disjoint periodic loops
 const rings=raw.slice(0,24).map(m=>{
   const period=2*Math.round(m.gap/2),s=Math.round(gs[m.i][0].d);
   const exitD=s+m.laps*period-2;
   const lastNoteD=gs[m.i+m.n-1][0].d;
   return {...m,period,half:period/2,s,exitD,lastNoteD,quietEnd:(s+m.laps*period-lastNoteD)>=6};
 }).filter(r=>r.s>=0&&(r.s===0||r.s>=6)&&r.exitD<=total&&r.lastNoteD<=r.exitD+0.5)
   .sort((a,b)=>a.s-b.s||b.n-a.n);
 if(rings.length<2)return;

 const dp=rings.map(r=>r.n),prev=rings.map(()=>-1);
 for(let a=0;a<rings.length;a++){
   for(let b=0;b<a;b++){
     if(rings[b].i+rings[b].n>rings[a].i)continue;
     const bridge=rings[a].s-rings[b].exitD;
     const minBridge=rings[a].quietEnd?10:14;
     if(bridge>=minBridge&&dp[b]+rings[a].n>dp[a]){
       dp[a]=dp[b]+rings[a].n;prev[a]=b;
     }
   }
 }
 let bestIdx=-1;
 for(let a=0;a<rings.length;a++)if(prev[a]>=0&&(bestIdx<0||dp[a]>dp[bestIdx]))bestIdx=a;
 if(bestIdx<0)return;

 const chain=[];
 for(let cur=bestIdx;cur>=0;cur=prev[cur])chain.push(rings[cur]);
 chain.reverse();

 const chains=[chain];
 if(chain.length>2)chains.push(chain.slice(0,2));

 const seen=new Set();
 for(const ch of chains){
   const shapesList=ch.map(r=>{
     const h1=Math.max(4,snapTile(Math.floor(r.half/2)));
     const list=[[r.half-h1,h1]];
     const h2=Math.max(4,snapTile(Math.ceil(r.half/3)));
     if(h2!==h1&&r.half-h2>=6)list.push([r.half-h2,h2]);
     return list.filter(([w,h])=>w>=6&&h>=4);
   });
   if(shapesList.some(l=>!l.length))continue;

   for(let variant=0;variant<4;variant++){
     const p=[];
     let cx=0,cy=0,sx=1,sy=1,ok=true;
     const [w0,h0]=shapesList[0][variant%shapesList[0].length];
     if(ch[0].s===0)p.push(P(2,0));
     else p.push(P(2,-ch[0].s),P(2,0));
     for(let j=0;j<ch[0].laps;j++)p.push(P(cx+sx*w0,cy),P(cx+sx*w0,cy+sy*h0),P(cx,cy+sy*h0),P(cx,cy));

     for(let rIdx=1;rIdx<ch.length;rIdx++){
       const prevR=ch[rIdx-1],curR=ch[rIdx];
       const [w,h]=shapesList[rIdx][(variant>>1)%shapesList[rIdx].length];
       const B=curR.s-prevR.exitD;
       const preferSideways=(rIdx%2===0||variant>=2);
       if(preferSideways&&sy===-1&&B>=14){
         // Already inverted above previous ring: step sideways across X into adjacent quadrant
         const lx=10,ly=B-lx;
         if(ly>=4){
           p.push(P(cx-lx*sx,cy),P(cx-lx*sx,cy-ly*sy));
           cx=cx-8*sx;cy=cy-ly*sy;sx=-sx;sy=-sy;
           for(let j=0;j<curR.laps;j++)p.push(P(cx+sx*w,cy),P(cx+sx*w,cy+sy*h),P(cx,cy+sy*h),P(cx,cy));
         }else{ok=false;break}
       }else if(preferSideways&&B>=22){
         const up=B>=24?8:6,lx=10,ly=B-up-lx;
         p.push(P(cx,cy-up*sy),P(cx-lx*sx,cy-up*sy),P(cx-lx*sx,cy+(ly-up)*sy));
         cx=cx-8*sx;cy=cy+(ly-up)*sy;
         if(rIdx%2===1)sx=-sx;else sy=-sy;
         for(let j=0;j<curR.laps;j++)p.push(P(cx+sx*w,cy),P(cx+sx*w,cy+sy*h),P(cx,cy+sy*h),P(cx,cy));
       }else if(curR.quietEnd&&B>=10&&B<14&&rIdx===ch.length-1){
         // Quiet tail on next ring allows direct aligned corner bridge of length B + 2
         const Bcorner=B;
         cy=cy-Bcorner*sy;sy=-sy;
         p.push(P(cx,cy));
         for(let j=0;j<curR.laps;j++)p.push(P(cx+sx*w,cy),P(cx+sx*w,cy+sy*h),P(cx,cy+sy*h),P(cx,cy));
         // Align exit distance with keyhole convention (curR.exitD = curR.s + laps*period - 2)
         // Notice direct corner reached (cx,cy) at curR.s + laps*period (= curR.exitD + 2); adjust if last
         if(rIdx<ch.length-1){ok=false;break}
         const remDirect=total-(curR.s+curR.laps*curR.period);
         if(remDirect<0){ok=false;break}
         if(remDirect>0)p.push(P(cx-sx*remDirect,cy));
         const out=cleanPath(p),hash=JSON.stringify(out);
         if(!seen.has(hash)){seen.add(hash);yield out}
         ok=false;break;
       }else if(B>=14){
         // Universal 4-cell keyhole vertical bridge (works even when both rings end at period - 4)
         p.push(P(cx,cy-6*sy),P(cx+2*sx,cy-6*sy),P(cx+2*sx,cy-(B-2)*sy));
         cy=cy-(B-2)*sy;sy=-sy;
         for(let j=0;j<curR.laps;j++)p.push(P(cx+sx*w,cy),P(cx+sx*w,cy+sy*h),P(cx,cy+sy*h),P(cx,cy));
       }else{ok=false;break}
     }
     if(!ok)continue;
     const lastR=ch.at(-1),rem=total-lastR.exitD;
     if(rem<0)continue;
     if(rem>0){
       if(sy===-1)p.push(P(cx-sx*rem,cy));
       else p.push(P(cx,cy-sy*rem));
     }
     const out=cleanPath(p),hash=JSON.stringify(out);
     if(!seen.has(hash)){seen.add(hash);yield out}
   }
 }
}

// Evaluate a U-turn bridge [t1, t1 + gap] for evenSweeps & serpentine folding.
function bridgeScore(ds,sizes,t1,gap,running,relaxRapid=false){
 const t2=t1+gap;
 let l=0,r=ds.length;while(l<r){const m=(l+r)>>1;if(ds[m]<t1-10)l=m+1;else r=m}
 let min1=12,min2=12,near1_4=0,near2_4=0,near1_6=0,near2_6=0,onBridge=0,chordOnBridge=false,inRapid=false;
 for(let i=Math.max(0,l-2);i<ds.length&&ds[i]<=t2+10;i++){
   const d=ds[i],sz=sizes[i],d1=Math.abs(d-t1),d2=Math.abs(d-t2);
   const chordBuf=relaxRapid?3.6:4.5;
   if(running&&sz>1&&(d1<chordBuf-EPS||d2<chordBuf-EPS))return -1e9;
   if(d1<4-EPS)near1_4+=sz;
   if(d2<4-EPS)near2_4+=sz;
   if(d1<6-EPS)near1_6+=sz;
   if(d2<6-EPS)near2_6+=sz;
   if(d>=t1-2+EPS&&d<=t2+2-EPS){onBridge+=sz;if(sz>1)chordOnBridge=true}
   if(running&&i+1<ds.length&&ds[i+1]-d<6.8-EPS){
     if((t1>d-3.5+EPS&&t1<ds[i+1]+3.5-EPS)||(t2>d-3.5+EPS&&t2<ds[i+1]+3.5-EPS))inRapid=true;
   }
   min1=Math.min(min1,d1-(sz>1?2.5:0));
   min2=Math.min(min2,d2-(sz>1?2.5:0));
 }
 if(!running)return Math.min(min1,min2);
 if(gap<=12&&chordOnBridge)return -1e9;
 const rapidViol=near1_4>=2||near2_4>=2||inRapid||(gap<=12&&onBridge>=2);
 if(rapidViol&&!relaxRapid)return -1e9;
 const emptyAll=near1_6===0&&near2_6===0&&onBridge===0;
 const emptyTurns=near1_6===0&&near2_6===0;
 return Math.min(min1,min2)+(emptyAll?35:emptyTurns?18:0)-onBridge*1.5-(rapidViol?120+(near1_4+near2_4)*15:0);
}

// Fix the row count first. Quantise the cumulative turn distance, rather than
// letting a slightly short row create a large last-row overshoot.
export function* evenSweeps(goal,total,minRun,widthLimit=0,heightLimit=0,running=false){
 const gs=groupOnsets(goal),ds=gs.map(g=>g[0].d),sizes=gs.map(g=>g.length);
 const hBase=snapTile(Math.max(running?16:12,minRun));
 const hChoices=running?[...new Set([12,16,20,24].filter(g=>g>=minRun))]:[hBase];
 const counts=new Set([2,3,4,5,6,8,10,12,16]);
 if(widthLimit>8)counts.add(Math.ceil((total+hBase)/(widthLimit-8+hBase)));
 for(const rows of counts){
   if(rows<2||rows>150||heightLimit&&(rows-1)*hBase+BODY_SIZE>heightLimit)continue;
   const w=(total-(rows-1)*hBase)/rows;if(w<minRun+4||widthLimit&&w>widthLimit)continue;
   const wideSlack=Math.max(20,Math.min(64,Math.round(w*0.35)));
   for(const slack of (running?[wideSlack,6]:[0,4,wideSlack])){
     const path=[P(START_X,2)];let x=START_X,y=2,dir=1,at=0,ok=true;
     for(let r=1;r<rows;r++){
       const aim=Math.round(w*r+hBase*(r-1));let best=-Infinity,end=null,chosenH=hBase;
       for(const relaxRapid of (running?[false,true]:[false])){
         for(const hTry of hChoices){
           if(heightLimit&&y-2+hTry+(rows-1-r)*minRun+BODY_SIZE>heightLimit)continue;
           for(let s=aim-slack;s<=aim+slack;s++){
             const q=x+dir*(s-at);
             const maxOver=slack>6?Math.min(40,slack):6;
             if(s-at<minRun||total-(s+hTry)<minRun*(rows-r)||q< -maxOver||q>w+maxOver)continue;
             if(widthLimit&&(q<START_X||q>START_X+widthLimit-BODY_SIZE))continue;
             const bSc=bridgeScore(ds,sizes,s,hTry,running,relaxRapid);
             if(bSc<-1e8)continue;
             const val=bSc-.04*Math.abs(s-aim)-.05*Math.abs(q-START_X-(dir>0?w:0));
             if(val>best){best=val;end=s;chosenH=hTry}
           }
         }
         if(end!==null)break;
       }
       if(end===null){ok=false;break}
       x+=dir*(end-at);path.push(P(x,y),P(x,y+=chosenH));at=end+chosenH;dir=-dir;
     }
     if(ok&&total-at>=minRun){path.push(P(x+dir*(total-at),y));yield path}
   }
 }
}
