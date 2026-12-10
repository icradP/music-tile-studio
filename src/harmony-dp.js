// Joint Two-Voice Dynamic Programming Harmony Arranger for C4-C5 (8 fixed-velocity tiles).
// Simultaneously optimizes (p_lead, p_harmony) over the 8 x 9 state space (p_harmony in {NONE, 0..7}),
// re-voicing accompaniment chords to prevent unison collisions, eliminate voice crossings,
// preserve harmonic quality, and produce smooth stepwise/third two-voice counterpoint.
import {EPS,tileMidi} from './model-core.js';
import {measuresOf} from './phrase-index.js';
import {CHORD_DEFS} from './chord-track.js';

const CHORD_CANDIDATES=['C','Dm','Em','F','G','Am','G7','Bdim'];

// Infer active chord quality & written bass pitch class for each harmonic window (half-bar or bar).
function buildHarmonicWindows(lead,harmonyPool,bars){
 const windows=[];
 let prevName='C';
 for(let bIdx=0;bIdx<bars.length;bIdx++){
   const bar=bars[bIdx],bStart=bar.beat,bEnd=bar.end,bLen=bEnd-bStart;
   // Subdivide 4/4 bars into 2-beat harmonic windows if distinct bass/harmony events appear in both halves;
   // subdivide into 1-beat windows if bass root actively changes every beat (e.g. C -> C -> F -> G in 1 bar!).
   const barHarm=harmonyPool.filter(h=>h.beat>=bStart-EPS&&h.beat<bEnd-EPS);
   const distinctBassBeats=new Set(barHarm.map(h=>Math.floor((h.beat-bStart)+EPS)));
   const step=bLen>=3.8?(distinctBassBeats.size>=3?1:(distinctBassBeats.size>=2?2:bLen)):bLen;

   for(let wStart=bStart;wStart<bEnd-EPS;wStart+=step){
     const wEnd=Math.min(bEnd,wStart+step);
     const wLead=lead.filter(n=>n.beat<wEnd-EPS&&n.beat+n.length>wStart+EPS);
     const wHarm=barHarm.filter(n=>n.beat<wEnd-EPS&&n.beat+n.length>wStart+EPS);
     if(!wLead.length&&!wHarm.length){
       const def=CHORD_DEFS[prevName]||CHORD_DEFS.C;
       windows.push({start:wStart,end:wEnd,barIdx:bIdx,name:prevName,tonesMod:def.tones.map(t=>t%7),writtenBassMod:null,hadUnisonOrCross:false});
       continue;
     }
     const lowestBass=wHarm.length?wHarm.reduce((a,b)=>(b.midi??48)<(a.midi??48)?b:a):null;
     const bassMod=lowestBass!==null?(lowestBass.tilePitch%7):null;

     let best=prevName,bestScore=-Infinity;
     for(const name of CHORD_CANDIDATES){
       const tones=CHORD_DEFS[name].tones.map(t=>t%7);
       let score=0;
       if(bassMod!==null){
         if(bassMod===tones[0])score+=2.4;
         else if(bassMod===tones[2])score+=1.0;
         else if(bassMod===tones[1])score+=0.85;
         else score-=0.9;
       }
       for(const n of wLead){
         const pm=n.tilePitch%7;
         const ov=Math.max(0.15,Math.min(wEnd,n.beat+n.length)-Math.max(wStart,n.beat));
         if(pm===tones[0])score+=ov*1.2;
         else if(pm===tones[1])score+=ov*1.15;
         else if(pm===tones[2])score+=ov*1.0;
         else if(tones[3]!==undefined&&pm===tones[3])score+=ov*0.8;
         else score-=ov*0.45;
       }
       for(const h of wHarm){
         if(h.synthetic)continue;
         const pm=h.tilePitch%7;
         const ov=Math.max(0.1,Math.min(wEnd,h.beat+h.length)-Math.max(wStart,h.beat));
         if(tones.includes(pm))score+=ov*0.75;
         else score-=ov*0.35;
       }
       if(bIdx===bars.length-1&&wEnd>=bEnd-EPS&&name==='C')score+=0.45;
       if(name==='Bdim')score-=0.45;
       if(name==='G7')score-=0.12;
       if(score>bestScore){bestScore=score;best=name}
     }
     prevName=best;
     const tonesMod=CHORD_DEFS[best].tones.map(t=>t%7);
     windows.push({
       start:wStart,
       end:wEnd,
       barIdx:bIdx,
       name:best,
       tonesMod,
       rootMod:tonesMod[0],
       thirdMod:tonesMod[1],
       fifthMod:tonesMod[2],
       writtenBassMod:bassMod,
       writtenBassPitch:lowestBass?.tilePitch??null
     });
   }
 }
 return windows;
}

function windowAt(windows,beat){
 for(let i=windows.length-1;i>=0;i--){
   if(beat>=windows[i].start-EPS)return windows[i];
 }
 return windows[0];
}

// Joint Two-Voice 8x9 Viterbi Dynamic Programming Solver
export function arrangeJointHarmonyDP(rawLead,harmonyPool,measures,totalBeats,cfg={}){
 const bpm=Math.max(20,Number(cfg.bpm)||116.4),speed=Math.max(4,Number(cfg.speed)||19.4);
 const cpb=speed*60/bpm;
 const minDyadGapBeats=4.05/cpb;

 const leadSorted=[...rawLead].sort((a,b)=>a.beat-b.beat);
 const bars=measures?.length?measures:measuresOf({notes:[...leadSorted,...harmonyPool],beats:totalBeats});
 if(!bars.length)return {lead:[],backing:[],dpAudit:{revoicedNotes:0,avoidedCollisions:0}};

 const windows=buildHarmonicWindows(leadSorted,harmonyPool,bars);

 // Build unified step timeline:
 // - Every lead attack is a step (kind: 'attack')
 // - Inside sustained lead notes (>= 1.6 beats) or rests (>= 1.0 beat), add harmonic pulse steps (kind: 'hold' | 'rest')
 const steps=[];
 for(const bar of bars){
   const bStart=bar.beat,bEnd=bar.end,bLen=bEnd-bStart;
   const barLeadAttacks=leadSorted.filter(n=>n.beat>=bStart-EPS&&n.beat<bEnd-EPS);
   const denseBar=barLeadAttacks.length>6||barLeadAttacks.some(n=>n.length<=0.26);

   for(const ln of barLeadAttacks){
     const rel=ln.beat-bStart;
     const onQuarter=Math.abs(rel-Math.round(rel))<0.06;
     const onHalfBar=Math.abs(rel)<0.06||(bLen>=3.8&&Math.abs(rel-2)<0.06);
     const hasWrittenBassHere=harmonyPool.some(h=>!h.synthetic&&Math.abs(h.beat-ln.beat)<0.08);
     const wantHarmony=(onHalfBar||(onQuarter&&!denseBar&&(hasWrittenBassHere||ln.length>=0.85)));
     steps.push({
       beat:ln.beat,
       barIdx:bars.indexOf(bar),
       barEnd:bEnd,
       kind:'attack',
       leadNote:ln,
       wantHarmony,
       strong:onHalfBar
     });
   }

   // Add gentle harmonic support pulses during long holds or rests
   for(let off=0;off<bLen-0.4;off+=1.0){
     const b=+(bStart+off).toFixed(6);
     if(barLeadAttacks.some(n=>Math.abs(n.beat-b)<0.12))continue;
     const sounding=leadSorted.find(n=>n.beat<b-EPS&&n.beat+n.length>b+EPS);
     const prevL=leadSorted.findLast(n=>n.beat<=b+EPS);
     const nextL=leadSorted.find(n=>n.beat>b+EPS);
     const sincePrev=prevL?b-prevL.beat:Infinity;
     const untilNext=nextL?nextL.beat-b:bEnd-b;
     if(sounding){
       if(sounding.length>=1.55-EPS&&sincePrev>=0.95-EPS&&untilNext>=0.75-EPS){
         steps.push({beat:b,barIdx:bars.indexOf(bar),barEnd:bEnd,kind:'hold',heldLead:sounding,wantHarmony:true,strong:off===0||off===2});
       }
     }else{
       const restLen=prevL?(nextL?nextL.beat-(prevL.beat+prevL.length):bEnd-(prevL.beat+prevL.length)):untilNext;
       if(restLen>=0.95-EPS&&sincePrev>=0.65-EPS&&untilNext>=0.65-EPS){
         steps.push({beat:b,barIdx:bars.indexOf(bar),barEnd:bEnd,kind:'rest',prevLead:prevL,nextLead:nextL,wantHarmony:true,strong:off===0||off===2});
       }
     }
   }
 }

 steps.sort((a,b)=>a.beat-b.beat);
 if(!steps.length)return {lead:[],backing:[],dpAudit:{revoicedNotes:0,avoidedCollisions:0}};

 // Physical 4x4 2-lane dyad admissibility:
 // A 2-tile simultaneous dyad at step[i] requires >= 4.05 cells before & after adjacent onsets (except beat 0 start).
 const canHaveSecondVoice=steps.map((st,i)=>{
   if(st.kind!=='attack')return (i===0||(st.beat-steps[i-1].beat)>=minDyadGapBeats-EPS)&&(i===steps.length-1||(steps[i+1].beat-st.beat)>=minDyadGapBeats-EPS);
   const prevOk=st.beat<EPS||(i===0)||(st.beat-steps[i-1].beat)>=minDyadGapBeats-EPS;
   const nextOk=(i===steps.length-1)||(steps[i+1].beat-st.beat)>=minDyadGapBeats-EPS;
   return prevOk&&nextOk;
 });

 // Build candidate (p1, p2) pairs at each step t:
 // State at step t is { p1, p2, lastP2 } where p2 === -1 means solo/no new harmony attack.
 const stepStates=steps.map((st,t)=>{
   const p1Opts=[];
   if(st.kind==='attack'){
     const tp=st.leadNote.tilePitch;
     // Allow Joint DP to choose C4 (0) vs C5 (7) jointly with harmony & melodic contour
     if(tp===0||tp===7)p1Opts.push(0,7);
     else p1Opts.push(tp);
   }else if(st.kind==='hold'){
     p1Opts.push(st.heldLead.tilePitch);
   }else{
     p1Opts.push(-1); // rest in lead
   }

   const allowP2=canHaveSecondVoice[t];
   const pairs=[];
   for(const p1 of p1Opts){
     pairs.push({p1,p2:-1});
     if(!allowP2)continue;
     const ceiling=st.kind==='rest'
       ?Math.min(7,Math.max(st.nextLead?.tilePitch??6,st.prevLead?.tilePitch??6))
       :p1;
     // Strict anti-crossing & anti-unison: p2 < ceiling (and p2 <= ceiling - 2 preferred, ceiling <= 1 stays solo)
     if(ceiling<2)continue;
     for(let p2=0;p2<=ceiling-2;p2++){
       pairs.push({p1,p2});
     }
   }

   // Expand with lastP2 memory (-1..7) so voice-leading across solo steps is globally exact
   const states=[];
   for(const {p1,p2} of pairs){
     if(p2>=0){
       states.push({p1,p2,lastP2:p2});
     }else{
       for(let lp=-1;lp<=6;lp++)states.push({p1,p2:-1,lastP2:lp});
     }
   }
   return states;
 });

 function emissionCost(t,p1,p2){
   const st=steps[t],win=windowAt(windows,st.beat);
   let cost=0;

   // 1. Lead pitch register loyalty (when Do has 0 vs 7 choice)
   if(st.kind==='attack'&&(p1===0||p1===7)){
     if(p1!==st.leadNote.tilePitch)cost+=0.35;
   }

   // 2. Rhythm & density gating (when to play dyad vs solo)
   if(p2===-1){
     if(st.kind==='rest'||st.kind==='hold')return cost+1.6;
     if(st.wantHarmony&&p1>=2&&canHaveSecondVoice[t])cost+=(st.strong?3.1:2.2);
     return cost;
   }

   if(!st.wantHarmony&&st.kind==='attack')cost+=3.4;

   // 3. Chord quality faithfulness
   const pm2=p2%7,pm1=p1>=0?(p1%7):-1;
   if(pm2===win.rootMod||pm2===win.thirdMod)cost+=0.0;
   else if(pm2===win.fifthMod)cost+=0.24;
   else if(win.tonesMod.includes(pm2))cost+=0.48;
   else cost+=4.8;

   // Complete triad color (Root + 3rd sounding together across the two voices)
   if(pm1>=0&&((pm1===win.rootMod&&pm2===win.thirdMod)||(pm1===win.thirdMod&&pm2===win.rootMod))){
     cost-=0.38;
   }

   // Loyalty to composer's written bass pitch class when consonant & non-colliding
   if(win.writtenBassMod!==null&&pm2===win.writtenBassMod){
     cost-=0.24;
   }

   // 4. Vertical interval consonance between Voice 1 & Voice 2
   if(p1>=0){
     const gap=p1-p2;
     if(gap===2)cost+=0.0;           // 3rd: sweetest two-voice consonance
     else if(gap===5)cost+=0.12;     // 6th: warm imperfect consonance
     else if(gap===4)cost+=0.34;     // 5th: open consonance
     else if(gap===7)cost+=0.38;     // Octave (C4 + C5)
     else if(gap===3)cost+=(pm1===win.rootMod||pm2===win.rootMod)?0.36:0.85; // 4th (clean on 2nd-inversion / G: D4+G4)
     else if(gap===6)cost+=2.6;      // 7th: avoid harshness unless 7th chord
     else cost+=8.0;                 // 2nd or unison: forbidden
   }else{
     // Pure rest pulse: prefer warm lower-middle register (0..4)
     cost+=p2*0.08;
   }
   return cost;
 }

 const T=steps.length;
 const dp=stepStates.map(list=>Array(list.length).fill(Infinity));
 const par=stepStates.map(list=>Array(list.length).fill(0));

 for(let s=0;s<stepStates[0].length;s++){
   const st0=stepStates[0][s];
   if(st0.p2===-1&&st0.lastP2!==-1)continue;
   dp[0][s]=emissionCost(0,st0.p1,st0.p2);
 }

 for(let t=1;t<T;t++){
   const prevStep=steps[t-1],curStep=steps[t];
   const dt=curStep.beat-prevStep.beat;
   const prevList=stepStates[t-1],curList=stepStates[t];

   // Index previous states by their outgoing (p1, lastP2, p2) for fast transition lookup
   for(let cs=0;cs<curList.length;cs++){
     const cur=curList[cs];
     const emit=emissionCost(t,cur.p1,cur.p2);

     for(let ps=0;ps<prevList.length;ps++){
       if(!Number.isFinite(dp[t-1][ps]))continue;
       const prev=prevList[ps];
       if(cur.p2===-1&&cur.lastP2!==prev.lastP2)continue;

       let trans=0;
       // A. Lead melodic contour continuity (when both steps carry a lead pitch & Do had 0/7 choice)
       if(curStep.kind==='attack'&&prevStep.kind==='attack'&&dt<2.5&&(cur.p1===0||cur.p1===7||prev.p1===0||prev.p1===7)){
         const mPrev=prevStep.leadNote.midi??(60+prevStep.leadNote.tilePitch);
         const mCur=curStep.leadNote.midi??(60+curStep.leadNote.tilePitch);
         const dOrig=mCur-mPrev;
         const dTile=tileMidi[cur.p1]-tileMidi[prev.p1];
         if(dOrig===0&&cur.p1!==prev.p1)trans+=8.0;
         else if(dOrig!==0&&dOrig*dTile<=0)trans+=12.0;
       }

       // B. Lower-voice counterpoint smoothness & stagnation avoidance
       if(cur.p2>=0&&prev.lastP2>=0&&dt<4.5){
         const jump=Math.abs(cur.p2-prev.lastP2);
         if(jump===1||jump===2){
           trans+=0.05*(jump-1); // smooth stepwise or 3rd voice-leading!
         }else if(jump===0){
           // When melody moves, repeating the exact same bass tile sounds static; encourage re-voicing (e.g. C4 -> E4)!
           const leadMoved=cur.p1!==prev.p1;
           trans+=leadMoved?0.72:0.25;
         }else{
           trans+=0.28*(jump-2); // penalize wide bass leaps
         }
         // Contrary motion reward
         if(cur.p1>=0&&prev.p1>=0&&(cur.p1-prev.p1)*(cur.p2-prev.lastP2)<0){
           trans-=0.16;
         }
         // Parallel fifths penalty
         if(prev.p2>=0&&cur.p1>=0&&prev.p1>=0&&(prev.p1-prev.p2)===4&&(cur.p1-cur.p2)===4&&cur.p1!==prev.p1){
           trans+=1.1;
         }
       }

       // C. Physical 3-onset 4x4 clearance check for consecutive single notes
       if(t>=2&&cur.p2===-1&&prev.p2===-1&&(curStep.beat-steps[t-2].beat)*cpb<4.05){
         // Allowed only if steps[t-2] was NOT a 2-note dyad (already enforced by canHaveSecondVoice[t-2])
       }

       const total=dp[t-1][ps]+emit+trans;
       if(total<dp[t][cs]){dp[t][cs]=total;par[t][cs]=ps}
     }
   }
 }

 let bestIdx=0;
 for(let s=1;s<stepStates[T-1].length;s++){
   if(dp[T-1][s]<dp[T-1][bestIdx])bestIdx=s;
 }
 const chosen=Array(T);
 let cursor=bestIdx;
 for(let t=T-1;t>=0;t--){
   chosen[t]=stepStates[t][cursor];
   cursor=par[t][cursor];
 }

 const outLead=[],outBacking=[];
 let revoicedNotes=0,avoidedCollisions=0;
 for(let t=0;t<T;t++){
   const st=steps[t],ch=chosen[t],win=windowAt(windows,st.beat);
   if(st.kind==='attack'){
     outLead.push({...st.leadNote,tilePitch:ch.p1});
   }
   if(ch.p2>=0){
     const nextHarmonyStep=steps.slice(t+1).find((nx,k)=>chosen[t+1+k].p2>=0||nx.barIdx!==st.barIdx);
     const dur=Math.max(0.5,Math.min(st.barEnd-st.beat,nextHarmonyStep?nextHarmonyStep.beat-st.beat:1.5));
     const rawAtBeat=harmonyPool.filter(h=>!h.synthetic&&Math.abs(h.beat-st.beat)<0.15);
     const matchedWritten=rawAtBeat.find(h=>h.tilePitch===ch.p2);
     const hadCollisionOrCross=rawAtBeat.length>0&&rawAtBeat.every(h=>h.tilePitch>=ch.p1);
     if(hadCollisionOrCross)avoidedCollisions++;
     if(!matchedWritten)revoicedNotes++;
     if(matchedWritten){
       outBacking.push({...matchedWritten,beat:st.beat,length:Math.min(matchedWritten.length,st.barEnd-st.beat),revoiced:false,chord:win.name});
     }else{
       outBacking.push({
         beat:st.beat,
         length:dur,
         tilePitch:ch.p2,
         midi:48+tileMidi[ch.p2]-60,
         bar:st.barIdx,
         barNum:st.barIdx+1,
         synthetic:true,
         revoiced:true,
         chord:win.name
       });
     }
   }
 }

 return {
   lead:outLead,
   backing:outBacking,
   dpAudit:{
     revoicedNotes,
     avoidedCollisions
   }
 };
}
