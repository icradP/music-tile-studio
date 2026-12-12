import {chooseTileKey,projectNoteSequence} from './score-fit.js';
import {tileMidi,pitches} from './model-core.js';

// Use the same projection for the A/B excerpt and the full program arrangement.
// Always start from original pitches, never from the YuE2 output.
function programNotes(doc){
  const model=doc?.provenance?.yue2;
  if(!model||model.originalMidi.length!==doc.notes.length)return null;
  const original=doc.notes.map((n,i)=>({...n,midi:model.originalMidi[i]}));
  const key=chooseTileKey(original,0,null,{measures:doc.measures,mode:'playable'});
  const old=projectNoteSequence(original,key,true).items;
  if(old.some(n=>!n))return null;
  return old;
}

export function programVersion(doc,title){
  const old=programNotes(doc);
  if(!old)throw Error('缺少可用于程序版的原始音高');
  const {first,last,meter}=doc.provenance;
  return {...doc,title,provenance:{derivedFrom:title,first,last,meter,style:'program_eight'},
    notes:doc.notes.map((n,i)=>({...n,midi:tileMidi[old[i].pitch]}))};
}

export function compareEight(doc){
  const old=programNotes(doc);
  if(!old)return null;
  const model=doc.provenance.yue2;
  const notes=doc.notes.map((n,i)=>({bar:n.bar,time:n.beat*60/doc.bpm,duration:n.length*60/doc.bpm,
    model:tileMidi.indexOf(n.midi),previous:old[i].pitch}));
  const diff=notes.filter(n=>n.previous!==n.model);
  const bars=[...new Set(diff.map(n=>n.bar))];
  const phrases=[];
  for(const bar of bars){
    const last=phrases.at(-1);
    if(last&&last.end===bar-1)last.end=bar;
    else phrases.push({start:bar,end:bar});
  }
  for(const p of phrases){
    const first=doc.measures[p.start],last=doc.measures[p.end];
    p.label=first.label+(p.start===p.end?'':'–'+last.label)+' 小节';
    const from=first.beat*60/doc.bpm;
    p.seconds=(last.end-first.beat)*60/doc.bpm;
    const part=notes.filter(n=>n.bar>=p.start&&n.bar<=p.end);
    for(const role of ['model','previous']){
      const seq=part.map(n=>({pitch:n[role],time:n.time-from,duration:n.duration}));
      p[role]={seq,text:seq.map(n=>pitches[n.pitch][0]).join(' ')};
    }
  }
  return {phrases,count:notes.length,changed:diff.length,choices:model.choicePoints};
}
