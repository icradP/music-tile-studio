import test from 'node:test';
import assert from 'node:assert/strict';
import {examples,recordingTakes,resolveExample,exampleScore} from '../src/examples.js';
import {defaults,simulate,segments} from '../src/model.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {buildDualTrack} from '../src/chord-track.js';

test('花海跑砖选段保留重复起句、不同收尾与转弯处的双音',()=>{
 const ex=resolveExample('huahai-run'),cfg={...defaults,bpm:ex.bpm,speed:ex.speed};
 const lead=exampleScore(ex,ex.text,cfg.bpm);
 assert.deepEqual(lead.measures.map(m=>m.end),[4,8,12,16,20,24,28,32]);
 const phrases=lead.measures.map(m=>lead.notes.filter(n=>n.beat>=m.beat&&n.beat<m.end).map(n=>n.pitch+1).join(''));
 assert.deepEqual(phrases,['12355','32123','1237888','765665','12355','32121','12355443','832']);
 const score=buildDualTrack(lead,ex.accompaniment);
 assert.deepEqual(score.errors,[]);
 assert.equal(score.notes.length,45);
 assert.deepEqual(score.notes.filter(n=>n.beat===10).map(n=>n.pitch+1),[8,4]);
 const {plan}=autoPlanRoute(score,cfg,{strategy:'balanced',preference:'timing'});
 assert.equal(plan.report.matched.size,45);
 assert.equal(plan.report.extra.length+plan.report.missing.length+plan.report.split.length,0);
});

test('曲库只收一首春日影，两个原片及旧版方案链接仍可用',()=>{
 assert.deepEqual(examples.filter(e=>e.name.includes('春日影')).map(e=>e.id),['haruhikage']);
 assert.equal(examples.filter(e=>e.id==='twinkle').length,1);
 assert.deepEqual([0,1].map(i=>resolveExample('take'+i)),recordingTakes);
 const hand=resolveExample('haruhikage-hand'),duet=resolveExample('haruhikage-duet');
 assert.ok(hand.full&&hand.hand&&hand.thirds);assert.equal(hand.bpm,72);assert.ok(duet.full&&duet.compact&&!duet.hand);
});
test('小星星六个乐句按谱发声，结尾十四音沿用开头的实体砖',()=>{
 const ex=resolveExample('twinkle'),cfg={...defaults,bpm:ex.bpm},s=exampleScore(ex,ex.text,cfg.bpm);
 assert.deepEqual(s.errors,[]);assert.equal(s.measures.length,12);assert.equal(s.beats,48);
 const lines=['1155665','4433221','5544332','5544332','1155665','4433221'];
 assert.equal(s.notes.map(n=>n.pitch+1).join(''),lines.join(''));
 assert.deepEqual(s.notes.map(n=>n.length),lines.flatMap(()=>[1,1,1,1,1,1,2]));
 const r=autoPlanRoute(s,cfg,{strategy:'balanced'});assert.ok(r.feasible);assert.deepEqual(simulate(r.plan.tiles,segments(r.path),cfg),r.plan.events);
 assert.equal(r.plan.goal.length,42);assert.equal(r.plan.report.matched.size,42);
 assert.equal(r.plan.report.extra.length+r.plan.report.split.length,0);
 const visits=r.plan.events.map(e=>e.tile);assert.deepEqual(visits.slice(0,14),visits.slice(-14));assert.ok(r.handStats.maxMs<.001);
});
