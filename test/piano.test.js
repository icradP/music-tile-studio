import test from 'node:test';
import assert from 'node:assert/strict';
import {pianoSlice,referenceEvents,describeStaff} from '../src/piano-score.js';
import {groupOnsets} from '../src/model.js';
const measures=[{bar:1,label:'1',beat:0,end:4},{bar:2,label:'2',beat:4,end:8}];
const n=(hand,beat,midi,length=1)=>({hand,voice:'1',midi,length,beat,bar:Math.floor(beat/4),label:String(1+Math.floor(beat/4))});
test('独立双谱表精确保留交错起音、和音与各声部的时值，同砖合并不影响原谱试听',()=>{
 const s=pianoSlice({measures,notes:[n(0,0,76,2),n(1,0,64,.5),n(1,.5,67,.5),n(0,1.75,72,.25),n(0,2,72),n(1,2,60),n(1,2,64)]});
 assert.equal(s.merged,1);assert.equal(s.folded,1);assert.equal(s.source.length,7);assert.equal(s.notes.length,6);assert.equal(groupOnsets(s.notes).at(-1).length,3);
 assert.deepEqual(referenceEvents(s,120,0).map(x=>[x.time,x.duration,x.midi]),[[0,1,76],[.875,.125,72],[1,.5,72]]);assert.equal(s.notes[0].part,'上谱表＋下谱表');
 assert.match(describeStaff(s,1),/C4\(1\)\+E4\(1\)/);
});
test('超出自然音砖的黑键可按原谱试听，选段不拉齐两轨休止',()=>{
 const d={measures,notes:[n(0,0,67),n(1,4.75,54)]};const s=pianoSlice(d,2,2);
 assert.equal(s.source[0].beat,.75);assert.equal(s.beats,4);assert.match(s.errors.join(''),/黑键/);assert.equal(referenceEvents(s,60,1)[0].midi,54);assert.equal(s.notes.length,0);
});

import {parseMidiBuffer} from '../src/song-import.js';
test('MIDI keeps staggered tracks and every chord member with no guessed hand or 35 ms onset merging',()=>{
 const track=a=>[77,84,114,107,0,0,0,a.length,...a];
 const a=[0,144,72,80,3,144,76,80,21,128,72,0,0,128,76,0,0,255,47,0];
 const b=[12,145,60,80,0,145,64,80,12,129,60,0,0,129,64,0,0,255,47,0];
 const bytes=Uint8Array.from([77,84,104,100,0,0,0,6,0,1,0,2,0,96,...track(a),...track(b)]);
 const d=parseMidiBuffer(bytes.buffer).pianoDocument,s=pianoSlice(d);
 assert.deepEqual(d.labels,['MIDI 轨 1','MIDI 轨 2']);assert.equal(s.source.length,4);
 assert.deepEqual(s.source.map(n=>n.beat),[0,3/96,12/96,12/96]);
 assert.deepEqual(s.notes.map(n=>n.part),['MIDI 轨 1','MIDI 轨 1','MIDI 轨 2','MIDI 轨 2']);
});

import {parseScore} from '../src/model.js';
import {buildDualTrack} from '../src/chord-track.js';
test('optional harmony suggestions cannot replace any written melody chord member',()=>{
 const s=buildDualTrack(parseScore('1+5+7'), 'F', {voicing:'block'});assert.deepEqual(s.notes.filter(n=>n.part.includes('主旋律')).map(n=>n.pitch),[0,4,6]);
});
