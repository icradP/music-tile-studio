import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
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
test('八块砖各自使用原速实录，逐个核对音高',()=>{
 for(const [i,p] of [60,62,64,65,67,69,71,72].entries()){
  assert.deepEqual(sampleFor(p),{i,rate:1});
  const b=readFileSync(new URL('../assets/tile-'+['C4','D4','E4','F4','G4','A4','B4','C5'][i]+'.wav',import.meta.url));
  assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.readUInt32LE(24),48000);assert.ok(b.length>70000);
  // Find the strongest tone over the first 400 ms, independently of file names.
  const frame=Float64Array.from({length:2400},(_,k)=>b.readInt16LE(44+k*16)*(.5-.5*Math.cos(2*Math.PI*k/2399)));
  let max=0,hz=0;
  for(let f=125;f<=1100;f+=.5){
   const c=2*Math.cos(2*Math.PI*f/6000);let u=0,v=0;
   for(const x of frame){const next=x+c*u-v;v=u;u=next}
   const power=u*u+v*v-c*u*v;
   if(power>max){max=power;hz=f}
  }
  assert.ok(Math.abs(1200*Math.log2(hz/(440*2**((p-69)/12))))<15,'MIDI '+p+' measured '+hz+' Hz');
 }
});
const haruhikage=new URL('../.local-scores/haruhikage.json',import.meta.url);
test('全曲按小节、连音及休止读取，八度处理与两处半音改编可审计',{skip:!existsSync(haruhikage)&&'缺少本地曲谱 haruhikage.json'},()=>{
 const d=JSON.parse(readFileSync(haruhikage));
 const full=prepareFull(d);assert.equal(d.bars,136);assert.equal(full.beats,408);assert.equal(full.originalNotes.length,555);
 assert.deepEqual(full.notes.slice(0,8).map(n=>n.pitch+1),degrees);assert.deepEqual(full.unsupported.map(n=>n.bar),[50,120]);
 assert.equal(full.folded,64);assert.equal(prepareFull(d,49,56).unsupported.length,1);
 const adapted=prepareFull(d,1,136,true);assert.equal(adapted.originalNotes[0].midi,64);assert.equal(adapted.notes.length,555);assert.equal(adapted.substitutions.length,2);
 const cfg={...defaults,bpm:72},plan=arrange(adapted,straightPath(adapted,cfg),cfg);
 assert.equal(plan.events.length,555);assert.equal(plan.report.missing.length+plan.report.extra.length,0);
});
