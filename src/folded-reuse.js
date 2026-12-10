// Planar stacked multi-motif 2D folded circuit generator.
// Reuses multiple disjoint repeated phrases across a long song while folding
// every prefix, shared motif, return loop, and suffix into a near-square 2D park.
import {P,segments,routeLength} from './model-core.js';
import {findOnsetMotifs,appendPoint} from './hand-route.js';

function makeQuiet(gs){
 const ds=gs.map(g=>g[0].d),chords=gs.map(g=>g.length>1);
 return d=>{
   let l=0,r=ds.length;
   while(l<r){const m=(l+r)>>1;if(ds[m]<d)l=m+1;else r=m}
   let best=Infinity;
   for(let k=Math.max(0,l-2);k<=Math.min(ds.length-1,l+1);k++){
     const v=Math.abs(ds[k]-d)-(chords[k]?1.8:0);
     if(v<best)best=v;
   }
   return best;
 };
}

function snakeAny(x0,y0,dir,L,xLo,xHi,G,s0,quietAt,minRun){
 const pts=[P(x0,y0)];let cx=x0,cy=y0,d=dir,rem=L,s=s0;
 while(rem>(d>0?xHi-cx:cx-xLo)+G+minRun){
   const hi=Math.min(d>0?xHi-cx:cx-xLo,rem-G-minRun),lo=Math.max(minRun,Math.floor(hi*0.6));
   if(hi<minRun)break;
   let best=hi,bestSc=-Infinity;
   for(let h=lo;h<=hi;h+=2){
     const sc=Math.min(quietAt(s+h),quietAt(s+h+G))*2.4-(hi-h)*0.015;
     if(sc>bestSc){bestSc=sc;best=h}
   }
   cx+=d*best;appendPoint(pts,cx,cy);cy+=G;appendPoint(pts,cx,cy);
   rem-=best+G;s+=best+G;d=-d;
 }
 cx+=d*rem;appendPoint(pts,cx,cy);
 return pts;
}

function snakeEastExit(x0,y0,L,W,G,s0,dualP,quietAt,minRun){
 const pts=[P(x0,y0)];let cx=x0,cy=y0,d=1,rem=L,s=s0;
 const q=at=>dualP?Math.min(quietAt(at),quietAt(at+dualP)):quietAt(at);
 while(true){
   if(d===1&&rem>=minRun&&cx+rem<=W+24&&rem<=W)break;
   if(d===1&&rem<2*G+3*minRun)break;
   if(d===-1&&rem<G+2*minRun)break;
   const limit=d>0?W-16-cx:cx-16,reserve=d===1?(2*G+2*minRun):(G+minRun);
   const hi=Math.min(limit,rem-reserve),lo=Math.max(minRun,Math.floor(hi*0.6));
   if(hi<minRun)break;
   let best=hi,bestSc=-Infinity;
   for(let h=lo;h<=hi;h+=2){
     const sc=Math.min(q(s+h),q(s+h+G))*2.4-(hi-h)*0.015;
     if(sc>bestSc){bestSc=sc;best=h}
   }
   cx+=d*best;appendPoint(pts,cx,cy);cy+=G;appendPoint(pts,cx,cy);
   rem-=best+G;s+=best+G;d=-d;
 }
 if(d===-1){
   const wStep=Math.max(minRun,Math.min(cx-16,Math.floor((rem-G)/2)));
   if(rem-wStep-G>=minRun){
     cx-=wStep;appendPoint(pts,cx,cy);cy+=G;appendPoint(pts,cx,cy);
     rem-=wStep+G;d=1;
   }
 }
 if(d!==1||rem<minRun)return null;
 cx+=rem;appendPoint(pts,cx,cy);
 return {pts,x:cx,y:cy};
}

function bridgeDownToZero(out,cx,cy,L,W,G,s0,quietAt,minRun){
 let x=cx,y=cy,rem=L,s=s0;
 if(x===0&&rem>=minRun&&rem<=96){appendPoint(out,0,y+rem);return y+rem}
 while(rem>W+4*G+Math.abs(x)+4*minRun){
   const dir=(W-16-x>=x-16)?1:-1,hi=dir>0?W-16-x:x-16,lo=Math.max(minRun,Math.floor(hi*0.62));
   if(hi<minRun)break;
   let best=hi,bestSc=-Infinity;
   for(let h=lo;h<=hi;h+=2){
     const sc=Math.min(quietAt(s+h),quietAt(s+h+G))*2.4-(hi-h)*0.015;
     if(sc>bestSc){bestSc=sc;best=h}
   }
   x+=dir*best;appendPoint(out,x,y);y+=G;appendPoint(out,x,y);
   rem-=best+G;s+=best+G;
 }
 for(let dySum=2*G;dySum<=rem;dySum++){
   if(((rem+x-dySum)&1)!==0)continue;
   const xDet=(rem+x-dySum)/2;
   if(xDet===x&&x>=minRun){appendPoint(out,0,y);appendPoint(out,0,y+dySum);return y+dySum}
   if(xDet>=x+minRun&&xDet>=minRun&&xDet<=W+80){
     const dy1=Math.floor(dySum/2),dy2=dySum-dy1;
     if(dy1<G||dy2<G)continue;
     appendPoint(out,xDet,y);appendPoint(out,xDet,y+dy1);appendPoint(out,0,y+dy1);appendPoint(out,0,y+dySum);
     return y+dySum;
   }
 }
 return null;
}

function buildChainPath(chain,W,G,minRun,totalLen,quietAt){
 if(!chain.length)return null;
 const path=[P(0,0)];
 let curS=0,curX=0,curY=0;
 for(let ci=0;ci<chain.length;ci++){
   const m=chain[ci];
   let y0=0;
   if(m.a>curS){
     y0=bridgeDownToZero(path,curX,curY,m.a-curS,W,G,curS,quietAt,minRun);
     if(y0===null)return null;
   }
   const mot=snakeEastExit(0,y0,m.R,m.Wm,G,m.a,m.P,quietAt,minRun);
   if(!mot)return null;
   for(const pt of mot.pts)appendPoint(path,pt.x,pt.y);

   let ix=mot.x,iy=mot.y+G,remB=m.B-G,s=m.b+G,idir=-1;
   appendPoint(path,ix,iy);
   while(true){
     const minReturn=(ix+16)+(iy-y0)+16,slack=remB-minReturn;
     if(slack<=96)break;
     if(idir===-1){
       if(ix>32){const w=ix-16;ix=16;appendPoint(path,ix,iy);iy+=G;appendPoint(path,ix,iy);remB-=w+G;s+=w+G;idir=1;continue}
       idir=1;
     }
     const maxE=Math.min(W-16-ix,Math.floor((slack-2*G-32)/2));
     if(maxE<minRun)break;
     const lo=Math.max(minRun,Math.floor(maxE*0.6));
     let best=maxE,bestSc=-Infinity;
     for(let h=lo;h<=maxE;h+=2){
       const sc=Math.min(quietAt(s+h),quietAt(s+h+G))*2.4-(maxE-h)*0.015;
       if(sc>bestSc){bestSc=sc;best=h}
     }
     ix+=best;appendPoint(path,ix,iy);iy+=G;appendPoint(path,ix,iy);remB-=best+G;s+=best+G;idir=-1;
   }
   const baseRet=ix+(iy-y0);
   if(remB<baseRet+2*Math.max(12,minRun)||((remB-baseRet)&1)!==0)return null;
   const lOut=(remB-baseRet)/2;
   appendPoint(path,-lOut,iy);appendPoint(path,-lOut,y0);appendPoint(path,0,y0);
   for(const pt of mot.pts)appendPoint(path,pt.x,pt.y);

   const remSong=totalLen-m.end2;
   const xOut=Math.max(mot.x+G,Math.min(W,Math.max(m.Wm,ix))+G),stepEast=xOut-mot.x;
   if(ci===chain.length-1&&remSong<=stepEast+(iy+G-mot.y)){
     if(remSong<minRun)return null;
     if(remSong<=stepEast){appendPoint(path,mot.x+remSong,mot.y);curS=totalLen;break}
     if(remSong-stepEast<minRun)return null;
     appendPoint(path,xOut,mot.y);appendPoint(path,xOut,mot.y+(remSong-stepEast));curS=totalLen;break;
   }
   const exitCost=stepEast+(iy+G-mot.y);
   if(remSong<exitCost)return null;
   appendPoint(path,xOut,mot.y);appendPoint(path,xOut,iy+G);
   curX=xOut;curY=iy+G;curS=m.end2+exitCost;
 }
 if(totalLen>curS){
   const rem=totalLen-curS;
   if(rem<minRun)return null;
   if(rem<=G+minRun)appendPoint(path,curX,curY+rem);
   else{
     appendPoint(path,curX,curY+G);
     for(const pt of snakeAny(curX,curY+G,-1,rem-G,16,W,G,curS+G,quietAt,minRun))appendPoint(path,pt.x,pt.y);
   }
 }
 try{
   const segs=segments(path);
   if(Math.abs(routeLength(segs)-totalLen)>1e-6)return null;
   if(segs.slice(1,-1).some(s=>s.len<minRun-1e-6))return null;
   return path;
 }catch{return null}
}

export function foldedReusePaths(gs,totalLen,minRun=8){
 if(gs.length<16||totalLen<120)return [];
 const G=Math.max(16,minRun),mr=Math.max(8,minRun);
 const quietAt=makeQuiet(gs);
 const rawMotifs=findOnsetMotifs(gs,0.35)
   .filter(m=>m.n>=4)
   .sort((a,b)=>b.n-a.n||a.i-b.i)
   .slice(0,48);
 if(!rawMotifs.length)return [];

 const idealW=Math.max(120,Math.round(Math.sqrt(totalLen*G*1.15)));
 const widths=[...new Set([Math.round(idealW*0.85),idealW,Math.round(idealW*1.25)].map(w=>Math.max(96,w)))];
 const out=[],seen=new Set();
 const add=(path,name)=>{
   if(!path)return;
   const k=JSON.stringify(path);
   if(!seen.has(k)){seen.add(k);out.push({path,name})}
 };

 for(const W of widths){
   const candidates=[];
   for(const rawM of rawMotifs){
     const P2=2*Math.round(rawM.p/2);
     for(const minGap of [8.5,5.2]){
       let i0=rawM.i,i1=rawM.i+rawM.n-1,j0=rawM.j;
       while(i0<i1){
         const g1=i0>0?gs[i0][0].d-gs[i0-1][0].d:99;
         const g2=j0>0?gs[j0][0].d-gs[j0-1][0].d:99;
         if(Math.min(g1,g2)>=minGap)break;
         i0++;j0++;
       }
       while(i1>i0){
         const j1=j0+(i1-i0);
         const g1=i1+1<gs.length?gs[i1+1][0].d-gs[i1][0].d:99;
         const g2=j1+1<gs.length?gs[j1+1][0].d-gs[j1][0].d:99;
         if(Math.min(g1,g2)>=minGap)break;
         i1--;
       }
       if(i1-i0+1<4)continue;
       const j1=j0+(i1-i0);
       const gStart=Math.min(i0>0?gs[i0][0].d-gs[i0-1][0].d:12,j0>0?gs[j0][0].d-gs[j0-1][0].d:12);
       const gEnd=Math.min(i1+1<gs.length?gs[i1+1][0].d-gs[i1][0].d:12,j1+1<gs.length?gs[j1+1][0].d-gs[j1][0].d:12);
       const mL=Math.min(5,Math.max(2,Math.floor(gStart*0.45)));
       const mR=Math.min(5,Math.max(2,Math.floor(gEnd*0.45)));
       const a=i0===0?0:Math.max(0,Math.round(gs[i0][0].d-mL)),b=Math.round(gs[i1][0].d+mR);
       if(a>0&&a<2*G+mr)continue;
       const R=b-a,B=P2-R,end2=b+P2;
       const Wm=Math.min(W,Math.max(48,B-3*G-36));
       if(Wm<48||R<3*mr||B<Wm+2*G+32||end2>totalLen-mr)continue;
       const saved=gs.slice(i0,i1+1).reduce((s,g)=>s+g.length,0);
       candidates.push({i0,i1,a,b,P:P2,R,B,Wm,end2,saved});
       break;
     }
   }
   if(!candidates.length)continue;
   candidates.sort((u,v)=>u.end2-v.end2);

   const estGap=m=>W+64+Math.ceil((m.R+m.B)/Math.max(48,W-32))*G+4*G;
   const dp=new Array(candidates.length).fill(0),prev=new Array(candidates.length).fill(-1);
   for(let i=0;i<candidates.length;i++){
     let best=candidates[i].saved,p=-1;
     for(let j=0;j<i;j++){
       if(candidates[j].end2+estGap(candidates[j])<=candidates[i].a&&dp[j]+candidates[i].saved>best){
         best=dp[j]+candidates[i].saved;p=j;
       }
     }
     dp[i]=best;prev[i]=p;
   }
   let idx=0;for(let i=1;i<candidates.length;i++)if(dp[i]>dp[idx])idx=i;
   const chain=[];while(idx>=0){chain.push(candidates[idx]);idx=prev[idx]}chain.reverse();

   add(buildChainPath(chain,W,G,mr,totalLen,quietAt),chain.length>1?'多段二维折叠复用':'二维折叠回环复用');
   if(chain.length>2){
     const top2=[...chain].sort((a,b)=>b.saved-a.saved).slice(0,2).sort((a,b)=>a.a-b.a);
     add(buildChainPath(top2,W,G,mr,totalLen,quietAt),'多段二维折叠复用');
   }
   for(const single of [...candidates].sort((a,b)=>b.saved-a.saved).slice(0,3)){
     add(buildChainPath([single],W,G,mr,totalLen,quietAt),'二维折叠回环复用');
   }
 }
 return out;
}
