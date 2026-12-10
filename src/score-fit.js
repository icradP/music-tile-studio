// Projection from a complete score into the eight pressure-plate pitches.
// Keep the written MIDI notes untouched, including both hands and their rests.
import {freeStraight} from './free-straight.js';
import {tileMidi,groupOnsets,segments,straightPath,targets,EPS,WINDOW,SIZE} from './model-core.js';
const pc=m=>(m%12+12)%12;
const white=[0,2,4,5,7,9,11],black=[1,3,6,8,10];
const blackIndex=Array.from({length:12},(_,i)=>black.indexOf(i));
export function chooseTileKey(notes,preset=0,manual=null){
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
 const cmp=(a,b)=>{for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]-b[i];return 0};
 const shifts=Array.from(new Set([0,preset,...Array.from({length:25},(_,i)=>i-12)]));
 const shift=Number.isInteger(manual)?manual:shifts.sort((a,b)=>cmp(rank(a),rank(b)))[0];
 // Use one alteration per pitch class throughout the piece. Prefer choices
 // that preserve distinct tones in written chords, then melodic direction & contour.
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
   const r=[chords,flat,flips,m];if(!best||cmp(r,best)<0){best=r;mask=m}
 }
 return {shift,adjust:Array.from({length:12},(_,i)=>blackIndex[i]<0?0:mask&(1<<blackIndex[i])?1:-1)};
}
export function projectTile(midi,key,replace=false){
 const mapped=midi+key.shift,diff=blackIndex[pc(mapped)]<0?0:replace?key.adjust[pc(mapped)]:null;
 if(diff===null)return null;
 const natural=mapped+diff,p=pc(natural),pitch=p===0&&natural>=72?7:white.indexOf(p);
 return {pitch,diff,folded:tileMidi[pitch]!==natural};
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
// satisfy these spacing bounds. The actual planner still replays every tile.
function slots(batch,cpb,radius,roll,routeEnd=Infinity,clock=null){
 const n=batch.length,lo=[],hi=[],aim=[],gap=i=>batch[i].notes.length===2||batch[i-1].notes.length===2?SIZE:1;
 for(let i=0;i<n;i++){
   const b=batch[i],at=clock?clock.at[i]:b.beat*cpb,offset=roll?SIZE*b.rank:0,r=clock?clock.radius[i]:radius;
   aim.push(at+offset);lo.push(Math.max(0,Math.ceil(at+(b.rank?0:-r)-EPS)));
   hi.push(Math.min(routeEnd-1,Math.floor(at+offset+r+EPS)));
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
   out.push(Math.max(min,Math.min(hi[i],Math.round(aim[i]))));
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
 const original=!splitChords&&slots(batch,cpb,WINDOW,false,Math.max(5,Math.ceil(score.beats*cpb)));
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
   const b=batch[i],ideal=grid.at[i]/cpb,d=times[i],beat=d===Math.round(grid.at[i])?ideal:d/cpb;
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
