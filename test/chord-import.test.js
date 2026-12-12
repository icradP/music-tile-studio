import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,parseScore,straightPath,arrange,groupOnsets} from '../src/model.js';
import {buildDualTrack,autoChordsForScore,parseChordTrack} from '../src/chord-track.js';
import {transcribeAudioSamples,parseMidiBuffer,cutMiddleRange,shiftRangePitch,convertClipToJianpu} from '../src/song-import.js';
import {autoPlanRoute} from '../src/auto-route.js';

test('通用自动规划器：无重复段落也能一键生成完整二维折返路线，不返回空路径',()=>{
 const solo=parseScore('1 2 3 5 | 6 5 3 2');
 const dual=buildDualTrack(solo,'C | Am',{voicing:'arpeggio'});
 for(const strategy of ['balanced','reuse','wide','shared']){
   const res=autoPlanRoute(dual,defaults,{strategy});
   assert.equal(res.feasible,true);
   assert.equal(res.handStats.blockedTurns,0);
   // Ten cells per beat leaves only four cells between successive chords.
   // At twelve cells per beat the same phrase can turn twice in the gaps.
   const roomy=autoPlanRoute(dual,{...defaults,bpm:97},{strategy});
   assert.ok(roomy.feasible&&roomy.plan.segs.length>=3);
   assert.equal(roomy.handStats.emptyTurns,roomy.stats.turns);
   assert.equal(res.plan.report.missing.length+res.plan.report.extra.length+res.plan.report.split.length,0);
 }
 const loopScore=parseScore('1 2 3 | 1 2 3 | 1 2 3');
 const reused=autoPlanRoute(loopScore,defaults,{strategy:'reuse'});
 assert.ok(reused.plan.tiles.length<loopScore.notes.length);
 assert.equal(reused.handStats.blockedTurns,0);
 const roomy=autoPlanRoute(loopScore,{...defaults,bpm:97},{strategy:'reuse'});
 assert.equal(roomy.plan.tiles.length,3);
 assert.equal(roomy.handStats.blockedTurns,0);
});

test('双轨和弦引擎保留分解节奏和完整柱式三和弦、七和弦',()=>{
 const melody=parseScore('3 2 1 2 | 3 3 3 -');
 const arp=buildDualTrack(melody,'C | G',{voicing:'arpeggio'});
 assert.equal(arp.errors.length,0);
 const arpGroups=groupOnsets(arp.notes);
 assert.ok(arpGroups.filter(g=>g.length===2).length===7&&arpGroups.at(-1).length===1,'单音旋律和每拍一个分解音可以同拍起音');
 // C major bar (beats 0..4) voices all three C triad pitch classes {0(1), 2(3), 4(5)}
 const bar1Pitches=new Set(arp.notes.filter(n=>n.beat<4).map(n=>n.pitch));
 assert.ok(bar1Pitches.has(0)&&bar1Pitches.has(2)&&bar1Pitches.has(4));
 // Arrange on straight path succeeds with 0 missing, 0 extra, 0 split
 const planArp=arrange(arp,straightPath(arp,defaults),defaults);
 assert.equal(planArp.report.missing.length+planArp.report.extra.length+planArp.report.split.length,0);

 const block=buildDualTrack(melody,'C | G7',{voicing:'block'});
 assert.equal(block.errors.length,0);
 const blockGroups=groupOnsets(block.notes);
 assert.deepEqual(blockGroups[0].map(n=>n.pitch).sort((a,b)=>a-b),[0,2,4]);
 assert.deepEqual(blockGroups.find(g=>g[0].beat===4).map(n=>n.pitch).sort((a,b)=>a-b),[1,2,3,4,6]);
 const planBlock=arrange(block,straightPath(block,defaults),defaults);
 assert.ok(planBlock.report.missing.length>0,'直线无法同时进入五个不重叠砖时须报告漏音');
 const tri=buildDualTrack(parseScore('3 - 0'), 'C',{voicing:'block'}),p=arrange(tri,straightPath(tri,defaults),defaults);
 assert.equal(p.report.missing.length+p.report.extra.length+p.report.split.length,0);
});

test('自动配和弦与手写第二轨简谱兼容',()=>{
 const melody=parseScore('1 3 5 3 | 4 6 1\' 6 | 5 7 2 5 | 1 - - -');
 const prog=autoChordsForScore(melody);
 assert.equal(prog.split('|').length,4);
 const parsed=parseChordTrack(prog,melody);
 assert.equal(parsed.errors.length,0);
 assert.equal(parsed.spans.length,4);

 // Pure numbered notation in Track 2 still works directly
 const manual=buildDualTrack(parseScore('1 2 3 2'),'3 4 5 4');
 assert.equal(manual.notes.length,8);
});

test('MIDI 解析、时间轴首尾截取、中间切除拼接与局部升降八度转简谱',()=>{
 // Construct a minimal valid Format-0 MIDI binary: 120 BPM (500,000 us/qn), division=480
 // Notes: C4(60), D4(62), F#5(78 - middle noise to cut), E4(64), G4(67), each 1 beat (0.5s)
 const events=[
   0x00,0xff,0x51,0x03,0x07,0xa1,0x20 // tempo 500000 us
 ];
 const varLen=v=>v<128?[v]:[((v>>7)&0x7f)|0x80,v&0x7f];
 for(const m of [60,62,78,64,67]){
   events.push(0x00,0x90,m,0x64,...varLen(480),0x80,m,0x00);
 }
 events.push(0x00,0xff,0x2f,0x00);
 const buf=new Uint8Array(14+8+events.length);
 const dv=new DataView(buf.buffer);
 buf.set([0x4d,0x54,0x68,0x64],0);dv.setUint32(4,6);dv.setUint16(8,0);dv.setUint16(10,1);dv.setUint16(12,480);
 buf.set([0x4d,0x54,0x72,0x6b],14);dv.setUint32(18,events.length);buf.set(events,22);

 const clip=parseMidiBuffer(buf.buffer);
 assert.equal(clip.bpm,120);
 assert.equal(clip.notes.length,5);

 // Cut middle section [1.0s, 1.5s] containing F#5(78), stitching C4, D4 with E4, G4!
 const spliced=cutMiddleRange(clip,1.0,1.5);
 assert.equal(spliced.notes.length,4);
 assert.deepEqual(spliced.notes.map(n=>n.midi),[60,62,64,67]);
 assert.ok(Math.abs(spliced.notes[2].startSec-1.0)<1e-6);

 // Shift last note [1.5s, 2.0s] down an octave (-12) and back (+12)
 const shifted=shiftRangePitch(spliced,1.45,2.0,-12);
 assert.equal(shifted.notes[3].midi,55);
 const restored=shiftRangePitch(shifted,1.45,2.0,12);
 assert.equal(restored.notes[3].midi,67);

 // Convert trimmed range [0, 2.0] to Jianpu -> '1 2 3 5'
 const res=convertClipToJianpu(restored,{trimStart:0,trimEnd:2.0,bpm:120,grid:1,transpose:0});
 assert.equal(res.text,'1 2 3 5');
 assert.equal(parseScore(res.text).errors.length,0);
});

test('音频 PCM 旋律识别转简谱',()=>{
 const sr=22050,freqs=[261.63,293.66,329.63,392.00]; // C4 D4 E4 G4, 0.5s each (120 BPM)
 const samples=new Float32Array(sr*2);
 freqs.forEach((f,idx)=>{
   const start=idx*Math.floor(sr*0.5),len=Math.floor(sr*0.44);
   for(let i=0;i<len;i++){
     const t=i/sr,env=Math.min(1,i/400)*Math.min(1,(len-i)/600);
     samples[start+i]=env*(0.7*Math.sin(2*Math.PI*f*t)+0.25*Math.sin(4*Math.PI*f*t));
   }
 });
 const clip=transcribeAudioSamples(samples,sr);
 assert.equal(clip.notes.length,4);
 const jianpu=convertClipToJianpu(clip,{bpm:120,grid:1,transpose:0});
 assert.equal(jianpu.text,'1 2 3 5');
});
