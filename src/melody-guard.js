// Single-octave melody protection & accompaniment thinning for 8-key fixed-velocity tiles.
// In a single octave (C4-C5) with no velocity dynamics, any accompaniment note folded
// to >= the active melody pitch hijacks high-voice perception and masks the tune.
import {EPS,groupOnsets} from './model-core.js';
import {measuresOf} from './phrase-index.js';
import {CHORD_DEFS} from './chord-track.js';
import {arrangeJointHarmonyDP} from './harmony-dp.js';

export const TEXTURE_MODES=Object.freeze({
 'melody-first':['突出主旋律·轻伴奏','严禁伴奏音高于主旋律；旋律密集处只留强拍低音，长音与休止处轻补分解音。'],
 'harmony-dp':['和声增强','8×9 联合动态规划双声部重配音：结合旋律走向与原曲和弦性质重新生成平滑对位低音，消除同音冲突与越顶。'],
 'music-box':['八音盒编曲','纸带八音盒算法：防同齿卡顿、强拍 1～2 小格错位拨音、长音与休止织入低位水晶分解和弦，利用钢琴余音自然成和声。'],
 solo:['纯主旋律','只保留单线条主旋律铺砖，剔除伴奏与内声部填充音。'],
 full:['原谱全双轨','完整保留原谱双轨与多音和弦，全部折叠进单八度铺砖。']
});

const qBeat=b=>Math.round(b*1e6);

function chooseLeadHand(items,preferred='auto'){
 if(preferred==='0'||preferred===0)return 0;
 if(preferred==='1'||preferred===1)return 1;
 const h0=items.filter(w=>w.hand===0),h1=items.filter(w=>w.hand===1);
 if(!h0.length)return 1;
 if(!h1.length)return 0;
 const avg0=h0.reduce((s,w)=>s+w.midi,0)/h0.length;
 const avg1=h1.reduce((s,w)=>s+w.midi,0)/h1.length;
 return avg1>avg0+5?1:0;
}

// Extract monophonic skyline from candidate notes while routing lower simultaneous
// chord tones and lower polyphonic inner voices to the harmony pool.
function splitSkyline(candidates,harmonyOut){
 const groups=[];
 const sorted=[...candidates].sort((a,b)=>a.beat-b.beat||b.midi-a.midi||b.length-a.length);
 for(const w of sorted){
   const last=groups.at(-1);
   if(last&&Math.abs(last[0].beat-w.beat)<EPS)last.push(w);
   else groups.push([w]);
 }
 const skyline=[];
 for(const g of groups){
   const top=g[0];
   for(let i=1;i<g.length;i++)harmonyOut.push(g[i]);
   const prev=skyline.at(-1);
   if(prev&&prev.beat+prev.length>top.beat+EPS&&top.midi<prev.midi){
     const diffVoice=prev.voice&&top.voice&&prev.voice!==top.voice;
     const deepUnder=prev.beat+prev.length-top.beat>=0.5-EPS&&prev.midi-top.midi>=5;
     if(diffVoice||deepUnder){
       harmonyOut.push(top);
       continue;
     }
   }
   skyline.push(top);
 }
 return skyline;
}

// Score how well a lower tile pitch (0..7) supports a ceiling melody pitch (0..7).
// Lower return value = better consonance. Returns Infinity if forbidden (>= ceiling).
function harmonyRank(accPitch,ceilingPitch,requireThirdGap=true){
 const gap=ceilingPitch-accPitch;
 if(gap<(requireThirdGap?2:1))return Infinity;
 // Prefer 3rd (2), 5th (4), 6th (5), octave Do-Do' (7), 4th (3); penalize 7th (6) & 2nd (1)
 const intervalOrder={2:0,4:1,5:2,7:1,3:3,6:5,1:6};
 return intervalOrder[gap]??4;
}

function pickBestHarmony(candidates,ceilingPitch,requireThirdGap,prevAccPitch){
 let best=null,bestCost=Infinity;
 for(const c of candidates){
   const rank=harmonyRank(c.tilePitch,ceilingPitch,requireThirdGap);
   if(!Number.isFinite(rank))continue;
   const repeatPenalty=prevAccPitch!==null&&c.tilePitch===prevAccPitch?1.5:0;
   const distPenalty=c.timeDist*2.2;
   const midiBias=(c.midi??60)*0.01; // prefer lower true bass note on ties
   const cost=rank+repeatPenalty+distPenalty+midiBias;
   if(cost<bestCost){bestCost=cost;best=c}
 }
 return best;
}

function selectLightBacking(lead,harmonyPool,measures,totalBeats){
 if(!harmonyPool.length)return [];
 const bars=measures?.length?measures:measuresOf({notes:[...lead,...harmonyPool],beats:totalBeats});
 const leadSorted=[...lead].sort((a,b)=>a.beat-b.beat);
 const kept=[];
 let lastAccBeat=-Infinity,prevAccPitch=null;

 for(const bar of bars){
   const bStart=bar.beat,bEnd=bar.end,bLen=bEnd-bStart;
   const barLead=leadSorted.filter(n=>n.beat<bEnd-EPS&&n.beat+n.length>bStart+EPS);
   const barHarmony=harmonyPool.filter(n=>n.beat>=bStart-EPS&&n.beat<bEnd-EPS);
   if(!barHarmony.length)continue;

   // Pure intro / interlude measure with zero overlapping lead melody:
   // keep a clean monophonic skyline spaced >= 0.5 beat so intros play naturally.
   if(!barLead.length){
     const introLine=splitSkyline(barHarmony,[]);
     for(const w of introLine){
       if(w.beat-lastAccBeat<0.5-EPS)continue;
       kept.push(w);
       lastAccBeat=w.beat;prevAccPitch=w.tilePitch;
     }
     continue;
   }

   const leadAttacksInBar=leadSorted.filter(n=>n.beat>=bStart-EPS&&n.beat<bEnd-EPS);
   const denseBar=leadAttacksInBar.length>6||leadAttacksInBar.some(n=>n.length<=0.26);

   // Collect candidate timestamps inside this bar: strong beats + actual harmony attack beats
   const strongOffsets=bLen>=3.9&&!denseBar?[0,2]:[0];
   const candBeats=new Map();
   for(const off of strongOffsets){
     const b=bStart+off;
     if(b<bEnd-EPS)candBeats.set(qBeat(b),{beat:b,strong:true});
   }
   for(const h of barHarmony){
     const k=qBeat(h.beat);
     if(!candBeats.has(k))candBeats.set(k,{beat:h.beat,strong:false});
   }

   const orderedBeats=[...candBeats.values()].sort((a,b)=>a.beat-b.beat);
   for(const {beat:b,strong} of orderedBeats){
     const attackingLead=leadSorted.find(n=>Math.abs(n.beat-b)<EPS);
     const soundingLead=attackingLead||leadSorted.find(n=>n.beat<b-EPS&&n.beat+n.length>b+EPS);
     const prevLead=leadSorted.findLast(n=>n.beat<=b+EPS);
     const nextLead=leadSorted.find(n=>n.beat>b+EPS);
     const nextGap=nextLead?nextLead.beat-b:bEnd-b;
     const prevSince=prevLead?b-prevLead.beat:Infinity;

     if(attackingLead){
       // Melody attacks on this beat: ONLY allow accompaniment on strong beats,
       // and strictly at least a 3rd below the melody tile pitch.
       if(!strong)continue;
       if(attackingLead.tilePitch<2)continue; // Do / Re stay unmasked solo
       const local=barHarmony
         .filter(h=>h.beat>=b-0.05-EPS&&h.beat<b+0.55+EPS||h.beat<b&&h.beat+h.length>b+EPS)
         .map(h=>({...h,timeDist:Math.abs(h.beat-b)}));
       const chosen=pickBestHarmony(local,attackingLead.tilePitch,true,null);
       if(chosen){
         kept.push({...chosen,beat:b,length:Math.min(chosen.length,bEnd-b)});
         lastAccBeat=b;prevAccPitch=chosen.tilePitch;
       }
       continue;
     }

     // Off-attack beat: ONLY fill during a genuinely long sustained melody note (>= 1.5 beats)
     // or a genuine melody rest (>= 1.0 beat), never between fast eighth/sixteenth notes.
     const inLongHold=Boolean(soundingLead&&soundingLead.length>=1.5-EPS&&prevSince>=0.95-EPS&&nextGap>=0.5-EPS);
     const inRestGap=Boolean(!soundingLead&&prevSince>=0.5-EPS&&(prevLead? (nextLead?nextLead.beat-(prevLead.beat+prevLead.length):bEnd-(prevLead.beat+prevLead.length))>=0.95-EPS : nextGap>=0.5-EPS)&&nextGap>=0.5-EPS);
     if(!inLongHold&&!inRestGap)continue;

     if(b-lastAccBeat<1.0-EPS)continue;

     // Strict pitch ceiling: below held melody, or below surrounding phrase register in rests
     const ceiling=soundingLead?soundingLead.tilePitch:Math.min(7,Math.max(nextLead?.tilePitch??7,prevLead?.tilePitch??7));
     if(ceiling<2)continue;
     const exact=barHarmony
       .filter(h=>Math.abs(h.beat-b)<0.05+EPS)
       .map(h=>({...h,timeDist:Math.abs(h.beat-b)}));
     const chosen=pickBestHarmony(exact,ceiling,true,prevAccPitch);
     if(chosen){
       kept.push({...chosen,beat:b,length:Math.min(chosen.length,nextLead?nextLead.beat-b:bEnd-b)});
       lastAccBeat=b;prevAccPitch=chosen.tilePitch;
     }
   }
 }
 return kept;
}

function inferBarChordTones(barLead,barIdx,totalBars,prevChord){
 const candidates=['C','F','G','Am','Dm','Em','G7'];
 if(!barLead.length)return {name:prevChord||'C',tones:[0,2,4]};
 let best='C',bestScore=-Infinity;
 for(const name of candidates){
   const tones=CHORD_DEFS[name].tones.map(t=>t%7);
   let s=0;
   for(const n of barLead){
     const p=n.tilePitch%7,w=Math.max(0.25,n.length);
     if(p===tones[0])s+=w*1.18;
     else if(p===tones[1])s+=w*1.08;
     else if(p===tones[2])s+=w*0.95;
     else if(tones[3]!==undefined&&p===tones[3])s+=w*0.82;
     else s-=w*0.45;
   }
   if(barIdx===totalBars-1&&name==='C')s+=0.6;
   if(barIdx===0&&(name==='C'||name==='Am'))s+=0.3;
   if(name===prevChord&&totalBars>2)s-=0.16;
   if(s>bestScore){bestScore=s;best=name}
 }
 const raw=CHORD_DEFS[best].tones;
 const expanded=[...new Set(raw.flatMap(t=>t===7?[0,7]:[t]))].sort((a,b)=>a-b);
 return {name:best,tones:expanded};
}

// Verify both 2-lane 4x4 physical brick clearance (d[k] - d[k-2] >= 4 cells)
// and mechanical paper-strip same-tooth reset clearance (|dt| * cpb >= 4 cells).
function canInsertMusicBoxPluck(scheduled,beat,pitch,cpb,minSameTooth,allowSimultaneous=false){
 if(beat<-EPS)return false;
 for(const e of scheduled){
   const dt=Math.abs(e.beat-beat);
   if(e.pitch===pitch&&dt<minSameTooth-EPS)return false;
   if(!allowSimultaneous&&dt*cpb<1.05)return false;
   if(allowSimultaneous&&dt>EPS&&dt*cpb<1.05)return false;
 }
 const byBeat=new Map();
 for(const e of scheduled){
   const k=qBeat(e.beat);
   const g=byBeat.get(k);
   if(g)g.count++;else byBeat.set(k,{beat:e.beat,count:1});
 }
 const tk=qBeat(beat);
 if(byBeat.has(tk)){
   if(!allowSimultaneous)return false;
   const g=byBeat.get(tk);
   if(g.count>=2)return false;
   g.count++;
 }else{
   byBeat.set(tk,{beat,count:1});
 }
 const ts=[...byBeat.values()].sort((a,b)=>a.beat-b.beat);
 const idx=ts.findIndex(x=>qBeat(x.beat)===tk);
 const lo=Math.max(1,idx-2),hi=Math.min(ts.length-1,idx+2);
 for(let i=lo;i<=hi;i++){
   const gapCells=(ts[i].beat-ts[i-1].beat)*cpb;
   if(gapCells<1.02)return false;
   if((ts[i].count>=2||ts[i-1].count>=2)&&gapCells<4.05)return false;
   if(i>=2&&(ts[i].beat-ts[i-2].beat)*cpb<4.05)return false;
 }
 return true;
}

// Paper-strip music-box automatic arranger:
// 1. Enforces comb same-tooth reset spacing on ornamental repeats.
// 2. Simplifies thick chords to a single warm consonant tone strictly below the melody.
// 3. Staggers strong-beat plucks by 1-2 grid cells (~55-100 ms upward harp/music-box roll).
// 4. Weaves crystalline upward arpeggios during long melody sustains and rests.
function arrangeMusicBox(rawLead,harmonyPool,measures,totalBeats,cfg={}){
 const bpm=Math.max(20,Number(cfg.bpm)||116.4),speed=Math.max(4,Number(cfg.speed)||19.4);
 const cpb=speed*60/bpm;
 const minSameTooth=Math.max(0.24,4.05/cpb);
 const staggerCells=cpb>=8?2:1;
 const staggerBeats=+(staggerCells/cpb).toFixed(6);
 const arpStep=cpb>=8.2?0.5:1.0;

 const leadSorted=[...rawLead].sort((a,b)=>a.beat-b.beat);
 const lead=[];
 let toothFiltered=0;
 for(const w of leadSorted){
   const prev=lead.at(-1);
   if(prev&&prev.tilePitch===w.tilePitch&&(w.beat-prev.beat)<minSameTooth-EPS){
     prev.length=Math.max(prev.length,w.beat+w.length-prev.beat);
     toothFiltered++;
     continue;
   }
   lead.push({...w});
 }

 const bars=measures?.length?measures:measuresOf({notes:[...lead,...harmonyPool],beats:totalBeats});
 const scheduled=lead.map(w=>({beat:w.beat,pitch:w.tilePitch,role:'lead'}));
 const backing=[],staggerPairs=[];
 let staggeredPlucks=0,arpeggioNotes=0,prevChord='C',prevAccPitch=null;

 for(let bIdx=0;bIdx<bars.length;bIdx++){
   const bar=bars[bIdx],bStart=bar.beat,bEnd=bar.end,bLen=bEnd-bStart;
   const barLead=lead.filter(n=>n.beat<bEnd-EPS&&n.beat+n.length>bStart+EPS);
   let barHarmony=harmonyPool.filter(n=>n.beat>=bStart-EPS&&n.beat<bEnd-EPS);
   const inferred=inferBarChordTones(barLead,bIdx,bars.length,prevChord);
   prevChord=inferred.name;

   const synthPool=inferred.tones.map(t=>({
     beat:bStart,
     length:Math.min(2.2,bLen),
     tilePitch:t,
     midi:48+t,
     bar:bIdx,
     barNum:bIdx+1,
     synthetic:true
   }));
   if(!barHarmony.length)barHarmony=synthPool;

   if(!barLead.length){
     const introLine=splitSkyline(barHarmony,[]);
     for(const w of introLine){
       if(canInsertMusicBoxPluck(scheduled,w.beat,w.tilePitch,cpb,minSameTooth,false)){
         const sustain=Math.min(2.2,Math.max(w.length,bEnd-w.beat));
         backing.push({...w,length:sustain,boxKind:'arpeggio'});
         scheduled.push({beat:w.beat,pitch:w.tilePitch,role:'backing'});
         arpeggioNotes++;prevAccPitch=w.tilePitch;
       }
     }
     continue;
   }

   const leadAttacks=lead.filter(n=>n.beat>=bStart-EPS&&n.beat<bEnd-EPS);
   const denseBar=leadAttacks.length>6||leadAttacks.some(n=>n.length<=0.26);
   const strongOffsets=bLen>=3.9&&!denseBar?[0,2]:[0];

   for(const off of strongOffsets){
     const b=bStart+off;
     if(b>=bEnd-EPS)continue;
     const attacking=lead.find(n=>Math.abs(n.beat-b)<EPS);
     if(!attacking||attacking.tilePitch<2)continue;
     const local=[
       ...barHarmony.filter(h=>h.beat>=b-0.1-EPS&&h.beat<b+0.6+EPS||h.beat<b&&h.beat+h.length>b+EPS),
       ...synthPool
     ].map(h=>({...h,timeDist:h.synthetic?0.25:Math.abs(h.beat-b)}));

     const ranked=[...local]
       .filter(c=>Number.isFinite(harmonyRank(c.tilePitch,attacking.tilePitch,true)))
       .sort((a,c)=>{
         const ca=harmonyRank(a.tilePitch,attacking.tilePitch,true)+a.timeDist*1.8+(a.midi??48)*0.01;
         const cc=harmonyRank(c.tilePitch,attacking.tilePitch,true)+c.timeDist*1.8+(c.midi??48)*0.01;
         return ca-cc;
       });
     const seenP=new Set(),uniqueCands=[];
     for(const c of ranked){if(!seenP.has(c.tilePitch)){seenP.add(c.tilePitch);uniqueCands.push(c)}}

     for(const cand of uniqueCands){
       const early=+(b-staggerBeats).toFixed(6);
       const late=+(b+staggerBeats).toFixed(6);
       let placedBeat=null,isStaggered=false;
       if(early>=0.02&&canInsertMusicBoxPluck(scheduled,early,cand.tilePitch,cpb,minSameTooth,false)){
         placedBeat=early;isStaggered=true;
       }else if(late<bEnd-0.1&&canInsertMusicBoxPluck(scheduled,late,cand.tilePitch,cpb,minSameTooth,false)){
         placedBeat=late;isStaggered=true;
       }else if(canInsertMusicBoxPluck(scheduled,b,cand.tilePitch,cpb,minSameTooth,true)){
         placedBeat=b;isStaggered=false;
       }
       if(placedBeat!==null){
         const sustain=Math.min(2.4,Math.max(1.2,bEnd-placedBeat));
         backing.push({...cand,beat:placedBeat,length:sustain,boxKind:isStaggered?'pluck':'anchor'});
         scheduled.push({beat:placedBeat,pitch:cand.tilePitch,role:'backing'});
         if(isStaggered){
           staggeredPlucks++;
           staggerPairs.push({pluckBeat:placedBeat,pluckPitch:cand.tilePitch,leadBeat:b,leadPitch:attacking.tilePitch});
         }
         prevAccPitch=cand.tilePitch;
         break;
       }
     }
   }

   let arpDir=0;
   for(let b=bStart+arpStep;b<bEnd-arpStep*0.4;b=+(b+arpStep).toFixed(6)){
     const attacking=lead.find(n=>Math.abs(n.beat-b)<0.08);
     if(attacking)continue;
     const sounding=lead.find(n=>n.beat<b-EPS&&n.beat+n.length>b+EPS);
     const prevLead=lead.findLast(n=>n.beat<=b+EPS);
     const nextLead=lead.find(n=>n.beat>b+EPS);
     const sincePrev=prevLead?b-prevLead.beat:Infinity;
     const untilNext=nextLead?nextLead.beat-b:bEnd-b;

     const inSustain=Boolean(sounding&&sounding.length>=1.2-EPS&&sincePrev>=arpStep-EPS&&untilNext>=arpStep*0.8-EPS);
     const restSpan=prevLead?(nextLead?nextLead.beat-(prevLead.beat+prevLead.length):bEnd-(prevLead.beat+prevLead.length)):untilNext;
     const inRest=Boolean(!sounding&&restSpan>=0.75-EPS&&sincePrev>=arpStep*0.8-EPS&&untilNext>=arpStep*0.8-EPS);
     if(!inSustain&&!inRest)continue;

     const ceiling=sounding?sounding.tilePitch:Math.min(7,Math.max(nextLead?.tilePitch??6,prevLead?.tilePitch??6));
     if(ceiling<2)continue;

     const exactWritten=barHarmony.filter(h=>!h.synthetic&&Math.abs(h.beat-b)<0.08&&h.tilePitch<=ceiling-2);
     const pool=(exactWritten.length?[...exactWritten,...synthPool]:synthPool)
       .filter(h=>h.tilePitch<=ceiling-2);
     const availP=[...new Set(pool.map(h=>h.tilePitch))].sort((a,c)=>a-c);
     if(!availP.length)continue;

     const orderedP=arpDir%2===1?[...availP].reverse():availP;
     const preferNonRepeat=[...orderedP.filter(p=>p!==prevAccPitch),...orderedP.filter(p=>p===prevAccPitch)];
     for(const p of preferNonRepeat){
       if(canInsertMusicBoxPluck(scheduled,b,p,cpb,minSameTooth,false)){
         const src=pool.find(h=>h.tilePitch===p)||synthPool[0];
         const sustain=Math.min(2.2,Math.max(1.0,bEnd-b));
         backing.push({...src,tilePitch:p,beat:b,length:sustain,boxKind:'arpeggio'});
         scheduled.push({beat:b,pitch:p,role:'backing'});
         arpeggioNotes++;prevAccPitch=p;arpDir++;
         break;
       }
     }
   }
 }

 const byTooth=Array.from({length:8},()=>[]);
 for(const e of scheduled)if(e.pitch>=0&&e.pitch<8)byTooth[e.pitch].push(e.beat);
 let minToothCells=Infinity;
 for(const list of byTooth){
   list.sort((a,b)=>a-b);
   for(let i=1;i<list.length;i++){
     const cells=(list[i]-list[i-1])*cpb;
     if(cells>EPS&&cells<minToothCells)minToothCells=cells;
   }
 }
 return {
   lead,
   backing,
   stripAudit:{
     staggerCells,
     staggeredPlucks,
     arpeggioNotes,
     toothFiltered,
     minSameToothCells:Number.isFinite(minToothCells)?+(minToothCells.toFixed(1)):null,
     staggerPairs
   }
 };
}

export function applyPianoTexture(slice,mode='melody-first',options={}){
 if(!slice||mode==='full'||!slice.notes?.length)return slice;
 const leadHand=chooseLeadHand(slice.source||[],options.melodySource);
 const items=[];
 for(const q of slice.notes){
   if(q.written?.length){
     for(const w of q.written)items.push({...w,tilePitch:q.pitch,barNum:q.bar,partLabel:q.part});
   }else{
     items.push({hand:0,midi:60+q.pitch,voice:'1',beat:q.beat,length:q.length,bar:(q.bar||1)-1,label:String(q.bar||1),tilePitch:q.pitch,barNum:q.bar||1,partLabel:q.part||'上谱表'});
   }
 }
 const leadCandidates=items.filter(w=>w.hand===leadHand);
 const otherCandidates=items.filter(w=>w.hand!==leadHand);
 const harmonyPool=[...otherCandidates];
 let lead=leadCandidates.length?splitSkyline(leadCandidates,harmonyPool):splitSkyline(otherCandidates,[]);

 let backing=[],stripAudit=null,dpAudit=null;
 if(mode==='melody-first'){
   backing=leadCandidates.length?selectLightBacking(lead,harmonyPool,slice.measures,slice.beats):[];
 }else if(mode==='harmony-dp'){
   const dpRes=arrangeJointHarmonyDP(lead,harmonyPool,slice.measures,slice.beats,options.cfg);
   lead=dpRes.lead;backing=dpRes.backing;dpAudit=dpRes.dpAudit;
 }else if(mode==='music-box'){
   const box=arrangeMusicBox(lead,harmonyPool,slice.measures,slice.beats,options.cfg);
   lead=box.lead;backing=box.backing;stripAudit=box.stripAudit;
 }else if(mode==='solo'&&leadCandidates.length){
   backing=[];
 }

 const selected=[
   ...lead.map(w=>({w,role:'lead'})),
   ...backing.map(w=>({w,role:'backing'}))
 ].sort((a,b)=>a.w.beat-b.w.beat||(a.role==='lead'?0:1)||a.w.tilePitch-b.w.tilePitch);

 const notes=[],byKey=new Map();
 let merged=0,crossed=0;
 for(const {w,role} of selected){
   const partName=role==='lead'?'主旋律':(w.revoiced?'重配和声':w.boxKind==='pluck'?'八音盒拨音':w.boxKind==='arpeggio'?'八音盒分解':'轻伴奏');
   const k=qBeat(w.beat)+'/'+w.tilePitch;
   const old=byKey.get(k);
   const cleanW={...w};
   const isSynth=!!cleanW.synthetic;
   const isRevoiced=!!cleanW.revoiced;
   delete cleanW.tilePitch;delete cleanW.barNum;delete cleanW.partLabel;delete cleanW.synthetic;delete cleanW.boxKind;delete cleanW.timeDist;delete cleanW.revoiced;delete cleanW.chord;
   if(old){
     if(!old.part.includes(partName))old.part+='＋'+partName;
     old.length=Math.max(old.length,w.length);
     if(!isSynth)old.written.push(cleanW);
     if(!old.parts.some(p=>p.role===role))old.parts.push({role,part:partName,pitch:w.tilePitch,beat:w.beat,length:w.length,boxKind:w.boxKind||null,revoiced:isRevoiced});
     merged++;
   }else{
     const q={
       id:notes.length+1,
       pitch:w.tilePitch,
       beat:w.beat,
       length:w.length,
       bar:w.barNum??((w.bar??0)+1),
       part:partName,
       parts:[{role,part:partName,pitch:w.tilePitch,beat:w.beat,length:w.length,boxKind:w.boxKind||null,revoiced:isRevoiced}],
       written:isSynth?[]:[cleanW]
     };
     notes.push(q);
     byKey.set(k,q);
   }
 }
 // Audit suppressed notes count for transparent UI feedback
 const dropped=Math.max(0,(slice.source?.length||items.length)-selected.length);
 for(const g of groupOnsets(notes)){
   const l=g.find(n=>n.parts?.some(p=>p.role==='lead'));
   const b=g.filter(n=>!n.parts?.some(p=>p.role==='lead'));
   if(l&&b.some(x=>x.pitch>=l.pitch))crossed++;
 }
 const maxBeat=notes.reduce((m,n)=>Math.max(m,n.beat+n.length),slice.beats||0);
 return {
   ...slice,
   notes,
   beats:Math.max(slice.beats||0,maxBeat),
   merged,
   texture:{
     mode,
     name:TEXTURE_MODES[mode]?.[0]||mode,
     leadNotes:lead.length,
     backingNotes:backing.length,
     droppedNotes:dropped,
     voiceCrossings:crossed,
     ...(stripAudit?{stripAudit}:{}),
     ...(dpAudit?{dpAudit}:{})
   },
   ...(slice.adaptation?{adaptation:{
     ...slice.adaptation,
     textureMode:mode,
     leadNotes:lead.length,
     backingNotes:backing.length,
     droppedNotes:dropped,
     ...(stripAudit?{stripAudit:{staggerCells:stripAudit.staggerCells,staggeredPlucks:stripAudit.staggeredPlucks,arpeggioNotes:stripAudit.arpeggioNotes,minSameToothCells:stripAudit.minSameToothCells}}:{}),
     ...(dpAudit?{dpAudit}:{})
   }}:{})
 };
}

export function applyJianpuTexture(dualScore,baseScore,mode='melody-first',options={}){
 if(!dualScore||mode==='full'||!dualScore.notes?.length)return dualScore;
 const isLeadNote=n=>{
   if(n.parts?.length)return n.parts.some(p=>p.role==='lead');
   return String(n.part||'').includes('主旋律');
 };
 const hasExplicitRoles=dualScore.notes.some(n=>n.parts?.length||/伴奏|和弦|副轨|试配/.test(n.part||''));
 if(!hasExplicitRoles&&mode!=='music-box'&&mode!=='harmony-dp')return dualScore;

 const leadRaw=[],harmonyPool=[];
 const pushHarmony=(beat,length,pitch,barNum,chordName)=>{
   harmonyPool.push({beat,length,tilePitch:pitch,midi:48+pitch,bar:barNum-1,barNum});
   if(pitch===7)harmonyPool.push({beat,length,tilePitch:0,midi:48,bar:barNum-1,barNum});
   const def=chordName&&CHORD_DEFS[chordName];
   if(def){
     for(const t of def.tones){
       harmonyPool.push({beat,length,tilePitch:t,midi:48+t,bar:barNum-1,barNum});
       if(t===7)harmonyPool.push({beat,length,tilePitch:0,midi:48,bar:barNum-1,barNum});
     }
   }
 };
 const chordOf=n=>n.chord||/^和弦\(([^)]+)\)/.exec(n.part||'')?.[1]||null;
 if(!hasExplicitRoles){
   for(const n of dualScore.notes){
     const bNum=n.bar||1;
     leadRaw.push({beat:n.beat,length:n.length,tilePitch:n.pitch,midi:60+n.pitch,bar:bNum-1,barNum:bNum});
   }
 }else{
   for(const n of dualScore.notes){
     const bNum=n.bar||1,cName=chordOf(n);
     if(n.parts?.length){
       const lPart=n.parts.find(p=>p.role==='lead');
       const bParts=n.parts.filter(p=>p.role!=='lead');
       if(lPart)leadRaw.push({beat:n.beat,length:lPart.length??n.length,tilePitch:n.pitch,midi:60+n.pitch,bar:bNum-1,barNum:bNum});
       for(const bp of bParts)pushHarmony(n.beat,bp.length??n.length,n.pitch,bNum,cName);
     }else if(isLeadNote(n)){
       leadRaw.push({beat:n.beat,length:n.length,tilePitch:n.pitch,midi:60+n.pitch,bar:bNum-1,barNum:bNum});
       if(/伴奏|和弦|副轨/.test(n.part||'')){
         pushHarmony(n.beat,n.length,n.pitch,bNum,cName);
       }
     }else{
       pushHarmony(n.beat,n.length,n.pitch,bNum,cName);
     }
   }
 }
 if(!leadRaw.length&&baseScore?.notes?.length){
   for(const n of baseScore.notes)leadRaw.push({beat:n.beat,length:n.length,tilePitch:n.pitch,midi:60+n.pitch,bar:(n.bar||1)-1,barNum:n.bar||1});
 }
 let lead=splitSkyline(leadRaw,harmonyPool);
 let backing=[],stripAudit=null,dpAudit=null;
 if(mode==='melody-first'){
   backing=selectLightBacking(lead,harmonyPool,dualScore.measures,dualScore.beats);
 }else if(mode==='harmony-dp'){
   const dpRes=arrangeJointHarmonyDP(lead,harmonyPool,dualScore.measures,dualScore.beats,options.cfg);
   lead=dpRes.lead;backing=dpRes.backing;dpAudit=dpRes.dpAudit;
 }else if(mode==='music-box'){
   const box=arrangeMusicBox(lead,harmonyPool,dualScore.measures,dualScore.beats,options.cfg);
   lead=box.lead;backing=box.backing;stripAudit=box.stripAudit;
 }
 const combined=[
   ...lead.map(w=>({pitch:w.tilePitch,beat:w.beat,length:w.length,bar:w.barNum,part:'主旋律',role:'lead',boxKind:null,revoiced:false})),
   ...backing.map(w=>({pitch:w.tilePitch,beat:w.beat,length:w.length,bar:w.barNum,part:w.revoiced?'重配和声':w.boxKind==='pluck'?'八音盒拨音':w.boxKind==='arpeggio'?'八音盒分解':'轻伴奏',role:'backing',boxKind:w.boxKind||null,revoiced:!!w.revoiced}))
 ].sort((a,b)=>a.beat-b.beat||(a.role==='lead'?0:1)||a.pitch-b.pitch);

 const notes=[];
 for(const g of groupOnsets(combined)){
   const byP=new Map();
   for(const item of g){
     const old=byP.get(item.pitch);
     const member={role:item.role,part:item.part,pitch:item.pitch,beat:item.beat,length:item.length,boxKind:item.boxKind,revoiced:item.revoiced};
     if(old){
       if(!old.part.includes(item.part))old.part+='＋'+item.part;
       old.length=Math.max(old.length,item.length);
       old.parts.push(member);
     }else{
       const q={id:notes.length+1,pitch:item.pitch,beat:item.beat,length:item.length,bar:item.bar,part:item.part,parts:[member]};
       notes.push(q);byP.set(item.pitch,q);
     }
   }
 }
 const maxBeat=notes.reduce((m,n)=>Math.max(m,n.beat+n.length),dualScore.beats||0);
 return {
   ...dualScore,
   notes,
   beats:Math.max(dualScore.beats||0,maxBeat),
   texture:{
     mode,
     name:TEXTURE_MODES[mode]?.[0]||mode,
     leadNotes:lead.length,
     backingNotes:backing.length,
     droppedNotes:Math.max(0,harmonyPool.length-backing.length),
     voiceCrossings:0,
     ...(stripAudit?{stripAudit}:{}),
     ...(dpAudit?{dpAudit}:{})
   }
 };
}
