import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,RUN_SPEED,WALK_SPEED,segments,simulate,routeLength,parseScore} from '../src/model.js';
import {constructionData} from '../src/plan-export.js';
import {replayControls} from '../src/controls.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {timingAudit} from '../src/timing.js';
import {resolveExample,exampleScore} from '../src/examples.js';
import {chooseGridTempo,snapScoreToGrid} from '../src/rhythm-grid.js';
import {searchNetSongs} from '../scripts/net-song-service.mjs';

test('跑步按乐句选择空地折返、正中单砖掉头、日字共线或田字四环',()=>{
  const cfg={...defaults,bpm:97};
  for(const [phrase,shape,tiles,turns,singles] of [
    ['12344321','折返',4,1,0],
    ['1234321','折返',4,1,1],
    ['12345674','日字',7,7,0],
    ['1234567457631423','田字',12,15,0]
  ]){
    const score=parseScore('0*2/3 '+[...phrase].map((n,i)=>n+(i===phrase.length-1?'*4/3':'*2')).join(' '));
    const result=autoPlanRoute(score,cfg,{strategy:'reuse'});
    const data=constructionData(phrase,score,cfg,result);
    assert.equal(data.solverStatus,'feasible');
    assert.ok(result.name.includes(shape),result.name);
    assert.equal(data.stats.tiles,tiles);
    assert.equal(data.stats.turns,turns);
    assert.equal(data.turnClearance.alignedTurns,singles);
    assert.equal(data.turnClearance.emptyTurns,turns-singles);
    assert.ok(result.plan.segs.every(s=>s.len>=8));
    const played=replayControls(data.path[0],data.segments,data.tiles,cfg);
    assert.deepEqual(played.events.map(e=>e.pitch+1),[...phrase].map(Number));
    assert.ok(played.events.every((e,i)=>e.d===8+24*i));
  }
});

test('共享边的音高对不上时不会强行共用砖',()=>{
  const cfg={...defaults,bpm:97},s=parseScore('0*2/3 1*2 2*2 3*2 4*2 5*2 6*2 7*2 5*4/3');
  const r=autoPlanRoute(s,cfg,{strategy:'reuse'});
  assert.ok(r.feasible);
  assert.equal(r.handStats.blockedTurns,0);
  assert.deepEqual(r.plan.events.map(e=>e.pitch+1),[1,2,3,4,5,6,7,5]);
});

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
