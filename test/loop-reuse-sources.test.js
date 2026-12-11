import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,RUN_SPEED,WALK_SPEED,segments,simulate,routeLength} from '../src/model.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {timingAudit} from '../src/timing.js';
import {resolveExample,exampleScore} from '../src/examples.js';
import {chooseGridTempo,snapScoreToGrid} from '../src/rhythm-grid.js';
import {searchNetSongs} from '../scripts/net-song-service.mjs';

test('省砖复用 picks the 日字 interlocking loops for 小星星 (ABBA): straight-through hub, exact timing',()=>{
  const ex=resolveExample('twinkle'),base=exampleScore(ex,ex.text,ex.bpm);
  for(const speed of [RUN_SPEED,WALK_SPEED]){
    const pick=speed<=8.5?chooseGridTempo(base.notes,speed,ex.bpm):null;
    const cfg={...defaults,bpm:pick?.bpm??ex.bpm,speed};
    const score=pick?snapScoreToGrid(base,pick.cpb).score:base;
    const res=autoPlanRoute(score,cfg,{strategy:'reuse'});
    assert.equal(res.name,'日字穿插闭环');
    assert.equal(res.feasible,true);
    assert.deepEqual(simulate(res.plan.tiles,segments(res.path),cfg),res.plan.events);
    assert.ok(res.stats.tiles<=21,'tiles '+res.stats.tiles);
    assert.ok(res.stats.turns<=14,'turns '+res.stats.turns);
    assert.ok(timingAudit(res.plan,cfg).maxMs<1e-6);
  }
});

test('省砖复用 never returns the cramped matrix when running: no straight under 1.5 bricks',()=>{
  for(const id of ['dango-daikazoku','ode-to-joy','brahms-lullaby']){
    const ex=resolveExample(id),cfg={...defaults,bpm:ex.bpm,speed:RUN_SPEED};
    const res=autoPlanRoute(exampleScore(ex,ex.text,ex.bpm),cfg,{strategy:'reuse'});
    assert.equal(res.feasible,true);
    const inner=res.plan.segs.slice(1,-1).map(s=>s.len);
    assert.ok(!inner.length||Math.min(...inner)>=6,id+' min straight '+Math.min(...inner));
    assert.ok(routeLength(res.plan.segs)/res.plan.segs.length>=7,id+' average straight too short');
    assert.doesNotMatch(res.name,/共用砖区|八音琴盘/);
  }
});

test('local POP909 and Nottingham indexes are searchable offline',async()=>{
  const pop=await searchNetSongs('周杰伦','pop');
  assert.ok(pop.results.length>=5);
  assert.ok(pop.results.every(r=>r.source==='pop909'));
  assert.ok(pop.results.some(r=>r.title.startsWith('晴天')));
  const folk=await searchNetSongs('waltz','folk');
  assert.ok(folk.results.length>=3&&folk.results.every(r=>r.source==='folk'||r.category==='folk'));
});
