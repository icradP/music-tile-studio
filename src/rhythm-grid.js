// Rhythm-grid tools.
// Tiles can only sit on the half-brick lattice (2 cells). At walking speed one
// lattice step lasts 2/5.72 s = 350 ms, so a song is only rhythmically exact when
// every onset lands on an even cell. chooseGridTempo picks the tempo that makes
// that true (e.g. eighth note = half brick -> 85.8 BPM when walking), and
// snapScoreToGrid moves the remaining off-grid onsets onto the nearest slot.
import {SIZE,TILE_STEP,EPS} from './model-core.js';

const onsetBeats=notes=>[...new Set(notes.map(n=>+n.beat.toFixed(6)))].sort((a,b)=>a-b);

// Evaluate one cells-per-beat value: how many onsets are exact, how many would collide.
function evaluate(beats,cpb){
  const half=cpb/TILE_STEP;let exact=0,collide=0,maxSnap=0,last=-Infinity;
  for(const b of beats){
    const raw=b*half,slot=Math.round(raw),off=Math.abs(raw-slot);
    if(off<0.03)exact++;
    maxSnap=Math.max(maxSnap,off);
    if(slot<=last)collide++;else last=slot;
  }
  return {exact:exact/Math.max(1,beats.length),collide:collide/Math.max(1,beats.length),maxSnapBeats:maxSnap/half};
}

export function chooseGridTempo(notes,speed,preferBpm,{minBpm=36,maxBpm=180}={}){
  const beats=onsetBeats(notes);
  if(!beats.length)return null;
  const options=[];
  for(let cpb=2;cpb<=32;cpb++){
    const bpm=Math.round(speed*60/cpb*100)/100;
    if(bpm<minBpm||bpm>maxBpm)continue;
    const e=evaluate(beats,cpb);
    const tempoPenalty=Math.abs(Math.log2(bpm/Math.max(1,preferBpm)));
    const score=e.exact*3-e.collide*4-tempoPenalty*0.8-(bpm<50?0.4:0);
    options.push({cpb,bpm,score,...e,maxSnapMs:e.maxSnapBeats*60000/bpm});
  }
  options.sort((a,b)=>b.score-a.score||Math.abs(a.bpm-preferBpm)-Math.abs(b.bpm-preferBpm));
  return options[0]||null;
}

// Snap every onset group to an even cell at the given cells-per-beat.
// Collisions keep the melody (lead) first, then at most one backing note.
export function snapScoreToGrid(score,cpb){
  if(!score?.notes?.length||!(cpb>0))return {score,report:{moved:0,merged:0,dropped:0,exact:true}};
  const unit=TILE_STEP/cpb;
  const isLead=n=>n.parts?n.parts.some(p=>p.role==='lead'):n.written?n.written.some(w=>!w.hand):!/伴奏|和弦|试配|副轨|下谱表/.test(n.part||'');
  const groups=[];
  for(const n of [...score.notes].sort((a,b)=>a.beat-b.beat)){
    const g=groups.at(-1);
    if(g&&Math.abs(g.beat-n.beat)<EPS)g.notes.push(n);else groups.push({beat:n.beat,notes:[n]});
  }
  const out=[];let moved=0,merged=0,dropped=0,lastSlot=-Infinity,lastGroup=null;
  for(let i=0;i<groups.length;i++){
    const g=groups[i],raw=g.beat/unit;let slot=Math.round(raw);
    if(slot<=lastSlot){
      const nextRaw=i+1<groups.length?groups[i+1].beat/unit:Infinity;
      // Move one slot later only when that slot is still before the next onset.
      if(lastSlot+1<Math.round(nextRaw)&&raw-lastSlot>0.25)slot=lastSlot+1;
    }
    if(slot<=lastSlot&&lastGroup){
      // Merge into the previous slot: keep lead notes, cap at two different pitches.
      const pool=[...lastGroup.notes,...g.notes];
      const ordered=[...pool.filter(isLead),...pool.filter(n=>!isLead(n))];
      const kept=[],seen=new Set();
      for(const n of ordered){if(seen.has(n.pitch))continue;if(kept.length>=2){dropped++;continue}seen.add(n.pitch);kept.push(n)}
      merged++;
      lastGroup.notes=kept.map(n=>({...n,beat:lastGroup.beat}));
      continue;
    }
    const beat=+(slot*unit).toFixed(9);
    if(Math.abs(beat-g.beat)>1e-6)moved++;
    const ng={beat,notes:g.notes.map(n=>({...n,beat}))};
    out.push(ng);lastSlot=slot;lastGroup=ng;
  }
  const notes=[];
  // Capacity: a two-note onset needs a full brick (4 cells) to its neighbours;
  // single onsets need half a brick. Thin the accompaniment instead of moving the melody.
  let thinned=0;
  const backingOf=g=>{const b=g.notes.filter(n=>!isLead(n));return b.length?b:g.notes.length>1?[g.notes.reduce((a,b)=>a.pitch<=b.pitch?a:b)]:[]};
  const thin=g=>{if(g.notes.length<2)return false;const drop=backingOf(g)[0];if(!drop)return false;g.notes=g.notes.filter(n=>n!==drop);thinned++;return true};
  for(const g of out)while(g.notes.length>2)if(!thin(g))break;
  for(let i=1;i<out.length;i++){
    const a=out[i-1],b=out[i],cells=(b.beat-a.beat)*cpb;
    while((a.notes.length===2||b.notes.length===2)&&cells<SIZE-1e-6){
      // Keep harmony on the stronger beat; thin the weaker one first.
      const weakB=Math.abs(b.beat-Math.round(b.beat))>Math.abs(a.beat-Math.round(a.beat))-1e-9;
      if(!(weakB?thin(b)||thin(a):thin(a)||thin(b)))break;
    }
  }
  for(const g of out)for(const n of g.notes)notes.push({...n,length:Math.max(unit,Math.round((n.length||unit)/unit)*unit)});
  notes.forEach((n,i)=>{n.id=i+1});
  const beats=Math.max(score.beats||0,...notes.map(n=>n.beat+n.length));
  return {score:{...score,notes,beats},report:{moved,merged,dropped,thinned,exact:!moved&&!merged&&!thinned}};
}

// Rhythm regularity of an imported document: share of onsets on a 16th or triplet grid.
export function rhythmQuality(doc){
  const beats=onsetBeats(doc?.notes||[]);
  if(!beats.length)return {regular:1,grid:4};
  const fit=div=>beats.filter(b=>Math.abs(b*div-Math.round(b*div))<0.06).length/beats.length;
  const fits=[4,3,8,12,24].map(div=>({div,f:fit(div)}));
  const regular=Math.max(...fits.map(x=>x.f));
  // Smallest grid that explains (nearly) as many onsets as the best one.
  const grid=fits.filter(x=>x.f>=regular-0.04).sort((a,b)=>a.div-b.div)[0].div;
  return {regular,sixteenth:fits[0].f,triplet:fits[1].f,grid};
}

// Quantize a performed (unquantized) document; written / sequenced scores are left alone.
export function quantizeDocument(doc){
  const q=rhythmQuality(doc);
  if(q.regular>=0.9)return {doc,quality:q,quantized:false};
  const div=q.sixteenth>=q.triplet?4:3;
  const snap=v=>Math.round(v*div)/div;
  const notes=doc.notes.map(n=>{const beat=snap(n.beat);return {...n,beat,length:Math.max(1/div,snap(n.length)||1/div)}});
  const measures=doc.measures;
  let bi=0;
  for(const n of notes.sort((a,b)=>a.beat-b.beat||a.hand-b.hand)){
    while(bi+1<measures.length&&n.beat>=measures[bi].end-1e-8)bi++;
    while(bi>0&&n.beat<measures[bi].beat-1e-8)bi--;
    n.bar=bi;n.label=measures[bi].label;n.offset=n.beat-measures[bi].beat;
  }
  return {doc:{...doc,notes,warnings:[...(doc.warnings||[]),'演奏型 MIDI 已按 1/'+(div===4?16:12)+' 音符网格量化。']},quality:q,quantized:true};
}
