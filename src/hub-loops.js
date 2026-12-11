// 日字 / 8字 interlocking loop reuse.
// Two rectangular loops meet only at one hub corner O (diagonal quadrants), so no wall is
// shared and no tile is triggered by the other loop. Leaving one loop you run straight
// through O into the other loop: the switch costs no extra turn. Every repeat of a phrase
// is one more lap of its loop, so its tiles are reused.
//
//   O───┐  A: north-east of O, clockwise (N, E, S, then W back into O)
//   │ A │
// ──O───┘  A ends heading west  -> straight on along B's top edge
// │ B │    B: south-west of O, (W, S, E, then N back into O)
// └───┘    B ends heading north -> straight on up A's west edge
// The empty south-east quadrant is the porch for the intro and the ending.
import {P,groupOnsets} from './model-core.js';

const sig=g=>g.map(n=>n.pitch).sort((a,b)=>a-b).join('.');

function barStarts(score,cpb,total){
  const ms=score?.measures?.length?score.measures:null,starts=[];
  if(ms){for(const m of ms)starts.push(m.beat*cpb);starts.push(ms.at(-1).end*cpb)}
  else{for(let x=0;x<total;x+=4*cpb)starts.push(x);starts.push(starts.at(-1)+4*cpb)}
  return starts;
}

function makeWindowSig(gs){
  const ds=gs.map(g=>g[0].d),sigs=gs.map(sig);
  const lower=x=>{let l=0,r=ds.length;while(l<r){const m=(l+r)>>1;if(ds[m]<x)l=m+1;else r=m}return l};
  return (a,b)=>{
    let out='';
    for(let i=lower(a-1e-6);i<ds.length&&ds[i]<b-1e-6;i++)out+=(Math.round((ds[i]-a)*2)/2)+':'+sigs[i]+',';
    return out;
  };
}

// A/B block structures aligned to bar lines (optionally shifted for a pickup):
// [intro] A..A B..B A.. ... [ending], with every A window identical and every B window identical.
function findStructures(gs,starts,cpb){
  const win=makeWindowSig(gs),nb=starts.length-1,found=[],seen=new Set();
  for(const shift of [0,-cpb,-cpb/2]){
    const at=b=>starts[Math.min(b,nb)]+shift;
    for(const LA of [1,2,4,8])for(let bA=0;bA+LA<=nb;bA++){
      const sA=win(at(bA),at(bA+LA));if(!sA)continue;
      const keyA=shift+'|'+LA+'|'+sA;if(seen.has(keyA))continue;seen.add(keyA);
      const blocks=[];
      for(let b=0;b<nb;){
        if(b+LA<=nb&&win(at(b),at(b+LA))===sA){blocks.push({t:'A',b,L:LA});b+=LA}
        else{const last=blocks.at(-1);if(last?.t==='x')last.L++;else blocks.push({t:'x',b,L:1});b++}
      }
      if(blocks.filter(x=>x.t==='A').length<2)continue;
      const firstA=blocks.findIndex(x=>x.t==='A');
      const lastA=blocks.length-1-[...blocks].reverse().findIndex(x=>x.t==='A');
      const core=blocks.slice(firstA,lastA+1),middle=core.filter(x=>x.t==='x');
      if(!middle.length)continue; // pure repeats are handled by the single-ring planner
      let LB=0;
      for(const L of [1,2,4,8]){
        if(!middle.every(x=>x.L%L===0))continue;
        const sigs=new Set();
        for(const x of middle)for(let k=x.b;k<x.b+x.L;k+=L)sigs.add(win(at(k),at(k+L)));
        if(sigs.size===1){LB=L;break}
      }
      if(!LB)continue;
      const seq=[];
      for(const x of core){if(x.t==='A')seq.push('A');else for(let k=0;k<x.L/LB;k++)seq.push('B')}
      const lenA=at(bA+LA)-at(bA),lenB=at(middle[0].b+LB)-at(middle[0].b);
      const nA=seq.filter(s=>s==='A').length,nBk=seq.length-nA;
      found.push({seq,lenA,lenB,start:Math.max(0,at(core[0].b)),end:at(core.at(-1).b+core.at(-1).L),
        saved:(nA-1)*lenA+(nBk-1)*lenB});
    }
  }
  return found.sort((a,b)=>b.saved-a.saved).slice(0,4);
}

function rect(per,ratio,minSide){
  const half=Math.round(per/2);
  let w=Math.round(half*ratio/(1+ratio)),h=half-w;
  if(w<minSide){w=minSide;h=half-w}
  if(h<minSide){h=minSide;w=half-h}
  return w>=minSide&&h>=minSide?{w,h}:null;
}

export function* hubLoopPaths(score,goal,cfg,total,{minSide=8}={}){
  if(!cfg.retrigger)return;
  const gs=groupOnsets(goal);if(gs.length<8||gs.length>900)return;
  const cpb=cfg.speed*60/cfg.bpm,starts=barStarts(score,cpb,total);
  const lastOnset=gs.at(-1)[0].d,emitted=new Set();
  for(const st of findStructures(gs,starts,cpb)){
    // The loops must carry most of the song; otherwise long porch legs defeat the purpose.
    if((st.end-st.start)/Math.max(1,lastOnset)<0.5)continue;
    for(const ratio of [1,0.6,1.6])for(const q of [8,12]){
      const A=rect(st.lenA,ratio,minSide),B=rect(st.lenB,ratio,minSide);
      if(!A||!B)continue;
      const pa=2*(A.w+A.h),pb=2*(B.w+B.h);
      const lap={A:[P(0,-A.h),P(A.w,-A.h),P(A.w,0),P(0,0)],B:[P(-B.w,0),P(-B.w,B.h),P(0,B.h),P(0,0)]};
      const first=st.seq[0],last=st.seq.at(-1);
      const pre=Math.round(st.start),path=[];
      let at=pre;
      for(const s of st.seq)at+=s==='A'?pa:pb;
      const q2=q+12,tail=lastOnset+6-(at-q2);
      const hasTail=tail>q2,hasIntro=pre>0;
      // Intro and ending use parallel porch lanes 12 cells apart; never let them cross.
      if(hasIntro&&hasTail&&first!==last)continue;
      if(hasIntro){
        if(pre<q+8)continue;
        if(first==='A')path.push(P(q,pre-q),P(q,0),P(0,0));
        else path.push(P(pre-q,q),P(0,q),P(0,0));
      }else path.push(P(0,0));
      for(const s of st.seq)path.push(...lap[s]);
      if(hasTail){
        // Leave the last lap q2 cells before O and run out through the porch.
        if((last==='A'?A.w:B.h)<q2+4)continue;
        path.pop();
        if(last==='A')path.push(P(q2,0),P(q2,Math.ceil(tail)));
        else path.push(P(0,q2),P(Math.ceil(tail),q2));
      }
      const key=JSON.stringify(path);if(emitted.has(key))continue;emitted.add(key);
      yield {path,name:'日字穿插闭环',structure:st.seq.join('')};
    }
  }
}
