// Single-octave melody protection & accompaniment thinning for 8-key fixed-velocity tiles.
// In a single octave (C4-C5) with no velocity dynamics, any accompaniment note folded
// to >= the active melody pitch hijacks high-voice perception and masks the tune.
import {EPS,groupOnsets} from './model-core.js';
import {measuresOf} from './phrase-index.js';
import {CHORD_DEFS} from './chord-track.js';

export const TEXTURE_MODES=Object.freeze({
 'melody-first':['突出主旋律·轻伴奏','严禁伴奏音高于主旋律；旋律密集处只留强拍低音，长音与休止处轻补分解音。'],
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
 const lead=leadCandidates.length?splitSkyline(leadCandidates,harmonyPool):splitSkyline(otherCandidates,[]);

 let backing=[];
 if(mode==='melody-first'){
   backing=leadCandidates.length?selectLightBacking(lead,harmonyPool,slice.measures,slice.beats):[];
 }else if(mode==='solo'&&leadCandidates.length){
   // In pure solo mode, if there are completely resting intro/interlude bars on leadHand,
   // keep only standalone intro bars? No: 'solo' means pure main melody line only!
   backing=[];
 }

 const selected=[
   ...lead.map(w=>({w,role:'lead'})),
   ...backing.map(w=>({w,role:'backing'}))
 ].sort((a,b)=>a.w.beat-b.w.beat||(a.role==='lead'?0:1)||a.w.tilePitch-b.w.tilePitch);

 const notes=[],byKey=new Map();
 let merged=0,crossed=0;
 for(const {w,role} of selected){
   const partName=role==='lead'?'主旋律':'轻伴奏';
   const k=qBeat(w.beat)+'/'+w.tilePitch;
   const old=byKey.get(k);
   const cleanW={...w};
   delete cleanW.tilePitch;delete cleanW.barNum;delete cleanW.partLabel;
   if(old){
     if(!old.part.includes(partName))old.part+='＋'+partName;
     old.length=Math.max(old.length,w.length);
     old.written.push(cleanW);
     if(!old.parts.some(p=>p.role===role))old.parts.push({role,part:partName,pitch:w.tilePitch,beat:w.beat,length:w.length});
     merged++;
   }else{
     const q={
       id:notes.length+1,
       pitch:w.tilePitch,
       beat:w.beat,
       length:w.length,
       bar:w.barNum??((w.bar??0)+1),
       part:partName,
       parts:[{role,part:partName,pitch:w.tilePitch,beat:w.beat,length:w.length}],
       written:[cleanW]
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
 return {
   ...slice,
   notes,
   merged,
   texture:{
     mode,
     name:TEXTURE_MODES[mode]?.[0]||mode,
     leadNotes:lead.length,
     backingNotes:backing.length,
     droppedNotes:dropped,
     voiceCrossings:crossed
   },
   ...(slice.adaptation?{adaptation:{
     ...slice.adaptation,
     textureMode:mode,
     leadNotes:lead.length,
     backingNotes:backing.length,
     droppedNotes:dropped
   }}:{})
 };
}

export function applyJianpuTexture(dualScore,baseScore,mode='melody-first'){
 if(!dualScore||mode==='full'||!dualScore.notes?.length)return dualScore;
 const isLeadNote=n=>{
   if(n.parts?.length)return n.parts.some(p=>p.role==='lead');
   return String(n.part||'').includes('主旋律');
 };
 const hasExplicitRoles=dualScore.notes.some(n=>n.parts?.length||/伴奏|和弦|副轨|试配/.test(n.part||''));
 if(!hasExplicitRoles)return dualScore;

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
 if(!leadRaw.length&&baseScore?.notes?.length){
   for(const n of baseScore.notes)leadRaw.push({beat:n.beat,length:n.length,tilePitch:n.pitch,midi:60+n.pitch,bar:(n.bar||1)-1,barNum:n.bar||1});
 }
 const lead=splitSkyline(leadRaw,harmonyPool);
 const backing=mode==='melody-first'?selectLightBacking(lead,harmonyPool,dualScore.measures,dualScore.beats):[];
 const combined=[
   ...lead.map(w=>({pitch:w.tilePitch,beat:w.beat,length:w.length,bar:w.barNum,part:'主旋律',role:'lead'})),
   ...backing.map(w=>({pitch:w.tilePitch,beat:w.beat,length:w.length,bar:w.barNum,part:'轻伴奏',role:'backing'}))
 ].sort((a,b)=>a.beat-b.beat||(a.role==='lead'?0:1)||a.pitch-b.pitch);

 const notes=[];
 for(const g of groupOnsets(combined)){
   const byP=new Map();
   for(const item of g){
     const old=byP.get(item.pitch);
     const member={role:item.role,part:item.part,pitch:item.pitch,beat:item.beat,length:item.length};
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
 return {
   ...dualScore,
   notes,
   texture:{
     mode,
     name:TEXTURE_MODES[mode]?.[0]||mode,
     leadNotes:lead.length,
     backingNotes:backing.length,
     droppedNotes:Math.max(0,harmonyPool.length-backing.length),
     voiceCrossings:0
   }
 };
}
