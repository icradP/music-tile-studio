// Projection from a complete score into the eight pressure-plate pitches.
// Keep the written MIDI notes untouched, including both hands and their rests.
import {freeStraight} from './free-straight.js';
import {tileMidi,groupOnsets,segments,straightPath,straightLength,targets,EPS,WINDOW,SIZE,TILE_STEP,snapTile,ceilTile,floorTile} from './model-core.js';
const pc=m=>(m%12+12)%12;
const white=[0,2,4,5,7,9,11],black=[1,3,6,8,10];
const blackIndex=Array.from({length:12},(_,i)=>black.indexOf(i));

const cmpTuple=(a,b)=>{for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]-b[i];return 0};

// Viterbi dynamic programming across the C4 (0) / C5 (7) octave seam.
// Places unavoidable octave wraps at phrase breaths, barlines, sustained cadences,
// or existing wide leaps (Pivot Folding) rather than breaking stepwise climbs/descents.
export function viterbiSeamPitches(seqNotes,nats){
 if(!seqNotes.length)return [];
 const cands=nats.map(m=>pc(m)===0?[0,7]:[white.indexOf(pc(m))]);
 const n=seqNotes.length;
 const dp=Array.from({length:n},()=>[Infinity,Infinity]);
 const par=Array.from({length:n},()=>[0,0]);
 for(let c=0;c<cands[0].length;c++){
   const p=cands[0][c];
   dp[0][c]=cands[0].length===1?0:(p===(nats[0]>=72?7:0)?0:0.25);
 }
 for(let i=1;i<n;i++){
   const prev=seqNotes[i-1],cur=seqNotes[i];
   const prevEnd=prev.beat+(prev.length??0.5),gap=cur.beat-prevEnd;
   const crossBar=cur.bar!==undefined&&prev.bar!==undefined&&cur.bar!==prev.bar;
   const pivotMult=gap>=0.95?0.05:(crossBar||(prev.length??0)>=1.4||Math.abs(nats[i]-nats[i-1])>=6)?0.62:1.0;
   for(let c=0;c<cands[i].length;c++){
     const pCur=cands[i][c];
     const emit=cands[i].length===1?0:(pCur===(nats[i]>=72?7:0)?0:0.2);
     for(let pcIdx=0;pcIdx<cands[i-1].length;pcIdx++){
       const pPrev=cands[i-1][pcIdx];
       let t=0;
       if(gap<1.25){
         const dOrig=nats[i]-nats[i-1],dTile=tileMidi[pCur]-tileMidi[pPrev];
         if(dOrig===0)t=pCur===pPrev?0:9*pivotMult;
         else{
           if(dOrig*dTile<=0)t+=(Math.abs(dOrig)<=4?16:11)*pivotMult;
           t+=Math.abs(dTile-Math.max(-12,Math.min(12,dOrig)))*0.4*pivotMult;
         }
       }
       const tot=dp[i-1][pcIdx]+emit+t;
       if(tot<dp[i][c]){dp[i][c]=tot;par[i][c]=pcIdx}
     }
   }
 }
 const out=Array(n);
 let cur=cands[n-1].length===1||dp[n-1][0]<=dp[n-1][1]?0:1;
 for(let i=n-1;i>=0;i--){out[i]=cands[i][cur];cur=par[i][cur]}
 return out;
}

function optimizeBlackAdjust(notes,shift){
 const sorted=[...notes].sort((a,b)=>a.beat-b.beat);
 const groups=groupOnsets(sorted);
 const leadLine=groups.map(g=>{
   const upper=g.filter(n=>!n.hand);
   return Math.max(...(upper.length?upper:g).map(n=>n.midi));
 });
 const pairs=Array.from({length:12},()=>Array(12).fill(0)),motion=Array.from({length:12},()=>Array(12).fill(0));
 const last=new Map();
 for(const g of groups){
   const pcs=[...new Set(g.map(n=>pc(n.midi+shift)))];
   for(let i=0;i<pcs.length;i++)for(let j=0;j<i;j++)pairs[pcs[i]][pcs[j]]++;
   for(const hand of new Set(g.map(n=>n.hand))){
     const top=Math.max(...g.filter(n=>n.hand===hand).map(n=>n.midi))+shift,prev=last.get(hand);
     if(prev!==undefined&&prev!==top)motion[pc(prev)][pc(top)]++;
     last.set(hand,top);
   }
 }
 let best=null,mask=0;
 for(let m=0;m<32;m++){
   const adj=Array.from({length:12},(_,i)=>blackIndex[i]<0?0:m&(1<<blackIndex[i])?1:-1);
   const map=Array.from({length:12},(_,i)=>i+adj[i]);
   let chords=0,flat=0,flips=0;
   for(let i=0;i<12;i++)for(let j=0;j<12;j++)if(map[i]===map[j]){chords+=pairs[i][j];flat+=motion[i][j]}
   for(let i=1;i<leadLine.length;i++){
     const a=leadLine[i-1]+shift,b=leadLine[i]+shift;
     if(a===b)continue;
     const na=a+adj[pc(a)],nb=b+adj[pc(b)];
     const sa=tileMidi[pc(na)===0&&na>=72?7:white.indexOf(pc(na))];
     const sb=tileMidi[pc(nb)===0&&nb>=72?7:white.indexOf(pc(nb))];
     if((b-a)*(sb-sa)<0)flips++;
   }
   const r=[chords,flat,flips,m];if(!best||cmpTuple(r,best)<0){best=r;mask=m}
 }
 return Array.from({length:12},(_,i)=>blackIndex[i]<0?0:mask&(1<<blackIndex[i])?1:-1);
}

// Viterbi sectional & phrase-level key selection.
// - Default mode (!phraseMode): switches key ONLY at true tonal modulations (e.g. Tori no Uta),
//   preserving single-key stability on unmodulated works.
// - Phrase mode (phraseMode): also allows phrase-breath register shifts (preferring 4th/5th relations)
//   so melodies spanning across C4/C5 (e.g. Verse 5,..5 vs Chorus 1..1') avoid mid-phrase octave cliffs.
function viterbiKeySections(notes,baseShift,options={}){
 const phraseMode=options.mode==='phrase';
 const maxBarFromNotes=notes.reduce((m,n)=>Math.max(m,n.bar??0),0);
 const M=Math.max(options.measures?.length||0,maxBarFromNotes+1);
 if(M<4||notes.length<12)return null;

 const shifts=Array.from({length:12},(_,i)=>baseShift-6+i); // shifts[6] === baseShift
 const byBar=Array.from({length:M},()=>[]);
 for(const n of notes){const b=Math.max(0,Math.min(M-1,n.bar??0));byBar[b].push(n)}
 const hasUpper=notes.some(n=>!n.hand);
 const leadOfBar=ns=>{
   const pool=hasUpper?ns.filter(n=>!n.hand):ns;
   if(!pool.length)return [];
   return groupOnsets([...pool].sort((a,b)=>a.beat-b.beat)).map(g=>g.reduce((a,b)=>b.midi>a.midi?b:a));
 };
 const barLeads=byBar.map(leadOfBar);

 const emit=Array.from({length:M},(_,b)=>{
   const ns=byBar[b],rh=barLeads[b];
   return shifts.map(k=>{
     if(!ns.length)return 0;
     let bl=0;
     for(const n of ns){
       if(blackIndex[pc(n.midi+k)]>=0)bl+=(n.hand===0?phraseMode?2.3:1.6:phraseMode?1.1:1.0);
     }
     if(rh.length<2)return bl;
     const ps=viterbiSeamPitches(rh,rh.map(n=>{const m=n.midi+k;return blackIndex[pc(m)]<0?m:m-1}));
     let inv=0;
     for(let i=1;i<rh.length;i++){
       const dO=rh[i].midi-rh[i-1].midi,dT=tileMidi[ps[i]]-tileMidi[ps[i-1]];
       if(dO!==0&&dO*dT<=0)inv+=phraseMode?(Math.abs(dO)<=4?1.85:1.15):0.22;
     }
     return bl+inv;
   });
 });

 const dp=Array.from({length:M},()=>Array(12).fill(Infinity));
 const par=Array.from({length:M},()=>Array(12).fill(6));
 for(let s=0;s<12;s++)dp[0][s]=emit[0][s]+Math.abs(shifts[s]-baseShift)*0.015;

 for(let b=1;b<M;b++){
   const prevRh=barLeads[b-1],curRh=barLeads[b];
   const prevEnd=prevRh.length?Math.max(...prevRh.map(n=>n.beat+(n.length??0.5))):(options.measures?.[b-1]?.beat??(b-1)*4);
   const curStart=curRh.length?Math.min(...curRh.map(n=>n.beat)):(options.measures?.[b]?.end??(b+1)*4);
   const hasBreath=(curStart-prevEnd)>=0.45||!prevRh.length||!curRh.length||byBar[b-1].length<=2;
   const fourBar=b%4===0;

   for(let s=0;s<12;s++){
     const kCur=shifts[s];
     for(let ps=0;ps<12;ps++){
       let sw=0;
       if(s!==ps){
         if(phraseMode){
           const diff=pc(kCur-shifts[ps]);
           const fifthMult=(diff===5||diff===7)?0.78:1.0;
           const basePen=(fourBar&&hasBreath)?4.2:fourBar?5.4:hasBreath?6.2:14.5;
           sw=basePen*fifthMult;
         }else{
           sw=(fourBar||hasBreath)?15.5:28.0;
         }
       }else if(phraseMode&&prevRh.length&&curRh.length&&(curStart-prevEnd)<0.95){
         // Cross-bar melodic continuity check when staying in the same shift
         const a=prevRh.at(-1).midi+kCur,c=curRh[0].midi+kCur;
         if(a!==c){
           const na=blackIndex[pc(a)]<0?a:a-1,nc=blackIndex[pc(c)]<0?c:c-1;
           const pa=pc(na)===0?(nc>na?60:72):tileMidi[white.indexOf(pc(na))];
           const pCurTile=pc(nc)===0?(nc>na?72:60):tileMidi[white.indexOf(pc(nc))];
           if((c-a)*(pCurTile-pa)<=0)sw+=Math.abs(c-a)<=4?1.5:0.9;
         }
       }
       const tot=dp[b-1][ps]+emit[b][s]+sw;
       if(tot<dp[b][s]){dp[b][s]=tot;par[b][s]=ps}
     }
   }
 }

 const barShifts=Array(M);
 let cur=0;
 for(let s=1;s<12;s++)if(dp[M-1][s]<dp[M-1][cur])cur=s;
 for(let b=M-1;b>=0;b--){barShifts[b]=shifts[cur];cur=par[b][cur]}

 // Smooth out 1-2 bar transient blips unless they eliminate significant errors
 const minBars=phraseMode?2:3;
 for(let pass=0;pass<2;pass++){
   let i=0;
   while(i<M){
     let j=i+1;while(j<M&&barShifts[j]===barShifts[i])j++;
     const len=j-i;
     if(len<minBars&&(i>0||j<M)){
       const neighbor=i>0?barShifts[i-1]:barShifts[j];
       const subNotes=notes.filter(n=>(n.bar??0)>=i&&(n.bar??0)<j);
       const curBl=subNotes.filter(n=>blackIndex[pc(n.midi+barShifts[i])]>=0).length;
       const nbrBl=subNotes.filter(n=>blackIndex[pc(n.midi+neighbor)]>=0).length;
       if(nbrBl-curBl<(phraseMode?3:8)){
         for(let b=i;b<j;b++)barShifts[b]=neighbor;
       }
     }
     i=j;
   }
 }

 const uniqueShifts=new Set(barShifts);
 if(uniqueShifts.size<=1&&barShifts[0]===baseShift)return null;

 if(!phraseMode){
   const globalBlacks=notes.filter(n=>blackIndex[pc(n.midi+baseShift)]>=0).length;
   const secBlacks=notes.filter(n=>blackIndex[pc(n.midi+(barShifts[n.bar??0]??baseShift))]>=0).length;
   if(globalBlacks-secBlacks<8||(globalBlacks>0&&(globalBlacks-secBlacks)/globalBlacks<0.35))return null;
 }

 const sections=[];
 let sStart=0;
 for(let b=1;b<=M;b++){
   if(b===M||barShifts[b]!==barShifts[sStart]){
     const sh=barShifts[sStart];
     const secNotes=notes.filter(n=>(n.bar??0)>=sStart&&(n.bar??0)<b);
     const adjust=secNotes.length?optimizeBlackAdjust(secNotes,sh):optimizeBlackAdjust(notes,sh);
     sections.push({
       fromBar:sStart+1,
       toBar:b,
       from:options.measures?.[sStart]?.label??String(sStart+1),
       to:options.measures?.[b-1]?.label??String(b),
       shift:sh,
       adjust
     });
     sStart=b;
   }
 }
 if(sections.length<=1&&sections[0]?.shift===baseShift)return null;
 const barAdjusts=Array(M);
 for(const sec of sections){
   for(let b=sec.fromBar-1;b<sec.toBar;b++)barAdjusts[b]=sec.adjust;
 }
 return {barShifts,barAdjusts,sections};
}

export function chooseTileKey(notes,preset=0,manual=null,options={}){
 const counts=Array(12).fill(0),lead=Array(12).fill(0);
 for(const n of notes){counts[pc(n.midi)]++;if(!n.hand)lead[pc(n.midi)]++}
 const sorted=[...notes].sort((a,b)=>a.beat-b.beat);
 const groups=groupOnsets(sorted);
 const leadLine=[];
 for(const g of groups){
   const upper=g.filter(n=>!n.hand);
   const pool=upper.length?upper:g;
   leadLine.push(Math.max(...pool.map(n=>n.midi)));
 }
 const snapMidi=m=>{
   const p=pc(m),nat=blackIndex[p]<0?m:m-1,np=pc(nat);
   return tileMidi[np===0&&nat>=72?7:white.indexOf(np)];
 };
 const contourCost=k=>{
   let inv=0,leadFold=0,allFold=0;
   for(let i=0;i<leadLine.length;i++){
     const m=leadLine[i]+k,s=snapMidi(m);
     if(s!==m)leadFold++;
     if(i>0&&leadLine[i]!==leadLine[i-1]){
       const prevS=snapMidi(leadLine[i-1]+k);
       if((leadLine[i]-leadLine[i-1])*(s-prevS)<=0)inv++;
     }
   }
   for(const n of notes){const m=n.midi+k;if(snapMidi(m)!==m)allFold++}
   return [inv,leadFold,allFold];
 };
 const rank=k=>{
   const allBlack=counts.reduce((v,n,i)=>v+(blackIndex[pc(i+k)]>=0?n:0),0);
   const topBlack=lead.reduce((v,n,i)=>v+(blackIndex[pc(i+k)]>=0?n:0),0);
   return [allBlack,topBlack,...contourCost(k),Math.abs(k-preset),Math.abs(k),k];
 };
 const shifts=Array.from(new Set([0,preset,...Array.from({length:25},(_,i)=>i-12)]));
 const shift=Number.isInteger(manual)?manual:shifts.sort((a,b)=>cmpTuple(rank(a),rank(b)))[0];
 const adjust=optimizeBlackAdjust(notes,shift);

 if(!Number.isInteger(manual)){
   const sec=viterbiKeySections(notes,shift,options);
   if(sec){
     return {shift:sec.sections[0].shift,globalShift:shift,adjust,barShifts:sec.barShifts,barAdjusts:sec.barAdjusts,sections:sec.sections,mode:options.mode||'playable'};
   }
 }
 return {shift,adjust,mode:options.mode||'playable'};
}

export function projectTile(midi,key,replace=false,bar=null){
 const sh=(bar!==null&&key?.barShifts?.[bar]!==undefined)?key.barShifts[bar]:(key?.shift??0);
 const adj=(bar!==null&&key?.barAdjusts?.[bar])||key?.adjust;
 const mapped=midi+sh,diff=blackIndex[pc(mapped)]<0?0:(replace&&adj?adj[pc(mapped)]:null);
 if(diff===null)return null;
 const natural=mapped+diff,p=pc(natural),pitch=p===0&&natural>=72?7:white.indexOf(p);
 return {pitch,diff,shift:sh,natural,folded:tileMidi[pitch]!==natural};
}

// Sequence-aware projection using sectional key shifts and Viterbi C4/C5 pivot seam DP.
export function projectNoteSequence(sourceNotes,key,replace=false){
 const items=sourceNotes.map(n=>projectTile(n.midi,key,replace,n.bar??null));
 const hands=new Set(sourceNotes.map(n=>n.hand??0));
 let pivotFolds=0;
 for(const h of hands){
   const validIdx=[];
   for(let i=0;i<sourceNotes.length;i++){
     if((sourceNotes[i].hand??0)===h&&items[i])validIdx.push(i);
   }
   if(validIdx.length<2)continue;
   validIdx.sort((a,b)=>sourceNotes[a].beat-sourceNotes[b].beat||items[b].natural-items[a].natural);
   const onsetGroups=[];
   for(const idx of validIdx){
     const last=onsetGroups.at(-1);
     if(last&&Math.abs(sourceNotes[last[0]].beat-sourceNotes[idx].beat)<EPS)last.push(idx);
     else onsetGroups.push([idx]);
   }
   const skyIdx=onsetGroups.map(g=>g[0]);
   const skyNotes=skyIdx.map(i=>sourceNotes[i]);
   const skyNats=skyIdx.map(i=>items[i].natural);
   const seamPitches=viterbiSeamPitches(skyNotes,skyNats);

   for(let gIdx=0;gIdx<onsetGroups.length;gIdx++){
     const g=onsetGroups[gIdx],topI=g[0];
     if(pc(items[topI].natural)!==0)continue;
     const lowerCs=g.slice(1).filter(i=>pc(items[i].natural)===0&&items[i].natural<items[topI].natural);
     if(lowerCs.length){
       // Preserve explicit simultaneous octave-C chord doubling (C4 + C5)
       items[topI]={...items[topI],pitch:7,folded:tileMidi[7]!==items[topI].natural};
       for(const lc of lowerCs)items[lc]={...items[lc],pitch:0,folded:tileMidi[0]!==items[lc].natural};
     }else{
       const nextP=seamPitches[gIdx];
       if(nextP!==items[topI].pitch)pivotFolds++;
       items[topI]={...items[topI],pitch:nextP,folded:tileMidi[nextP]!==items[topI].natural};
       // Any unison duplicate C in the same hand/onset follows topI
       for(const eqC of g.slice(1).filter(i=>items[i].natural===items[topI].natural)){
         items[eqC]={...items[eqC],pitch:nextP,folded:tileMidi[nextP]!==items[eqC].natural};
       }
     }
   }
 }
 return {items,pivotFolds};
}
function orderedChord(g){
 const reg=n=>n.written?.length?Math.max(...n.written.map(w=>w.midi)):tileMidi[n.pitch];
 const low=n=>n.written?.length?Math.min(...n.written.map(w=>w.midi)):tileMidi[n.pitch];
 const lead=g.filter(n=>n.written?.some(w=>w.hand===0)||n.parts?.some(p=>p.role==='lead'));
 const top=[...(lead.length?lead:g)].sort((a,b)=>reg(b)-reg(a))[0];
 const rest=g.filter(n=>n!==top).sort((a,b)=>low(a)-low(b));
 if(rest.length<=1)return [top,...rest];
 const bass=rest[0],outerPcs=new Set([pc(tileMidi[top.pitch]),pc(tileMidi[bass.pitch])]);
 const inner=rest.slice(1).sort((a,b)=>Number(outerPcs.has(pc(tileMidi[a.pitch])))-Number(outerPcs.has(pc(tileMidi[b.pitch])))||low(a)-low(b));
 return [top,bass,...inner];
}
// Two rows on opposite sides of a seam suffice when consecutive chords
// satisfy these half-brick spacing bounds. The actual planner still replays every tile.
function slots(batch,cpb,radius,roll,routeEnd=Infinity,clock=null){
 const n=batch.length,lo=[],hi=[],aim=[],gap=i=>batch[i].notes.length===2||batch[i-1].notes.length===2?SIZE:TILE_STEP;
 for(let i=0;i<n;i++){
   const b=batch[i],at=clock?clock.at[i]:b.beat*cpb,offset=roll?SIZE*b.rank:0,r=clock?clock.radius[i]:radius;
   aim.push(at+offset);lo.push(Math.max(0,ceilTile(at+(b.rank?0:-r))));
   hi.push(floorTile(Math.min(routeEnd-1,at+offset+r)));
 }
 for(let i=n-1;i>=0;i--){
   if(i+1<n)hi[i]=Math.min(hi[i],hi[i+1]-gap(i+1));
   if(i+2<n)hi[i]=Math.min(hi[i],hi[i+2]-SIZE);
   if(hi[i]<lo[i])return null;
 }
 const out=[];
 for(let i=0;i<n;i++){
   const min=Math.max(lo[i],i?out[i-1]+gap(i):0,i>1?out[i-2]+SIZE:0);
   if(min>hi[i])return null;
   out.push(Math.max(min,Math.min(hi[i],snapTile(aim[i]))));
 }
 return out;
}
export function fitTileTiming(score,cfg){
 if(score.errors.length||!score.notes.length)return score;
 const cpb=cfg.speed*60/cfg.bpm,gs=groupOnsets(score.notes),batch=[];let splitChords=0;
 for(const g of gs){
   const ns=g.length>2?orderedChord(g):g;
   if(g.length>2)splitChords++;
   for(let j=0;j<ns.length;j+=2)batch.push({beat:g[0].beat,notes:ns.slice(j,j+2),rank:j/2});
 }
 const original=!splitChords&&slots(batch,cpb,WINDOW,false,straightLength(score,cfg));
 const base={splitChords,shifted:0,maxOffsetMs:0,tempo:cfg.bpm,tempoScale:1,inputBpm:cfg.bpm};
 if(original)return {...score,adaptation:{...score.adaptation,...base}};
 // Four different tiles can already be under the body at the start. Keep
 // that chord intact when the real straight solver can replay the full piece.
 if(splitChords===1&&gs[0][0].beat===0&&gs[0].length>2&&gs[0].length<=4&&
    freeStraight(targets(score,cfg),segments(straightPath(score,cfg)),cfg)){
   return {...score,adaptation:{...score.adaptation,...base,splitChords:0}};
 }
 // Stretch only if the attacks cannot fit close to their beat. Choose the
 // fastest fitting whole BPM below the requested speed. Extra chord tones
 // may roll after their original beat, without ever removing a written note.
 const tryTempo=bpm=>{const cells=cfg.speed*60/bpm;return slots(batch,cells,Math.max(WINDOW,cells/4),true)};
 let tempo=cfg.bpm,times=tryTempo(tempo);
 if(!times){let l=1,h=Math.ceil(tempo)-1;
   while(l<=h){const mid=(l+h)>>1,p=tryTempo(mid);if(p){tempo=mid;times=p;l=mid+1}else h=mid-1}
 }
 if(!times)return {...score,errors:[...score.errors,'起音过密，自动移调和拆奏后仍找不到可用的整曲节奏。']};
 // A short dense passage should not slow the rest of the piece. Start
 // from the verified uniform tempo, then restore intervals to source speed
 // while solving across their boundaries with both neighbouring hands.
 const supplied=score.measures||[],bars=supplied.length?supplied:[{bar:1,beat:0,end:score.beats}];
 // Leave slack on dense bars while returning easy neighbours to their
 // original pulse. The last onset in one bar can constrain the next bar.
 const cushion=Math.max(1,Math.floor(tempo*.85));
 const floor=tempo<cfg.bpm&&bars.length>1&&tryTempo(cushion)?cushion:tempo;
 const rates=bars.map(()=>floor),which=[];let bar=0;
 for(const b of batch){while(bar+1<bars.length&&bars[bar+1].beat<=b.beat+EPS)bar++;which.push(bar)}
 function clock(){
   const starts=[],at=[],radius=[],cells=rates.map(t=>cfg.speed*60/t);let end=0;
   for(let j=0;j<bars.length;j++){starts[j]=end;end+=(bars[j].end-bars[j].beat)*cells[j]}
   for(let j=0;j<batch.length;j++){const k=which[j];at.push(starts[k]+(batch[j].beat-bars[k].beat)*cells[k]);radius.push(Math.max(WINDOW,cells[k]/4))}
   return {starts,at,radius,cells,end};
 }
 if(tempo<cfg.bpm&&bars.length>1){
   const tryRange=(a,b,t)=>{const old=rates.slice(a,b);rates.fill(t,a,b);
     if(slots(batch,cpb,0,true,Infinity,clock()))return true;
     for(let i=a;i<b;i++)rates[i]=old[i-a];return false};
   const leaf=Math.max(1,Math.ceil(bars.length/256)),pending=[];
   function restore(a,b){
     if(tryRange(a,b,cfg.bpm))return;
     if(b-a>leaf){const m=(a+b)>>1;restore(a,m);restore(m,b);return}
     pending.push([a,b]);
   }
   restore(0,bars.length);
   // Restore uncongested bars before negotiating the speed of dense bars.
   // A fast end to one bar should not force a slow tempo on a quiet neighbour.
   for(const [a,b] of pending){
     if(tryRange(a,b,cfg.bpm))continue;
     let l=Math.ceil(floor)+1,h=Math.ceil(cfg.bpm)-1;
     while(l<=h){const m=(l+h)>>1;if(tryRange(a,b,m))l=m+1;else h=m-1}
   }
 }
 const grid=clock();times=slots(batch,cpb,0,true,Infinity,grid);
 if(!times)return {...score,errors:[...score.errors,'分段速度未通过起音校验，请降低 BPM 重试。']};
 const mapBeat=at=>{
   let l=0,h=bars.length-1;while(l<h){const m=(l+h+1)>>1;if(bars[m].beat<=at+EPS)l=m;else h=m-1}
   return (grid.starts[l]+(at-bars[l].beat)*grid.cells[l])/cpb;
 };
 const notes=[];let shifted=0,peak=0,lastBeat=grid.end/cpb;
 for(let i=0;i<batch.length;i++){
   const b=batch[i],ideal=grid.at[i]/cpb,d=times[i],beat=d===snapTile(grid.at[i])?ideal:d/cpb;
   for(const n of b.notes){
     const delta=beat-ideal;if(Math.abs(delta)>EPS){shifted++;peak=Math.max(peak,Math.abs(delta)*60000/cfg.bpm)}
     const len=mapBeat(n.beat+n.length)-ideal,length=Math.max(Math.min(len,1/cpb),len-delta);
     notes.push({...n,id:notes.length+1,sourceBeat:n.beat,sourceLength:n.length,beat,length});lastBeat=Math.max(lastBeat,beat+length);
   }
 }
 const measures=supplied.map((m,i)=>({...m,sourceBeat:m.beat,sourceEnd:m.end,beat:grid.starts[i]/cpb,end:i===bars.length-1?lastBeat:grid.starts[i+1]/cpb}));
 const slowerBars=rates.filter(t=>t<cfg.bpm).length,sections=[];
 for(let i=0;i<bars.length;i++){
   const label=bars[i].label??bars[i].bar??i+1,prev=sections.at(-1);
   if(prev&&prev.bpm===rates[i]){prev.to=label;prev.end=bars[i].end}else sections.push({from:label,to:label,start:bars[i].beat,end:bars[i].end,bpm:rates[i]});
 }
 const scale=score.beats?grid.end/cpb/score.beats:1;
 return {...score,notes,beats:lastBeat,measures,adaptation:{...score.adaptation,...base,shifted,maxOffsetMs:peak,tempo:cfg.bpm/scale,tempoScale:scale,slowestBpm:Math.min(...rates),slowerBars,tempoSections:sections}};
}

// The timeline shows the untouched source. Convert elapsed running time back
// to source time when some bars have a slower arrangement tempo.
export function referenceClock(seconds,a){
 if(!a?.slowerBars)return seconds;
 let left=Math.max(0,seconds);
 for(const q of a.tempoSections){
   const dur=(q.end-q.start)*60/q.bpm;
   if(left<=dur)return (q.start+left*q.bpm/60)*60/a.inputBpm;
   left-=dur;
 }
 return a.tempoSections.at(-1).end*60/a.inputBpm;
}
