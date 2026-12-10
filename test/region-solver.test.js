import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {defaults as cfg,parseScore,simulate,segments,P} from '../src/model.js';
import {solveRegionJob} from '../src/region-solver.js';
import {planPaintedAreaWithMilp} from '../src/area-plan.js';

const EXAMPLE=JSON.parse(readFileSync(new URL('../fixtures/loop-region.json',import.meta.url),'utf8'));

test('Web 管线全流程（时空 A* + HiGHS WASM + ALNS）：有孔场地两圈后向上退出求得 5 砖最优解',async()=>{
 const r=await solveRegionJob(EXAMPLE,{iterations:5,seed:42});
 assert.equal(r.solverStatus,'feasible');
 assert.equal(r.stats.tiles,5);
 assert.equal(r.stats.turns,7);
 assert.deepEqual(r.segments.map(s=>s.distance),[12,12,12,12,12,12,12,22]);
 assert.equal(r.check.triggers,9);
 assert.equal(r.check.controlsReplayed,true);
 assert.equal(r.check.bodyInRegion,true);
 assert.equal(r.check.tilesInRegion,true);
 assert.ok(r.pipeline.exactWalkCalls>0);
 assert.ok((r.pipeline.highsStatuses.OPTIMAL||0)>0);
 assert.equal(r.pipeline.repairs,5);
 assert.ok(r.pipeline.alnsWeights);
});

test('自定义设计器路点固定与锁定砖保留：HiGHS 整数规划保留预置砖编号与坐标',async()=>{
 const job={
  ...EXAMPLE,
  designerLayout:{
   form:'custom',
   schema_version:1,
   cells:107,
   waypoints:[[0,0],[12,0],[12,12],[0,12],[0,0],[12,0],[12,12],[0,12],[0,0],[0,-10]]
  },
  lockedTiles:[{id:57,pitch:0,x:5,y:-2}]
 };
 const r=await solveRegionJob(job,{iterations:5});
 assert.equal(r.solverStatus,'feasible');
 assert.equal(r.stats.tiles,5);
 assert.ok(r.tiles.some(t=>t.id===57&&t.pitch===0&&t.x===5&&t.y===-2));
 assert.equal(r.pipeline.repairs,0);
});

test('硬限制不可松弛：一砖上限无法演奏五音曲目时明确返回 unknown',async()=>{
 const r=await solveRegionJob({...EXAMPLE,limits:{maxTiles:1}},{iterations:0});
 assert.equal(r.solverStatus,'unknown');
 assert.equal(r.tiles,undefined);
});

test('无模板不规则障碍与禁摆通道（~）：时空 A* 自动绕障走满 19 步并在合法区布砖',async()=>{
 const rows=[
  ...Array(4).fill('......###......'),
  ...Array(5).fill('...............'),
  '...~~~~~~~~~...'
 ];
 const r=await solveRegionJob({
  region:{rows},
  start:{x:2,y:2},
  end:{x:13,y:2},
  distance:19,
  text:'1',
  tolerance:0
 },{iterations:3});
 assert.equal(r.solverStatus,'feasible');
 assert.equal(r.stats.tiles,1);
 assert.equal(r.check.controlsReplayed,true);
 assert.equal(r.check.bodyInRegion,true);
 assert.equal(r.check.tilesInRegion,true);
});

test('4×4 人物身位不可穿过 3 小格窄缝：自动寻路返回 unknown，强制直穿返回 invalid',async()=>{
 const region={rows:[
  ...Array(2).fill('......###......'),
  ...Array(3).fill('...............'),
  ...Array(2).fill('......###......')
 ]};
 const base={region,text:'1',start:{x:2,y:3},end:{x:13,y:3},distance:11};
 const r=await solveRegionJob(base,{iterations:0});
 assert.equal(r.solverStatus,'unknown');
 assert.equal(r.tiles,undefined);

 const fixed=await solveRegionJob({...base,path:[base.start,base.end]},{iterations:0});
 assert.equal(fixed.solverStatus,'invalid');
 assert.match(fixed.message,/4×4/);
});

test('网页涂区异步 HiGHS MILP 管线：带孔环形涂区自动规划两圈复用并物理回放零误差',async()=>{
 const cells=[];
 for(let y=0;y<3;y++)for(let x=0;x<3;x++){
  if(x===1&&y===1)continue; // hollow center in 3×3 brick ring (perimeter = 32 sub-cells)
  cells.push(P(x,y));
 }
 const score=parseScore('1 2 3 4 | 1 2 3 4');
 const c={...cfg,bpm:145.5}; // 8 sub-cells per beat -> 64 sub-cells = 2 laps around 3×3 ring
 const res=await planPaintedAreaWithMilp(score,c,cells,{strategy:'reuse'});
 assert.equal(res.feasible,true);
 assert.equal(res.stats.tiles,4);
 const events=simulate(res.plan.tiles,segments(res.path),c);
 assert.deepEqual(events,res.plan.events);
 assert.equal(res.plan.report.missing.length+res.plan.report.extra.length+res.plan.report.split.length,0);
});
