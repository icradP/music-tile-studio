import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveExample} from '../src/examples.js';
import {defaults,pressedAt,routeLength,tileMidi,parseScore} from '../src/model.js';
import {pianoSlice} from '../src/piano-score.js';
import {fitTileTiming} from '../src/score-fit.js';
import {planStops,distanceAt,timeAt} from '../src/stop-plan.js';
import {constructionData} from '../src/plan-export.js';
import {replayControls} from '../src/controls.js';
import {compareEight} from '../src/eight-audition.js';

const doc=resolveExample('huahai-yue2').pianoDocument;
const cfg={...defaults,bpm:doc.bpm,speed:doc.tileSpeed};
const score=fitTileTiming(pianoSlice(doc,1,8,{mode:'playable',key:{shift:0}}),cfg);
const result=planStops(score,cfg,{strategy:'reuse',preference:'timing'});
const {plan}=result;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);

test('连续长音会给最后一次松键预留时间，不改变延音总时长',()=>{
  const s=parseScore('1 2 3 4 5 6 7 6 5 4 3 2');
  const c={...defaults,bpm:109};
  const result=planStops(s,c,{straight:true});
  const data=constructionData('长音',s,c,result);
  assert.ok(data.segments.filter(t=>t.action!=='wait').every(t=>t.seconds>=.25));
  assert.equal(data.stops.length,12);
  near(data.durationSeconds,12*60/c.bpm);
  assert.ok(data.check.controlsReplayed);
});

test('background holds survive transfer and replay beyond 96 notes',async t=>{
  const score=parseScore(Array(30).fill('1 2 3 4').join(' ')),cfg={...defaults,bpm:80,speed:19.4};
  let response;
  const worker={postMessage:result=>{response=structuredClone(result)}};
  const before=globalThis.self;
  t.after(()=>{if(before===undefined)delete globalThis.self;else globalThis.self=before});
  globalThis.self=worker;
  await import('../src/compact-worker.js');
  await worker.onmessage({data:{type:'holds-straight',score,cfg}});
  const data=constructionData('long score',score,cfg,response);
  assert.equal(data.solverStatus,'feasible');
  assert.equal(data.check.controlsReplayed,true);
  assert.equal(data.check.triggers,120);
  assert.ok(data.stops.length>0);
});

test('Huahai retains the transcribed lead, chord, and real onset times',()=>{
  assert.equal(doc.autoStops,true);
  assert.equal(doc.measures.length,8);
  assert.equal(doc.notes.filter(n=>!n.hand).length,45);
  assert.equal(plan.events.length,46);
  assert.deepEqual(plan.goal.map(n=>tileMidi[n.pitch]),doc.notes.map(n=>n.midi));
  for(const [i,n] of plan.goal.entries()){
    near(n.time,doc.notes[i].beat*60/cfg.bpm);
    assert.ok(Math.abs(plan.report.matched.get(n.id).time-n.time)<.051);
  }
});

test('the player stays inside exactly the right plates throughout a pause',()=>{
  assert.equal(plan.stops.length,10);
  assert.equal(plan.stops.filter(s=>s.tiles.length===2).length,1);
  for(const s of plan.stops){
    near(timeAt(s.d,plan.stops,cfg.speed),s.start);
    for(const t of [s.start,s.start+s.seconds/2,s.end]){
      const d=distanceAt(t,plan.stops,cfg.speed);
      near(d,s.d);
      assert.deepEqual(pressedAt(plan.events,d).sort(),[...s.tiles].sort());
    }
    const active=plan.goal.filter(n=>{
      const e=plan.report.matched.get(n.id);
      return e.time<s.start&&e.time+e.duration>s.end;
    });
    assert.equal(active.length,s.tiles.length);
    for(const n of active)near(plan.report.matched.get(n.id).duration,n.length*60/cfg.bpm);
    if(active.length===2)assert.deepEqual(active.map(n=>tileMidi[n.pitch]).sort(),[65,72]);
  }
  near(distanceAt(plan.duration,plan.stops,cfg.speed),routeLength(plan.segs));
});

test('exported keys and waits replay the same note attacks and releases',()=>{
  const data=constructionData(doc.title,score,cfg,result);
  assert.equal(data.physicsVersion,4);
  assert.equal(data.solverStatus,'feasible');
  assert.equal(data.check.controlsReplayed,true);
  assert.equal(data.check.missing+data.check.extra+data.check.split,0);
  assert.equal(data.measures.flatMap(m=>m.visits).length,46);
  assert.equal(data.segments.filter(r=>r.action==='wait').length,10);
  let t=0;
  for(const r of data.segments){
    near(r.until,t+=r.seconds);
    if(r.action==='wait')assert.deepEqual(r.keys,[]);
    else{
      near(r.distance/cfg.speed,r.seconds);
      assert.ok(r.seconds>=.25,'avoid a short tap between a turn and a pause');
    }
  }
  near(t,data.durationSeconds);
  const {events}=replayControls(data.path[0],data.segments,data.tiles,cfg);
  for(const [i,e] of events.entries()){
    const contact=data.plateContacts[i];
    assert.equal(e.tile,contact.tile);
    near(e.time,contact.pressSeconds);
    near(e.time+e.duration,contact.releaseAfterSeconds??t);
  }
  const bad=data.segments.map(r=>r.action==='wait'?{...r,tiles:[-1]}:r);
  assert.throws(()=>replayControls(data.path[0],bad,data.tiles,cfg),/停步位置/);
});

test('editing checks the same folded route and rejects a missed hold',()=>{
  const opts={strategy:'reuse',preference:'timing'};
  const pinned=planStops(score,cfg,opts,structuredClone(plan.tiles));
  assert.deepEqual(pinned.path,result.path);
  assert.deepEqual(pinned.plan.stops,plan.stops);
  const off=plan.tiles.map(t=>t.id===plan.stops[0].tiles[0]?{...t,y:500}:t);
  assert.equal(planStops(score,cfg,opts,off),null);
});

test('a dense phrase does not force a pause or change the running clock',()=>{
  assert.equal(planStops(parseScore('1 2 3 4'),{...cfg,bpm:160}),null);
  near(distanceAt(2,[],cfg.speed),cfg.speed*2);
  near(timeAt(10,[],cfg.speed),10/cfg.speed);
});

test('Huahai program route plays the same notes as the A/B program clips',()=>{
  const doc=resolveExample('huahai-program').pianoDocument;
  const reference=resolveExample('huahai-eight').pianoDocument;
  assert.equal(doc.provenance.style,'program_eight');
  assert.equal(compareEight(doc),null);
  const cfg={...defaults,bpm:doc.bpm,speed:doc.tileSpeed};
  const score=fitTileTiming(pianoSlice(doc,1,17,{mode:'playable',key:{shift:0}}),cfg);
  const result=planStops(score,cfg,{strategy:'reuse',preference:'timing'});
  const output=constructionData(doc.title,score,cfg,result);
  assert.equal(output.solverStatus,'feasible');
  assert.equal(output.check.controlsReplayed,true);
  assert.equal(output.check.triggers,87);
  assert.equal(output.stops.length,18);
  assert.deepEqual(output.onsets.map(n=>n.beat),reference.notes.map(n=>n.beat));
  for(const p of compareEight(reference).phrases){
    const matching=output.onsets.filter((n,i)=>doc.notes[i].bar>=p.start&&doc.notes[i].bar<=p.end);
    assert.deepEqual(matching.map(n=>n.pitch-1),p.previous.seq.map(n=>n.pitch));
  }
  assert.equal(output.onsets.at(-1).pitch,8);
});

test('YuE2 constrained ABC keeps all 87 model pitches and the original contour through export',()=>{
  const doc=resolveExample('huahai-eight').pianoDocument;
  const cfg={...defaults,bpm:doc.bpm,speed:doc.tileSpeed};
  const midis=doc.notes.map(n=>n.midi);
  const original=doc.provenance.yue2.originalMidi;
  const contour=seq=>seq.slice(1).map((m,i)=>Math.sign(m-seq[i]));
  assert.equal(midis.length,87);
  assert.ok(Math.max(...original)-Math.min(...original)>12);
  assert.deepEqual(contour(midis),contour(original));
  assert.ok(midis.every(m=>tileMidi.includes(m)));
  assert.equal(midis[81],midis[82]);
  const ab=compareEight(doc);
  assert.equal(ab.choices,21);
  assert.equal(ab.changed,12);
  assert.deepEqual(ab.phrases.map(p=>p.label),['64 小节','72–74 小节']);
  assert.equal(ab.phrases.at(-1).model.text,'1 2 3 6 4 4 3 2 3 5');
  assert.equal(ab.phrases.at(-1).previous.text,"1 2 3 5 1 1' 7 6 7 1'");
  assert.equal(compareEight(resolveExample('huahai-yue2').pianoDocument),null);
  const score=fitTileTiming(pianoSlice(doc,1,17,{mode:'playable',key:{shift:0}}),cfg);
  const result=planStops(score,cfg,{strategy:'reuse',preference:'timing'});
  const output=constructionData(doc.title,score,cfg,result);
  assert.equal(output.solverStatus,'feasible');
  assert.equal(output.check.controlsReplayed,true);
  assert.equal(output.check.triggers,87);
  assert.equal(output.stops.length,18);
  assert.deepEqual(output.onsets.map(n=>tileMidi[n.pitch-1]),midis);
  assert.deepEqual(output.onsets.map(n=>n.beat),doc.notes.map(n=>n.beat));
  assert.equal(output.adaptation.folded+output.adaptation.replaced+output.adaptation.shifted,0);
});
