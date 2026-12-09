import test from 'node:test';
import assert from 'node:assert/strict';
import {pianoSlice} from '../src/piano-score.js';
import {performanceOrder,performedDocument} from '../src/performed-score.js';
import {melodyLine,leadForConversion,numberedLine,readNumberedFile,writeNumberedFile} from '../src/track-conversion.js';
import {parseScore,defaults,straightPath as straight,targets,segments} from '../src/model.js';
import {freeStraight} from '../src/free-straight.js';
import {arrangeDuet} from '../src/duet.js';
const n=(beat,midi,length,hand=0)=>({beat,midi,length,hand,bar:Math.floor(beat/4),voice:String(hand+1),label:String(Math.floor(beat/4)+1)});
test('complete score retains all 1000 written onsets, including the last one; geometry does not need segmentation',()=>{
 const measures=Array.from({length:200},(_,i)=>({beat:4*i,end:4*i+4,label:String(i+1),bar:i+1}));
 const notes=measures.flatMap(m=>[n(m.beat,60,.5),n(m.beat+.5,67,.5,1),n(m.beat+1,64,1),n(m.beat+2,65,1),n(m.beat+3,67,1)]);
 const s=pianoSlice({measures,notes});assert.deepEqual(s.errors,[]);assert.equal(s.notes.length,1000);assert.equal(s.notes.at(-1).beat,799);assert.equal(s.beats,800);
 const p=freeStraight(targets(s,defaults),segments(straight(s,defaults)),defaults);assert.equal(p.events.length,1000);assert.equal(p.report.matched.size,1000);
});
test('repeat navigation expands first and second endings; unsupported jumps retain all written bars',()=>{
 assert.deepEqual(performanceOrder([{forward:true},{},{ending:[1],backward:2,endEnding:true},{ending:[2]}]),[0,1,2,0,1,3]);
 assert.equal(performanceOrder([{jump:true}]),null);
 const d={notes:[n(0,60,1),n(4,62,1)],measures:[{bar:1,beat:0,end:4,label:'1'},{bar:2,beat:4,end:8,label:'2'}],beats:8,playOrder:[0,1,0,1]};
 const r=performedDocument(d);assert.deepEqual(r.notes.map(x=>x.beat),[0,4,8,12]);assert.equal(r.beats,16);assert.equal(d.beats,8);
});
test('two to one keeps rests, highest chord notes and long tones over inner voices; one to two leaves the source intact',()=>{
 const raw=[n(.5,60,1),n(.5,72,2),n(1,64,.5),n(2,76,1),n(3.5,70,.5)],before=structuredClone(raw);
 const line=melodyLine(raw,4);assert.deepEqual(line.map(q=>[q.beat,q.midi,q.length]),[[.5,72,1.5],[2,76,1],[3.5,70,.5]]);
 const lead=leadForConversion(raw,{beats:4,measures:[]});assert.equal(lead.unsupported,1);assert.match(numberedLine(line,4),/#6/);
 const plain=parseScore('1 0/2 2/2 5 -'),mono=leadForConversion(plain.notes.map(q=>({...q,midi:[60,62,64,65,67,69,71,72][q.pitch]})),plain);
 const dual=arrangeDuet(mono.melody,mono.melody,'arpeggio');assert.ok(dual.backing.length>0);
 const text=numberedLine(mono.line,4);assert.deepEqual(parseScore(text).notes.map(q=>[q.beat,q.pitch,q.length]),plain.notes.map(q=>[q.beat,q.pitch,q.length]));assert.deepEqual(raw,before);
});

test('downloaded numbered text reimports both staves, including black keys, octave, leading rests and ties',()=>{
 const t=writeNumberedFile('合奏',91,"0/2 #1'/2 - | 3",'5,/4 0*7/4 | 0  ');
 const d=readNumberedFile(t);assert.equal(d.title,'合奏');assert.equal(d.measures.length,2);
 assert.deepEqual(d.notes.map(n=>[n.hand,n.midi,n.beat,n.length]),[[1,55,0,.25],[0,73,.5,1.5],[0,64,2,1]]);
});
