import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {defaults as cfg,parseScore,withAccompaniment,arrange,straightPath,simulate,segments,overlaps,compare,P,groupOnsets} from '../src/model.js';
import {compactPlan,usage} from '../src/compact.js';
import {prepareFull} from '../src/full-score.js';
import {turnClearance} from '../src/timing.js';
const straight=(s,c=cfg)=>arrange(s,straightPath(s,c),c);
function verified(p){
 const events=simulate(p.plan.tiles,segments(p.path),p.cfg||cfg);
 assert.deepEqual(events,p.plan.events);
 assert.equal(p.plan.report.extra.length+p.plan.report.missing.length+p.plan.report.split.length,0);
 for(const [i,t] of p.plan.tiles.entries()){assert.ok(Number.isInteger(t.x)&&Number.isInteger(t.y));assert.ok(!p.plan.tiles.slice(i+1).some(u=>overlaps(u,t)))}
}
test('和音共享起音和时值，延音不重踩，重音、休止混入与超音域输入有定位',()=>{
 const s=parseScore("1+3/2 - 0 | 5+1'/4");assert.deepEqual(s.errors,[]);
 assert.deepEqual(s.notes.map(n=>[n.pitch,n.beat,n.length]),[[0,0,1.5],[2,0,1.5],[4,2.5,.25],[7,2.5,.25]]);
 for(const text of ['1+1','0+1',"2+3'",'1++3'])assert.match(parseScore(text).errors.join(''),/第 1 个/);
});
test('双声部独立处理休止与音长，同拍同音只需一次踩踏',()=>{
 const s=withAccompaniment(parseScore('1 - 2'),"1/2 0/2 0 4+6");assert.equal(s.beats,3);
 assert.deepEqual(s.notes.map(n=>[n.pitch,n.beat]),[[0,0],[1,2],[3,2],[5,2]]);assert.equal(s.notes[0].part,'主旋律＋伴奏');assert.equal(s.notes[0].length,2);
 const invalid=withAccompaniment(parseScore('1'),'0 x');assert.match(invalid.errors[0],/伴奏.*第 2 个/);
 const longer=withAccompaniment(parseScore('1'),'0 0 5');assert.equal(longer.beats,3);
});
test('普通直线与拐角路线在同一入口布双音，保留源路线',()=>{
 const s=parseScore('0 1+3 2+4'),paths=[straightPath(s,cfg),[P(1,2),P(12,2),P(12,21)]];
 for(const path of paths){
  const original=structuredClone(path),plan=arrange(s,path,cfg);verified({path,plan});assert.deepEqual(original,path);
  assert.deepEqual(plan.events.map(e=>e.d),[10,10,20,20]);
 }
});
test('把和音砖沿路挪一格会提示错开，限声或三音放不下时标出缺音',()=>{
 const s=parseScore('0 1+3'),p=straight(s);const moved=p.tiles.map((t,j)=>j?{...t,x:t.x+1}:t);
 const r=compare(p.goal,simulate(moved,p.segs,cfg));assert.equal(r.missing.length,0);assert.deepEqual(r.split.map(g=>g.map(t=>t.id)),[[1,2]]);
 const capped=straight(s,{...cfg,voices:1});assert.equal(capped.report.missing.length,1);assert.match([...capped.reasons.values()].join(''),/同刻发声上限/);
 const tri=straight(parseScore('0 1+3+5'),{...cfg,voices:2});assert.equal(tri.goal.length,3);assert.ok(tri.report.missing.length);assert.equal(tri.report.split.length,0);
});
test('双声部跑步绕开双砖折返点，走路可用六砖，八个和音均按目标时刻齐奏',()=>{
 const s=withAccompaniment(parseScore('1 2 3 2 | 1 2 3 2'),'3 4 5 4 | 3 4 5 4'),p=compactPlan(s,cfg);verified(p);
 assert.equal(p.baseline.tiles,16);assert.equal(p.stats.tiles,8);assert.equal(p.baseline.area,592);
 assert.equal(turnClearance(p.plan,cfg).emptyTurns,p.stats.turns);
 const walk={...cfg,speed:5.72,bpm:34.32},tight=compactPlan(s,walk);verified({...tight,cfg:walk});
 assert.equal(tight.stats.tiles,6);assert.equal(tight.stats.area,192);
 assert.equal(tight.stats.revisits,10);assert.equal(tight.stats.turns,3);
 assert.ok(turnClearance(tight.plan,cfg).blockedTurns>0);
 for(const g of groupOnsets(p.plan.goal))assert.ok(g.every(n=>Math.abs(p.plan.report.matched.get(n.id).d-n.d)<1e-6));
});
test('同向重复乐句能绕圈重用三块砖，每块砖记录三次访问',()=>{
 const run={...cfg,bpm:97};
 const p=compactPlan(parseScore('1 2 3 | 1 2 3 | 1 2 3'),run);verified({...p,cfg:run});assert.equal(p.name,'矩形绕圈');assert.equal(p.stats.tiles,3);
 assert.equal(turnClearance(p.plan,run).blockedTurns,0);
 assert.deepEqual(p.plan.tiles.map(t=>p.plan.events.filter(e=>e.tile===t.id).length),[3,3,3]);
});
test('不支持重触发或冷却太长时不会冒充省砖成功',()=>{
 for(const c of [{...cfg,retrigger:false},{...cfg,cooldown:5000}]){
  const p=compactPlan(parseScore('1 2 1'),c);assert.equal(p.baseline.tiles,p.stats.tiles);verified({...p,cfg:c});
 }
 const empty=compactPlan(parseScore('0 0'),cfg);assert.equal(empty.stats.tiles,0);assert.equal(empty.name,'保留直线');
});
const haruhikage=new URL('../.local-scores/haruhikage.json',import.meta.url);
test('全曲可以分配试配和音并在长谱中实际复用，端到端回放不多响也不漏音',{skip:!existsSync(haruhikage)&&'缺少本地曲谱 haruhikage.json'},()=>{
 const d=JSON.parse(readFileSync(haruhikage));
 const adapted=prepareFull(d,1,136,true),s=withAccompaniment(adapted,'',true);
 assert.ok(s.notes.length>555);assert.ok(s.notes.some(t=>t.part==='试配'));assert.equal(s.beats,408);
 const c={...cfg,bpm:72},p=compactPlan(adapted,c);verified({...p,cfg:c});assert.ok(p.stats.tiles<555&&p.stats.area<p.baseline.area);assert.equal(p.plan.events.length,555);
 const duet=compactPlan(s,c);verified({...duet,cfg:c});assert.equal(duet.plan.events.length,672);assert.ok(duet.stats.tiles<duet.baseline.tiles&&duet.stats.area<duet.baseline.area);
});
