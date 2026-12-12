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
  arrange,
  compare,
  P,
  segments,
  simulate,
  overlaps
} from '../src/model.js';
import {resolveExample,exampleScore} from '../src/examples.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {runningCornerAudit,turnClearance} from '../src/timing.js';
import {constructionData} from '../src/plan-export.js';
import {handAudit,handDefaults,violations} from '../src/hand-plan.js';
import {pianoRepertoire} from '../src/library-scores.js';
import {pianoSlice} from '../src/piano-score.js';
import {applyPianoTexture} from '../src/melody-guard.js';
import {chooseTileKey,fitTileTiming} from '../src/score-fit.js';

test('跑步检查整个人物经过的弯道，恰好擦边不触发，旧音和双砖也参与判定',()=>{
  const path=[P(1,2),P(12,2),P(12,16)];
  const plate=(x,y,id=1)=>({id,pitch:0,x,y});
  const inspect=(tiles,points=path)=>turnClearance({segs:segments(points),tiles,events:[]},defaults);
  assert.equal(inspect([plate(6,0)]).emptyTurns,1);
  assert.equal(inspect([plate(10,0)]).alignedTurns,1);
  assert.equal(inspect([plate(10,2)]).blockedTurns,1);
  assert.equal(inspect([plate(10,-2),plate(10,2,2)]).blockedTurns,1);
  assert.equal(inspect([plate(8,0)]).blockedTurns,1);
  assert.equal(inspect([plate(8,0)],[P(1,2),P(12,2),P(1,2)]).alignedTurns,1);
  assert.equal(inspect([plate(8,2)],[P(1,2),P(12,2),P(1,2)]).blockedTurns,1);
  // The runner is clear at the corner itself, but grazes the plate a half-cell earlier.
  assert.equal(inspect([plate(6,0)],[P(1,2),P(11,2),P(11,16)]).blockedTurns,1);
  assert.equal(turnClearance({segs:segments(path),tiles:[plate(10,2)]},{speed:WALK_SPEED}).blockedTurns,0);
});

test('手动画出偏心弯时即使音序无误，施工导出仍明确标记未通过',()=>{
  const path=[P(1,2),P(12,2),P(12,16)],score=parseScore('0*4/5 1');
  const plan=arrange(score,path,defaults);
  plan.tiles=[{id:1,pitch:0,x:10,y:2}];
  plan.events=simulate(plan.tiles,plan.segs,defaults);
  plan.report=compare(plan.goal,plan.events);
  assert.equal(plan.report.missing.length+plan.report.extra.length,0);
  const data=constructionData('偏心',score,defaults,{path,plan});
  assert.equal(data.turnClearance.blockedTurns,1);
  assert.equal(data.solverStatus,'unverified');
  assert.ok(data.issues.some(issue=>issue.includes('转弯')));
});

function assertCleanPlan(res,cfg){
  assert.equal(turnClearance(res.plan,cfg).blockedTurns,0);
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
  assert.equal(runRes.stats.turns,1);
  assert.equal(runRes.stats.tiles,8);
  assert.equal(runRes.handStats.emptyTurns,1);
  const loop=autoPlanRoute(score,runCfg,{strategy:'reuse'});
  assertCleanPlan(loop,runCfg);
  assert.equal(loop.stats.tiles,7);
  assert.equal(loop.handStats.emptyTurns,loop.stats.turns);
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
  assert.ok(runRes.stats.siteArea>walkRes.stats.siteArea*2);
  assert.ok(Math.max(runRes.stats.siteWidth,runRes.stats.siteHeight)>Math.max(walkRes.stats.siteWidth,walkRes.stats.siteHeight)*2.5);
});

test('running gait avoids dual-note seam triggers at 90-degree corners across dual-track repertoire and flags manual corner chords',()=>{
  // 1. Dense dual-track chord score across balanced / wide / reuse in Running mode
  const chordText=Array.from({length:8},()=>'1+3 2+4 3+5 4+6 | 5+7 4+6 3+5 -').join(' |\n');
  const chordScore=parseScore(chordText);
  const runCfg={...defaults,bpm:108,speed:RUN_SPEED};
  for(const strategy of ['balanced','wide','reuse']){
    const res=autoPlanRoute(chordScore,runCfg,{strategy});
    assertCleanPlan(res,runCfg);
    const ca=runningCornerAudit(res.plan,runCfg);
    assert.equal(ca.cornerDuals,0,`dense chord score ${strategy} must have 0 corner dual triggers`);
    if(strategy==='balanced'||strategy==='wide'){
      assert.equal(ca.tightRunLegs,0,`${strategy} must avoid <2-brick twitch turns when running`);
    }
  }

  // 2. Piano dual-track repertoire excerpts (childhood, laputa, river, summer) in Running mode
  for(const id of ['childhood','laputa','river','summer']){
    const item=pianoRepertoire.find(r=>r.id===id);
    const [from,to]=item.practiceWindow;
    const cfg={...defaults,bpm:item.practiceBpm,speed:RUN_SPEED};
    const key=chooseTileKey(item.pianoDocument.notes,item.pianoDocument.tileTranspose??null);
    const sliced=pianoSlice(item.pianoDocument,from,to,{key,mode:'playable'});
    const score=fitTileTiming(applyPianoTexture(sliced,'melody-first',{cfg}),cfg);
    for(const strategy of ['balanced','wide','reuse']){
      const res=autoPlanRoute(score,cfg,{strategy});
      assertCleanPlan(res,cfg);
      const ca=runningCornerAudit(res.plan,cfg);
      assert.equal(ca.cornerDuals,0,`${id} ${strategy} must have 0 corner dual triggers`);
    }
  }

  // 3. Manual 90-degree skeleton turn placed directly at a dual-note chord (d = 10) is flagged by runningCornerAudit & violations
  const manualScore=parseScore('1 1+3 5');
  const cornerPath=[P(0,2),P(10,2),P(10,26)];
  const manualPlan=arrange(manualScore,cornerPath,{...defaults,bpm:116.4,speed:RUN_SPEED});
  const auditRun=handAudit(manualScore,{...defaults,bpm:116.4,speed:RUN_SPEED},manualPlan);
  assert.ok(auditRun.cornerDuals>=1,'90-degree turn right at d=10 chord must be flagged in running mode');
  assert.ok(violations(auditRun,{...handDefaults,minBars:0}).some(msg=>msg.includes('拐弯处出现双音')));

  // 4. Walking mode imposes NO corner or U-turn transition restrictions on the exact same corner-chord layout
  const walkPlan=arrange(manualScore,cornerPath,{...defaults,bpm:116.4*(WALK_SPEED/RUN_SPEED),speed:WALK_SPEED});
  const auditWalk=handAudit(manualScore,{...defaults,bpm:116.4*(WALK_SPEED/RUN_SPEED),speed:WALK_SPEED},walkPlan);
  assert.equal(auditWalk.running,false);
  assert.equal(auditWalk.cornerDuals,0);
  assert.equal(auditWalk.cornerRapid,0);
  assert.equal(violations(auditWalk,{...handDefaults,minRun:1,minBars:0}).some(msg=>msg.includes('拐弯')),false);
});

test('running gait places 2D turns and U-turn transitions on empty grass during rests to avoid rapid bursts',()=>{
  // Alternating fast eighth-note bursts (5 cells = 258ms apart at 116.4 BPM) with 3-beat sustained phrase breaths
  const phrase='1/2 2/2 3/2 4/2 5/2 6/2 5 - -';
  const score=parseScore([phrase,phrase,phrase,phrase,phrase,phrase].join(' |\n'));
  const runCfg={...defaults,bpm:116.4,speed:RUN_SPEED};
  for(const strategy of ['balanced','wide']){
    const res=autoPlanRoute(score,runCfg,{strategy});
    assertCleanPlan(res,runCfg);
    assert.ok(res.stats.turns>=2,`${strategy} must still fold into a 2D route with turns`);
    const ca=runningCornerAudit(res.plan,runCfg);
    assert.equal(ca.cornerDuals,0,`${strategy} must have 0 corner/transition dual triggers`);
    assert.equal(ca.cornerRapid,0,`${strategy} must avoid turning inside rapid bursts`);
    assert.equal(ca.cornerTouches,0,`${strategy} should utilize phrase breaths so turns step on nothing`);
    assert.equal(ca.silentTurns,res.stats.turns,`${strategy} every turn should be a silent empty-grass turn`);
  }
});
