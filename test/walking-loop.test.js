import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SIZE,
  TILE_STEP,
  WALK_SPEED,
  RUN_SPEED,
  defaults,
  isAlignedTile,
  parseScore,
  segments,
  simulate,
  overlaps
} from '../src/model.js';
import {resolveExample,exampleScore} from '../src/examples.js';
import {autoPlanRoute} from '../src/auto-route.js';

function assertCleanPlan(res,cfg){
  assert.equal(res.feasible,true);
  assert.equal(res.plan.report.missing.length,0);
  assert.equal(res.plan.report.extra.length,0);
  assert.equal(res.plan.report.split.length,0);
  const replayed=simulate(res.plan.tiles,segments(res.path),cfg);
  assert.deepEqual(replayed,res.plan.events);
  for(let i=0;i<res.plan.tiles.length;i++){
    const t=res.plan.tiles[i];
    assert.equal(TILE_STEP,2);
    assert.ok(isAlignedTile(t),`tile (${t.x},${t.y}) must obey half-brick step 2`);
    for(let j=i+1;j<res.plan.tiles.length;j++){
      assert.equal(overlaps(t,res.plan.tiles[j]),false,`tiles ${t.id} and ${res.plan.tiles[j].id} overlap`);
    }
  }
}

test('calibrated walking speed (1.43 bricks/s) and running speed (4.85 bricks/s) match empirical game ratios',()=>{
  assert.equal(WALK_SPEED,5.72);
  assert.equal(WALK_SPEED/SIZE,1.43);
  assert.equal(RUN_SPEED,19.4);
  assert.equal(RUN_SPEED/SIZE,4.85);
});

test('single repeated 4/4 bar at walking speed closes into a half-brick-aligned cyclic reuse loop',()=>{
  const score=parseScore('5 5 6 6 | 5 5 6 6 | 7 5 2 -');
  const walkCfg={...defaults,bpm:85.8,speed:WALK_SPEED};
  const walkRes=autoPlanRoute(score,walkCfg,{strategy:'balanced'});
  assertCleanPlan(walkRes,walkCfg);
  assert.equal(walkRes.baseline.tiles,11);
  assert.equal(walkRes.stats.tiles,7);
  assert.equal(walkRes.stats.reused,4);

  const runCfg={...defaults,bpm:85.8,speed:RUN_SPEED};
  const runRes=autoPlanRoute(score,runCfg,{strategy:'balanced'});
  assertCleanPlan(runRes,runCfg);
  assert.equal(runRes.stats.tiles,7);
  assert.ok(walkRes.stats.siteArea<runRes.stats.siteArea*0.55);
});

test('CLANNAD Dango Daikazoku built-in walking example generates multi-ring cyclic reuse and switches cleanly to running',()=>{
  const ex=resolveExample('dango-daikazoku');
  assert.equal(ex.id,'dango-daikazoku');
  assert.equal(ex.speed,WALK_SPEED);
  const score=exampleScore(ex,ex.text,ex.bpm);
  assert.equal(score.errors.length,0);
  assert.equal(score.notes.length,116);

  const walkCfg={...defaults,bpm:ex.bpm,speed:WALK_SPEED};
  const walkRes=autoPlanRoute(score,walkCfg,{strategy:'balanced',preference:'route'});
  assertCleanPlan(walkRes,walkCfg);
  assert.equal(walkRes.name,'多环循环绕圈');
  assert.equal(walkRes.stats.tiles,58);
  assert.equal(walkRes.stats.reused,58);
  assert.ok(walkRes.handStats.maxMs<1);
  assert.ok(Math.max(walkRes.stats.siteWidth,walkRes.stats.siteHeight)<=64);

  const runCfg={...defaults,bpm:ex.bpm,speed:RUN_SPEED};
  const runRes=autoPlanRoute(score,runCfg,{strategy:'balanced',preference:'route'});
  assertCleanPlan(runRes,runCfg);
  assert.equal(runRes.plan.events.length,116);
  assert.ok(runRes.stats.siteArea>walkRes.stats.siteArea*2.5);
});
