import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {defaults,withAccompaniment,parseScore,segments,simulate,overlaps,compare,groupOnsets,straightPath,arrange} from '../src/model.js';
import {planHand,handDefaults,handConstraints,violations} from '../src/hand-plan.js';
import {prepareFull} from '../src/full-score.js';
import {constructionData} from '../src/plan-export.js';
const haruhikage=new URL('../.local-scores/haruhikage.json',import.meta.url);
const localScore={skip:!existsSync(haruhikage)&&'缺少本地曲谱 haruhikage.json'};
const score=localScore.skip?null:withAccompaniment(prepareFull(JSON.parse(readFileSync(haruhikage)),1,136,true),'',true);
const cfg={...defaults,bpm:72},base=score&&arrange(score,straightPath(score,cfg),cfg);
function verify(r){
 assert.equal(r.feasible,true);const p=r.plan,ss=segments(r.path);
 assert.ok(ss.slice(1,-1).every(s=>s.len>=r.limits.minRun));assert.ok(ss.length-1<=r.limits.maxTurns);
 for(const [i,t] of p.tiles.entries()){assert.ok(Number.isInteger(t.x)&&Number.isInteger(t.y));assert.ok(!p.tiles.slice(i+1).some(v=>overlaps(t,v)))}
 const ev=simulate(p.tiles,ss,cfg);assert.deepEqual(ev,p.events);const check=compare(p.goal,ev);
 assert.equal(ev.length,672);assert.equal(check.matched.size,672);assert.equal(check.split.length+check.missing.length+check.extra.length,0);
 for(const g of groupOnsets(p.goal)){assert.equal(new Set(g.map(n=>check.matched.get(n.id).d)).size,1);assert.ok(Math.abs(g[0].time-check.matched.get(g[0].id).time)*1000<=r.limits.maxMs+1e-6)}
 assert.ok(r.handStats.siteArea<=r.limits.maxArea&&p.tiles.length<=r.limits.maxTiles);assert.deepEqual(violations(r.handStats,r.limits),[]);
 const phrase=r.phrases[0],pattern=bar=>p.goal.filter(n=>n.bar>=bar&&n.bar<bar+phrase.bars).map(n=>[n.beat-3*(bar-1),n.length,n.pitch,check.matched.get(n.id).tile]);
 assert.ok(phrase.bars>=r.limits.minBars);assert.deepEqual(pattern(phrase.from),pattern(phrase.to));
}
test('2×2 全身触发：不将旧点触发方案当作合规，按实际约束重算',localScore,()=>{
 const strict=planHand(score,cfg,handDefaults,base);
 if(strict.feasible)verify(strict);else{assert.equal(strict.path.length,0);assert.ok(strict.closest.reasons.length)}
 const r=planHand(score,cfg,{...handDefaults,maxTiles:650,maxArea:150000},base);verify(r);
 assert.ok(r.handStats.reversals<=5);const data=constructionData('手跑',score,cfg,r);assert.equal(data.onsets.length,672);assert.deepEqual(data.planningLimits,r.limits);assert.equal(data.runner.width,2);
});
test('12 格直跑和总场地宽度限制按完整身位计算',localScore,()=>{
 const r=planHand(score,cfg,{minRun:12,maxTiles:660,maxArea:250000,maxTurns:75,priority:'turns',maxWidth:100},base);verify(r);assert.ok(r.handStats.minRun>=12);assert.ok(r.handStats.siteWidth<=100);
});
test('严格限制失败时没有替代砖图',localScore,()=>{
 const r=planHand(score,cfg,{maxTurns:0,maxTiles:4,maxArea:16},base);assert.equal(r.feasible,false);assert.equal(r.path.length+r.plan.tiles.length,0);assert.ok(r.closest.reasons.length>0);
});
test('非法参数不能静默修正',()=>{
 for(const changes of [{minRun:0},{maxTurns:-1},{minBars:.5},{maxMs:NaN},{priority:'unknown'}])assert.throws(()=>handConstraints(changes));
});
test('无复奏的输入可以取消最少复用小节要求，保留原速直跑',()=>{
 const s=parseScore('1 2 3 4');const r=planHand(s,cfg,{minBars:0,maxTurns:0});assert.equal(r.feasible,true);assert.equal(r.handStats.turns,0);assert.equal(r.plan.goal.length,4);
 assert.equal(planHand(s,cfg,{minBars:2,maxTurns:0}).feasible,false);
});
