// Planar stacked multi-motif 2D folded circuit generator.
// Reuses multiple disjoint repeated phrases across a long song while folding
// every prefix, shared motif, return loop, and suffix into a near-square 2D park.
import {P,snapTile,segments,routeLength} from './model-core.js';
import {findOnsetMotifs,appendPoint} from './hand-route.js';

function makeQuiet(gs,running=true,phase=null){
 const ds=gs.map(g=>g[0].d),sizes=gs.map(g=>g.length);
 return d=>{
   let l=0,r=ds.length;
   while(l<r){const m=(l+r)>>1;if(ds[m]<d)l=m+1;else r=m}
   let best=Infinity,nearBurst=0,near6=0,inRapid=false;
   // Moving the start by one cell affects every bend in this circuit.
   // Check where the six-cell contact lies, not only the next attack.
   if(phase!==null){
     let room=12,single=false;
     for(let k=Math.max(0,l-5);k<=Math.min(ds.length-1,l+2);k++){
       const attack=2*Math.round((ds[k]+phase-1)/2)+1;
       const delta=d-attack,dist=Math.abs(delta-3);
       if(dist<4){
         if(dist!==0||sizes[k]>1||single)return -100;
         single=true;
       }
       if(sizes[k]>1&&Math.abs(delta)<3.5)return -100;
       room=Math.min(room,dist-3);
     }
     return single?0:room+4;
   }
   for(let k=Math.max(0,l-3);k<=Math.min(ds.length-1,l+2);k++){
     const dist=Math.abs(ds[k]-d);
     if(running&&sizes[k]>=2&&dist<3.8-1e-6)return -100+dist;
     if(running&&dist<2.5-1e-6)nearBurst+=sizes[k];
     if(running&&dist<6-1e-6)near6+=sizes[k];
     if(running&&k+1<ds.length&&ds[k+1]-ds[k]<6.8-1e-6&&d>ds[k]-3.5+1e-6&&d<ds[k+1]+3.5-1e-6)inRapid=true;
     const v=dist-(sizes[k]>=2?2.2:0);
     if(v<best)best=v;
   }
   if(running&&(nearBurst>=2||inRapid))return -50;
   return Math.max(0,best)+(running&&near6===0?6:0);
 };
}

function snakeAny(x0,y0,dir,L,xLo,xHi,G,s0,quietAt,minRun){
 const pts=[P(x0,y0)];let cx=x0,cy=y0,d=dir,rem=L,s=s0;
 while(rem>(d>0?xHi-cx:cx-xLo)+G+minRun){
   const hi=Math.min(d>0?xHi-cx:cx-xLo,rem-G-minRun),lo=Math.max(minRun,Math.floor(hi*0.6));
   if(hi<minRun)break;
   let best=null,bestSc=-Infinity;
   for(let h=lo+(lo&1);h<=hi;h+=2){
     const q1=quietAt(s+h),q2=quietAt(s+h+G);
     if(q1<0||q2<0)continue;
     const sc=Math.min(q1,q2)*2.4-(hi-h)*0.015;
     if(sc>bestSc){bestSc=sc;best=h}
   }
   if(best===null)return null;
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
   let best=null,bestSc=-Infinity;
   for(let h=lo+(lo&1);h<=hi;h+=2){
     const q1=q(s+h),q2=q(s+h+G);
     if(q1<0||q2<0)continue;
     const sc=Math.min(q1,q2)*2.4-(hi-h)*0.015;
     if(sc>bestSc){bestSc=sc;best=h}
   }
   if(best===null)return null;
   cx+=d*best;appendPoint(pts,cx,cy);cy+=G;appendPoint(pts,cx,cy);
   rem-=best+G;s+=best+G;d=-d;
 }
 if(d===-1){
   const wMax=Math.min(cx-16,rem-G-minRun),wLo=Math.max(minRun,Math.floor((rem-G)*0.35));
   let chosen=null,bestSc=-Infinity;
   for(let wStep=wLo+(wLo&1);wStep<=wMax;wStep+=2){
     const q1=q(s+wStep),q2=q(s+wStep+G);
     if(q1<0||q2<0)continue;
     const sc=Math.min(q1,q2);
     if(sc>bestSc){bestSc=sc;chosen=wStep}
   }
   if(chosen!==null){
     cx-=chosen;appendPoint(pts,cx,cy);cy+=G;appendPoint(pts,cx,cy);
     rem-=chosen+G;d=1;
   }
 }
 if(d!==1||rem<minRun)return null;
 cx+=rem;appendPoint(pts,cx,cy);
 return {pts,x:cx,y:cy};
}

function bridgeDownToZero(out,cx,cy,L,W,G,s0,quietAt,minRun){
 let x=cx,y=cy,rem=L,s=s0;
 if(x===0&&rem>=minRun&&rem<=96){
   if(quietAt(s+rem)<0)return null;
   appendPoint(out,0,y+rem);return y+rem;
 }
 while(rem>W+4*G+Math.abs(x)+4*minRun){
   const dir=(W-16-x>=x-16)?1:-1,hi=dir>0?W-16-x:x-16,lo=Math.max(minRun,Math.floor(hi*0.55));
   if(hi<minRun)break;
   let best=null,bestSc=-Infinity;
   for(let h=lo+(lo&1);h<=hi;h+=2){
     const q1=quietAt(s+h),q2=quietAt(s+h+G);
     if(q1<0||q2<0)continue;
     const sc=Math.min(q1,q2)*2.4-(hi-h)*0.015;
     if(sc>bestSc){bestSc=sc;best=h}
   }
   if(best===null)break;
   x+=dir*best;appendPoint(out,x,y);y+=G;appendPoint(out,x,y);
   rem-=best+G;s+=best+G;
 }
 for(let dySum=2*G;dySum<=rem;dySum+=2){
   if(((rem+x-dySum)&1)!==0)continue;
   const xDet=(rem+x-dySum)/2;
   if((xDet&1)!==0)continue;
   if(xDet===x&&x>=minRun){
     if(quietAt(s+x)<0||quietAt(s+x+dySum)<0)continue;
     appendPoint(out,0,y);appendPoint(out,0,y+dySum);return y+dySum;
   }
   if(xDet>=x+minRun&&xDet>=minRun&&xDet<=W+80){
     const halfDy=snapTile(Math.floor(dySum/2));
     for(let shift=0;shift<=Math.min(12,halfDy-G);shift+=2){
       for(const sgn of (shift?[1,-1]:[1])){
         const dy1=halfDy+sgn*shift,dy2=dySum-dy1;
         if(dy1<G||dy2<G)continue;
         const t1=s+(xDet-x),t2=t1+dy1,t3=t2+xDet,t4=t3+dy2;
         if(quietAt(t1)<0||quietAt(t2)<0||quietAt(t3)<0||quietAt(t4)<0)continue;
         appendPoint(out,xDet,y);appendPoint(out,xDet,y+dy1);appendPoint(out,0,y+dy1);appendPoint(out,0,y+dySum);
         return y+dySum;
       }
     }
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

   if(quietAt(m.b)<0||quietAt(m.b+G)<0||quietAt(m.end2)<0)return null;
   let ix=mot.x,iy=mot.y+G,remB=m.B-G,s=m.b+G,idir=-1;
   appendPoint(path,ix,iy);
   while(true){
     const minReturn=(ix+16)+(iy-y0)+16,slack=remB-minReturn;
     if(slack<=96)break;
     if(idir===-1){
       if(ix>32){
         let chosenW=null,bestWSc=-Infinity;
         for(let targetX=16;targetX<=Math.min(36,ix-minRun);targetX+=2){
           const w=ix-targetX;
           if(quietAt(s+w)<0||quietAt(s+w+G)<0)continue;
           const sc=Math.min(quietAt(s+w),quietAt(s+w+G));
           if(sc>bestWSc){bestWSc=sc;chosenW=w}
         }
         if(chosenW!==null){
           ix-=chosenW;appendPoint(path,ix,iy);iy+=G;appendPoint(path,ix,iy);remB-=chosenW+G;s+=chosenW+G;idir=1;continue;
         }
       }
       idir=1;
     }
     const maxE=Math.min(W-16-ix,Math.floor((slack-2*G-32)/2));
     if(maxE<minRun)break;
     const lo=Math.max(minRun,Math.floor(maxE*0.6));
     let best=null,bestSc=-Infinity;
     for(let h=lo+(lo&1);h<=maxE;h+=2){
       const q1=quietAt(s+h),q2=quietAt(s+h+G);
       if(q1<0||q2<0)continue;
       const sc=Math.min(q1,q2)*2.4-(maxE-h)*0.015;
       if(sc>bestSc){bestSc=sc;best=h}
     }
     if(best===null)break;
     ix+=best;appendPoint(path,ix,iy);iy+=G;appendPoint(path,ix,iy);remB-=best+G;s+=best+G;idir=-1;
   }
   // Find a quiet return rectangle (-lOut, iy + extraDy) -> (-lOut, y0) -> (0, y0)
   let placedReturn=false;
   for(let extraDy=0;extraDy<=Math.min(32,Math.floor((remB-ix-(iy-y0))/2));extraDy+=2){
     if(extraDy>0&&extraDy<minRun)continue;
     const iy2=iy+extraDy,remB2=remB-extraDy,s2=s+extraDy;
     if(extraDy>0&&(quietAt(s)<0||quietAt(s2)<0))continue;
     const baseRet=ix+(iy2-y0);
     if(remB2<baseRet+2*Math.max(12,minRun)||((remB2-baseRet)&1)!==0)continue;
     const lOut=(remB2-baseRet)/2;
     const tCorner1=s2+(ix+lOut),tCorner2=tCorner1+(iy2-y0),tCorner3=tCorner2+lOut;
     if(quietAt(tCorner1)<0||quietAt(tCorner2)<0||quietAt(tCorner3)<0)continue;
     if(extraDy>0)appendPoint(path,ix,iy2);
     appendPoint(path,-lOut,iy2);appendPoint(path,-lOut,y0);appendPoint(path,0,y0);
     iy=iy2;placedReturn=true;break;
   }
   if(!placedReturn)return null;
   for(const pt of mot.pts)appendPoint(path,pt.x,pt.y);

   const remSong=totalLen-m.end2;
   const minXOut=Math.max(mot.x+G,Math.min(W,Math.max(m.Wm,ix))+G);
   let chosenOut=null;
   for(let xOut=minXOut;xOut<=minXOut+24;xOut+=2){
     const stepEast=xOut-mot.x;
     if(ci===chain.length-1&&remSong<=stepEast+(iy+G-mot.y)){
       if(remSong<minRun)break;
       if(remSong<=stepEast){chosenOut={xOut:mot.x+remSong,done:'east'};break}
       if(remSong-stepEast<minRun)continue;
       if(quietAt(m.end2+stepEast)<0)continue;
       chosenOut={xOut,done:'down'};break;
     }
     const exitCost=stepEast+(iy+G-mot.y);
     if(remSong<exitCost)continue;
     if(quietAt(m.end2+stepEast)<0||quietAt(m.end2+exitCost)<0)continue;
     chosenOut={xOut,exitCost,done:false};break;
   }
   if(!chosenOut)return null;
   if(chosenOut.done==='east'){appendPoint(path,chosenOut.xOut,mot.y);curS=totalLen;break}
   if(chosenOut.done==='down'){
     const stepEast=chosenOut.xOut-mot.x;
     appendPoint(path,chosenOut.xOut,mot.y);appendPoint(path,chosenOut.xOut,mot.y+(remSong-stepEast));curS=totalLen;break;
   }
   appendPoint(path,chosenOut.xOut,mot.y);appendPoint(path,chosenOut.xOut,iy+G);
   curX=chosenOut.xOut;curY=iy+G;curS=m.end2+chosenOut.exitCost;
 }
 if(totalLen>curS){
   const rem=totalLen-curS;
   if(rem<minRun)return null;
   if(rem<=G+minRun)appendPoint(path,curX,curY+rem);
   else{
     let gTail=null;
     for(let gTry=G;gTry<=Math.min(G+16,rem-minRun);gTry+=2){
       if(quietAt(curS+gTry)>=0){gTail=gTry;break}
     }
     if(gTail===null)return null;
     appendPoint(path,curX,curY+gTail);
     const tailPts=snakeAny(curX,curY+gTail,-1,rem-gTail,16,W,G,curS+gTail,quietAt,minRun);
     if(!tailPts)return null;
     for(const pt of tailPts)appendPoint(path,pt.x,pt.y);
   }
 }
 try{
   const segs=segments(path);
   if(Math.abs(routeLength(segs)-totalLen)>1e-6)return null;
   if(segs.slice(1,-1).some(s=>s.len<minRun-1e-6))return null;
   return path;
 }catch{return null}
}

export function foldedReusePaths(gs,totalLen,minRun=8,running=true,phase=null){
 if(gs.length<16||totalLen<120)return [];
 const evenTotal=totalLen+(totalLen&1);
 const mr=snapTile(Math.max(8,minRun));
 const quietAt=makeQuiet(gs,running,phase);
 const rawMotifs=findOnsetMotifs(gs,0.35)
   .filter(m=>m.n>=4)
   .sort((a,b)=>b.n-a.n||a.i-b.i)
   .slice(0,48);
 if(!rawMotifs.length)return [];

 const baseG=snapTile(Math.max(16,minRun));
 const idealW=Math.max(120,Math.round(Math.sqrt(evenTotal*baseG*1.15)));
 const widths=[...new Set([Math.round(idealW*0.85),idealW,Math.round(idealW*1.25),...(phase===null?[]:[idealW*1.6,idealW*2])].map(w=>snapTile(Math.max(96,w))))];
 const out=[],seen=new Set();
 const add=(path,name)=>{
   if(!path)return;
   const k=JSON.stringify(path);
   if(!seen.has(k)){seen.add(k);out.push({path,name})}
 };

 const minGaps=running?[10.5,8.0,6.0]:[8.5,5.2];
 for(const G of phase===null?[baseG]:[baseG,baseG+2,baseG+4,baseG+6,baseG+8]){
   for(const W of widths){
     const candidates=[];
     for(const rawM of rawMotifs){
       const P2=2*Math.round(rawM.p/2);
       for(const minGap of minGaps){
         let i0=rawM.i,i1=rawM.i+rawM.n-1,j0=rawM.j;
         while(i0<i1){
           const g1=i0>0?gs[i0][0].d-gs[i0-1][0].d:99;
           const g2=j0>0?gs[j0][0].d-gs[j0-1][0].d:99;
           const need1=running&&(gs[i0].length>=2||(i0>0&&gs[i0-1].length>=2))?Math.max(minGap,7.6):minGap;
           const need2=running&&(gs[j0].length>=2||(j0>0&&gs[j0-1].length>=2))?Math.max(minGap,7.6):minGap;
           if(g1>=need1&&g2>=need2)break;
           i0++;j0++;
         }
         while(i1>i0){
           const j1=j0+(i1-i0);
           const g1=i1+1<gs.length?gs[i1+1][0].d-gs[i1][0].d:99;
           const g2=j1+1<gs.length?gs[j1+1][0].d-gs[j1][0].d:99;
           const need1=running&&(gs[i1].length>=2||(i1+1<gs.length&&gs[i1+1].length>=2))?Math.max(minGap,7.6):minGap;
           const need2=running&&(gs[j1].length>=2||(j1+1<gs.length&&gs[j1+1].length>=2))?Math.max(minGap,7.6):minGap;
           if(g1>=need1&&g2>=need2)break;
           i1--;
         }
         if(i1-i0+1<4)continue;
         const j1=j0+(i1-i0);
         const gStart=Math.min(i0>0?gs[i0][0].d-gs[i0-1][0].d:16,j0>0?gs[j0][0].d-gs[j0-1][0].d:16);
         const gEnd=Math.min(i1+1<gs.length?gs[i1+1][0].d-gs[i1][0].d:16,j1+1<gs.length?gs[j1+1][0].d-gs[j1][0].d:16);
         const mL=Math.min(6,Math.max(running?4:2,Math.floor(gStart*0.5)));
         const mR=Math.min(6,Math.max(running?4:2,Math.floor(gEnd*0.5)));
         let a=i0===0?0:Math.max(0,snapTile(Math.round(gs[i0][0].d-mL))),b=snapTile(Math.round(gs[i1][0].d+mR));
         if(phase!==null){
           const pick=(pos,steps)=>steps.map(n=>pos+n).sort((x,y)=>Math.min(quietAt(y),quietAt(y+P2))-Math.min(quietAt(x),quietAt(x+P2)))[0];
           if(a){
             // The two different lead-ins must both clear the shared entrance.
             // A held note here would be repeated with the wrong pitch.
             const entry=gs[i0][0].d;
             const left=Math.max(gs[i0-1]?.[0].d??-Infinity,(gs[j0-1]?.[0].d??-Infinity)-P2);
             const choices=[0,2,4,6,8,-2].filter(k=>a+k-phase>left+6&&a+k-phase<entry);
             if(!choices.length)continue;
             a=pick(a,choices);
           }
           b=pick(b,[0,2,4,6,-2]);
         }
         if(a>0&&(quietAt(a)<0||quietAt(a+P2)<0))continue;
         if(quietAt(b)<0||quietAt(b+P2)<0)continue;
         if(a>0&&a<2*G+mr)continue;
         const R=b-a,B=P2-R,end2=b+P2;
         const Wm=snapTile(Math.min(W,Math.max(48,B-3*G-36)));
         if(Wm<48||R<3*mr||B<Wm+2*G+32||end2>evenTotal-mr)continue;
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

     add(buildChainPath(chain,W,G,mr,evenTotal,quietAt),chain.length>1?'多段二维折叠复用':'二维折叠回环复用');
     if(chain.length>2){
       const top2=[...chain].sort((a,b)=>b.saved-a.saved).slice(0,2).sort((a,b)=>a.a-b.a);
       add(buildChainPath(top2,W,G,mr,evenTotal,quietAt),'多段二维折叠复用');
     }
     for(const single of [...candidates].sort((a,b)=>b.saved-a.saved).slice(0,3)){
       add(buildChainPath([single],W,G,mr,evenTotal,quietAt),'二维折叠回环复用');
     }
   }
 }
 return out;
}
