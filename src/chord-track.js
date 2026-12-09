import {timedToken} from './note-duration.js';
// Dual-track chord engine: pairs a melody track with a true chord track (triads & sevenths),
// musical voicing is independent of physical tile positions.
import {EPS,parseScore,groupOnsets,withAccompaniment} from './model.js';
import {measuresOf} from './phrase-index.js';

export const CHORD_DEFS=Object.freeze({
 C:{name:'C',tones:[0,2,4]},
 Dm:{name:'Dm',tones:[1,3,5]},
 Em:{name:'Em',tones:[2,4,6]},
 F:{name:'F',tones:[3,5,7]},
 G:{name:'G',tones:[4,6,1]},
 Am:{name:'Am',tones:[5,7,2]},
 Bdim:{name:'Bdim',tones:[6,1,3]},
 G7:{name:'G7',tones:[4,6,1,3]},
 Cmaj7:{name:'Cmaj7',tones:[0,2,4,6]},
 Fmaj7:{name:'Fmaj7',tones:[3,5,7,2]},
 Am7:{name:'Am7',tones:[5,7,2,4]},
 Dm7:{name:'Dm7',tones:[1,3,5,7]},
 Em7:{name:'Em7',tones:[2,4,6,1]},
 Csus4:{name:'Csus4',tones:[0,3,4]},
 Gsus4:{name:'Gsus4',tones:[4,7,1]}
});

const ALIASES=new Map([
 ['c','C'],['i','C'],['1m','C'],
 ['dm','Dm'],['ii','Dm'],
 ['em','Em'],['iii','Em'],
 ['f','F'],['iv','F'],
 ['g','G'],['v','G'],
 ['am','Am'],['vi','Am'],
 ['bdim','Bdim'],['b°','Bdim'],['vii','Bdim'],['viidim','Bdim'],
 ['g7','G7'],['v7','G7'],
 ['cmaj7','Cmaj7'],['cm7','Cmaj7'],
 ['fmaj7','Fmaj7'],
 ['am7','Am7'],['dm7','Dm7'],['em7','Em7'],
 ['csus4','Csus4'],['gsus4','Gsus4']
]);

export const QUICK_CHORDS=['C','Dm','Em','F','G','Am','G7'];

export function lookupChord(raw){
 const clean=raw.trim().normalize('NFKC');
 if(CHORD_DEFS[clean])return CHORD_DEFS[clean];
 const key=ALIASES.get(clean.toLowerCase());
 return key?CHORD_DEFS[key]:null;
}

export function isChordNotation(text){
 const trimmed=text.trim();
 if(!trimmed)return false;
 const tokens=[...trimmed.matchAll(/[^\s|｜]+/gu)].map(m=>m[0]);
 if(!tokens.length)return false;
 return tokens.some(tok=>{
   const head=timedToken(tok)?.symbol||'';
   return /[A-Za-z°]/.test(head)&&!!lookupChord(head);
 });
}

export function parseChordTrack(text,baseScore){
 const errors=[],spans=[];
 const raw=text.trim();
 if(!raw)return {spans,beats:0,errors};
 const hasBars=/[|｜]/.test(raw);
 const bars=measuresOf(baseScore);

 if(hasBars){
   const rawBars=raw.split(/[|｜]/u).map(s=>s.trim()).filter((s,i,a)=>s.length>0||(i>0&&i<a.length-1));
   let cursor=0;
   rawBars.forEach((seg,bIdx)=>{
     const ref=bars[bIdx];
     const barStart=ref?ref.beat:cursor;
     const barDur=ref?Math.max(0.25,ref.end-ref.beat):4;
     cursor=barStart+barDur;
     if(!seg)return;
     const toks=seg.split(/\s+/u).filter(Boolean);
     const items=[];
     let totalWeight=0,explicit=false;
     for(const tok of toks){
       const m=timedToken(tok);
       if(!m){errors.push('和弦轨第 '+(bIdx+1)+' 小节「'+tok+'」格式不支持');continue}
       const weight=m.length;
       if(m.explicit)explicit=true;
       if(m.symbol==='-'){
         if(!items.length){errors.push('和弦轨第 '+(bIdx+1)+' 小节「-」前缺少和弦');continue}
         items.at(-1).weight+=weight;totalWeight+=weight;continue;
       }
       if(m.symbol==='0'){
         items.push({rest:true,weight});totalWeight+=weight;continue;
       }
       const def=lookupChord(m.symbol);
       if(!def){errors.push('和弦轨第 '+(bIdx+1)+' 小节未知和弦「'+m.symbol+'」（支持 C、Dm、Em、F、G、Am、G7 等）');continue}
       items.push({def,weight});totalWeight+=weight;
     }
     if(!totalWeight)return;
     const scale=explicit?1:barDur/totalWeight;
     let at=barStart;
     for(const it of items){
       const len=it.weight*scale;
       if(!it.rest)spans.push({name:it.def.name,tones:it.def.tones,beat:at,length:len});
       at+=len;
     }
     cursor=Math.max(cursor,at);
   });
   return {spans,beats:cursor,errors};
 }

 // No barlines: check if count matches measure count for 1-chord-per-bar shorthand
 const toks=raw.split(/\s+/u).filter(Boolean);
 const perBar=bars.length>1&&toks.length===bars.length&&toks.every(t=>!timedToken(t)?.explicit&&t!=='-');
 let at=0;
 for(const [i,tok] of toks.entries()){
   const m=timedToken(tok);
   if(!m){errors.push('和弦轨第 '+(i+1)+' 项「'+tok+'」格式不支持');continue}
   const dur=perBar?Math.max(0.25,bars[i].end-bars[i].beat):(m.length);
   if(m.symbol==='-'){
     if(!spans.length){errors.push('和弦轨「-」前缺少和弦');continue}
     spans.at(-1).length+=dur;at+=dur;continue;
   }
   if(m.symbol==='0'){at+=dur;continue}
   const def=lookupChord(m.symbol);
   if(!def){errors.push('未知和弦「'+m.symbol+'」（支持 C、Dm、Em、F、G、Am、G7 等）');continue}
   spans.push({name:def.name,tones:def.tones,beat:at,length:dur});
   at+=dur;
 }
 return {spans,beats:at,errors};
}

function samePitchClass(a,b){return (a%7)===(b%7)}

function pickComplement(tones,melodyPitch,preferredIdx=0){
 const order=[];
 for(let k=0;k<tones.length;k++)order.push(tones[(preferredIdx+k)%tones.length]);
 return order.find(p=>p!==melodyPitch&&!samePitchClass(p,melodyPitch))
   ??order.find(p=>p!==melodyPitch)
   ??tones[0];
}

export function voiceChordSpans(baseNotes,spans,mode='arpeggio'){
 const byBeat=new Map();
 for(const g of groupOnsets(baseNotes)){
   byBeat.set(Math.round(g[0].beat*1000),g.map(n=>n.pitch));
 }
 const melodyAt=b=>byBeat.get(Math.round(b*1000))||[];
 const generated=[];

 for(const sp of spans){
   const tones=sp.tones;
   if(mode==='block'){
     // A written chord symbol in block mode represents the entire chord.
     // If geometry cannot produce it, the planner must report that explicitly.
     for(const pitch of tones)generated.push({pitch,beat:sp.beat,length:sp.length,chord:sp.name});
   }else{
     // Arpeggio voicing: 'arpeggio' (1 beat) or 'half-arp' (0.5 beat)
     const step=mode==='half-arp'?0.5:1;
     const pattern=tones.length>=4?[0,2,1,3]:[0,2,1,2];
     let idx=0;
     for(let off=0;off<sp.length-EPS;off+=step){
       const b=sp.beat+off,dur=Math.min(step,sp.length-off);
       const m=melodyAt(b);
       const targetIdx=pattern[idx%pattern.length]%tones.length;
       const ar=tones.slice(targetIdx).concat(tones.slice(0,targetIdx));
       const chosen=m.length===1?pickComplement(tones,m[0],targetIdx):(ar.find(p=>!m.includes(p))??ar[0]);
       generated.push({pitch:chosen,beat:b,length:dur,chord:sp.name});
       idx++;
     }
   }
 }
 return generated;
}

export function buildDualTrack(base,chordText='',options={}){
 const {voicing='arpeggio',thirds=false}=options;
 const trimmed=chordText.trim();
 if(!trimmed&&!thirds)return {...base,notes:base.notes.map((n,i)=>({...n,id:i+1,part:n.part||'主旋律'}))};
 if(!isChordNotation(trimmed)){
   return withAccompaniment(base,trimmed,thirds);
 }
 const parsed=parseChordTrack(trimmed,base);
 const chordNotes=parsed.errors.length?[]:voiceChordSpans(base.notes,parsed.spans,voicing);
 const baseWithThirds=thirds?withAccompaniment(base,'',true):{...base,notes:base.notes.map(n=>({...n,part:'主旋律'}))};
 const all=[
   ...baseWithThirds.notes.map(n=>({...n,part:n.part||'主旋律'})),
   ...chordNotes.map(n=>({...n,part:'和弦('+n.chord+')'}))
 ].sort((a,b)=>a.beat-b.beat||Number(!!a.chord)-Number(!!b.chord)||a.pitch-b.pitch);

 const notes=[];
 for(const g of groupOnsets(all)){
   const unique=new Map();
   for(const n of g){
     const old=unique.get(n.pitch);
     if(old){old.part+='＋'+n.part;old.length=Math.max(old.length,n.length)}
     else{
       const v={...n,id:notes.length+1};
       notes.push(v);unique.set(n.pitch,v);
     }
   }
 }
 return {
   ...base,
   notes,
   beats:Math.max(base.beats,parsed.beats),
   errors:[...base.errors,...parsed.errors]
 };
}

// Analyze each measure of the melody and suggest a natural diatonic chord progression.
export function autoChordsForScore(score){
 if(!score?.notes?.length)return '';
 const bars=measuresOf(score);
 const candidates=['C','F','G','Am','Dm','Em','G7'];
 let prev='';
 const chosen=bars.map((bar,idx)=>{
   const inBar=score.notes.filter(n=>n.beat>=bar.beat-EPS&&n.beat<bar.end-EPS);
   if(!inBar.length)return prev||'C';
   let best='C',bestScore=-Infinity;
   for(const name of candidates){
     const tones=CHORD_DEFS[name].tones.map(t=>t%7);
     let s=0;
     for(const n of inBar){
       const pc=n.pitch%7;
       const downbeat=Math.abs(n.beat-bar.beat)<EPS?1.55:1;
       const w=Math.max(0.25,n.length)*downbeat;
       if(pc===tones[0])s+=w*1.15;
       else if(pc===tones[1])s+=w*1.08;
       else if(pc===tones[2])s+=w*0.95;
       else if(tones[3]!==undefined&&pc===tones[3])s+=w*0.82;
       else s-=w*0.45;
     }
     if(idx===bars.length-1&&name==='C')s+=0.65;
     if(idx===0&&(name==='C'||name==='Am'))s+=0.35;
     if(name===prev&&bars.length>2)s-=0.18;
     if(name==='G7')s-=0.12;
     if(s>bestScore){bestScore=s;best=name}
   }
   prev=best;
   return best;
 });
 return chosen.join(' | ');
}
