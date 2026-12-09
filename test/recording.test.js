import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareFull} from '../src/full-score.js';
import {recordingTiles,recordingPath,sourceTime,depths,relativeTimes,degrees} from '../src/recording.js';
import {simulate,segments,defaults,arrange,straightPath} from '../src/model.js';
import {sampleFor} from '../src/sound.js';
test('两遍使用同一张复原砖图，按原片方向踩到错位的八块砖',()=>{
 const ev=simulate(recordingTiles,segments(recordingPath),defaults);
 assert.deepEqual(ev.map(e=>e.d),depths);assert.deepEqual(ev.map(e=>e.pitch+1),degrees);
 assert.ok(ev.every(e=>e.dir==='向上 W'));assert.deepEqual(recordingTiles.slice(4).map(t=>t.x),[2,-2,2,0]);
 assert.equal(sourceTime(0,7),4.064);assert.equal(sourceTime(1,7),10.826);
 assert.deepEqual(relativeTimes.map(ts=>Math.round(Math.max(...ev.map((e,i)=>Math.abs(e.time-ts[i])))*1000)),[39,33]);
});
test('四个游戏采样直接变速比为 1，高音按相邻实录样本移调',()=>{
 for(const [i,p] of [60,62,64,65].entries()){
  assert.deepEqual(sampleFor(p),{i,rate:1});
  const b=readFileSync(new URL('../assets/tile-'+['C4','D4','E4','F4'][i]+'.wav',import.meta.url));
  assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.readUInt32LE(24),48000);assert.ok(b.length>70000);
 }
 assert.equal(sampleFor(72).rate,2**(7/12));
});
test('全曲按小节、连音及休止读取，八度处理与两处半音改编可审计',()=>{
 const d=JSON.parse(readFileSync(new URL('../.local-scores/haruhikage.json',import.meta.url)));
 const full=prepareFull(d);assert.equal(d.bars,136);assert.equal(full.beats,408);assert.equal(full.originalNotes.length,555);
 assert.deepEqual(full.notes.slice(0,8).map(n=>n.pitch+1),degrees);assert.deepEqual(full.unsupported.map(n=>n.bar),[50,120]);
 assert.equal(full.folded,64);assert.equal(prepareFull(d,49,56).unsupported.length,1);
 const adapted=prepareFull(d,1,136,true);assert.equal(adapted.originalNotes[0].midi,64);assert.equal(adapted.notes.length,555);assert.equal(adapted.substitutions.length,2);
 const cfg={...defaults,bpm:72},plan=arrange(adapted,straightPath(adapted,cfg),cfg);
 assert.equal(plan.events.length,555);assert.equal(plan.report.missing.length+plan.report.extra.length,0);
});
