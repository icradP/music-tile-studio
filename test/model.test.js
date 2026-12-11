import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults as cfg,P,parseScore,targets,straightPath,segments,routeLength,locate,overlaps,contacts,simulate,compare,arrange,metrics} from '../src/model.js';
import {examples,resolveExample,exampleScore,recordingTakes} from '../src/examples.js';
const run=(text,path,c=cfg)=>{const s=parseScore(text);return arrange(s,path||straightPath(s,c),c)};
const ds=p=>p.events.map(e=>e.d);
const tile={id:1,pitch:0,x:0,y:0};
test('116.4 BPM 与 19.4 格/秒，一拍十格，两砖间各留六格',()=>{
 const p=run('1 2 3');assert.deepEqual(ds(p),[0,10,20]);assert.deepEqual(p.tiles.map(t=>t.x),[2,12,22]);
 assert.deepEqual(p.tiles.slice(1).map((t,i)=>t.x-p.tiles[i].x-4),[6,6]);assert.equal(p.report.extra.length+p.report.missing.length,0);
});
test('半拍、延音与休止',()=>{
 const half=run('1/2 2/2 3');
 assert.equal(half.events[0].d,0);assert.equal(half.events[2].d,10);assert.equal(Math.abs(half.events[1].d-5),1);
 assert.deepEqual(ds(run('1/2 2/2 3',null,{...cfg,bpm:97})),[0,6,12]);
 assert.deepEqual(ds(run('1 - 0 2')),[0,30]);
 assert.deepEqual(ds(run('0 1/2 | 0/2 2')),[10,20]);assert.equal(parseScore('1 - - | 0').notes[0].length,3);
});
test('简谱解析保留节拍与高音，精确指出错记号',()=>{
 const s=parseScore("１/４  1' | 7/2");assert.deepEqual(s.notes.map(t=>[t.pitch,t.beat,t.length]),[[0,0,.25],[7,.25,1],[6,1.25,.5]]);
 const e=parseScore("1 | 2' 8 x 1/0");assert.deepEqual(e.errors.map(x=>x.slice(0,5)),['第 3 个','第 4 个','第 5 个','第 6 个']);assert.match(e.errors[0],/超出音域/);
 assert.equal(parseScore('- 0 -').errors.length,2);assert.ok(parseScore('').errors.length);assert.deepEqual(parseScore('0 0').notes,[]);
});
test('累计取整不会产生逐音漂移',()=>{
 const c={...cfg,bpm:113},p=run(Array.from({length:40},(_,i)=>String(1+i%7)).join(' '),null,c);
 assert.equal(p.report.missing.length,0);assert.ok(p.events.every((e,i)=>Math.abs(e.d-i*c.speed*60/c.bpm)<=1.00001));
});
test('实际弧长跨越直角，路线缩短时保留并标明无法放置的音',()=>{
 const path=[P(0,2),P(12,2),P(12,20)],p=run('1 2 3',path);
 assert.deepEqual(ds(p),[0,10,20]);assert.equal(p.events[2].dir,'向下 S');
 assert.deepEqual(locate(p.segs,20).y,10);assert.equal(routeLength(p.segs),30);
 const short=run('1 2 3',[P(0,2),P(7,2)]);assert.deepEqual(short.report.missing.map(n=>n.id),[2,3]);
 assert.match(short.reasons.get(2),/3.0 格/);assert.match(short.reasons.get(3),/13.0 格/);
});
test('一次进入跨拐点、停留、边界相切，不重复触发',()=>{
 const s=segments([P(-2,2),P(2,2),P(2,4),P(0,4),P(0,8)]);
 assert.deepEqual(contacts(tile,s,cfg),[{d:0,exit:10,dir:'向右 D',startInside:false,endInside:false}]);assert.equal(simulate([tile],s,cfg).length,1);
});
test('离开后折返复用一砖，关闭重触发或启用冷却时只响一次',()=>{
 const path=[P(0,2),P(12,2),P(0,2)],p=run('1 0 1',path);
 assert.equal(p.tiles.length,1);assert.deepEqual(ds(p),[0,20]);assert.deepEqual(p.events.map(e=>e.tile),[1,1]);
 assert.equal(simulate(p.tiles,p.segs,{...cfg,retrigger:false}).length,1);
 assert.equal(simulate(p.tiles,p.segs,{...cfg,cooldown:1100}).length,1);
 const inside=segments([P(0,2),P(4,2),P(0,2)]);assert.equal(simulate([tile],inside,cfg).length,1);
});
test('两砖公共边同时发声，旧宽度与沿边容差不再放大或缩小人物',()=>{
 const e=resolveExample('seam'),s=segments(e.path),goal=targets(exampleScore(e,e.text,cfg.bpm),cfg),events=simulate(e.tiles,s,cfg);
 assert.deepEqual(events.map(e=>e.d),[10,10]);assert.deepEqual(events.map(e=>e.pitch),[0,2]);assert.equal(compare(goal,events).matched.size,2);
 assert.equal(overlaps(...e.tiles),false);assert.equal(simulate(e.tiles,s,{...cfg,voices:1}).length,1);
 assert.deepEqual(simulate(e.tiles,s,{...cfg,width:2}).map(e=>e.d),[10,10]);assert.deepEqual(simulate(e.tiles,s,{...cfg,edge:.5}).map(e=>e.d),[10,10]);
});
test('整路回放拒绝交叉后产生的额外音，不修改指定路线',()=>{
 const path=[P(0,2),P(12,2),P(12,12),P(-4,12),P(-4,2),P(8,2)];
 const backup=structuredClone(path),p=run('1 2',path);assert.deepEqual(path,backup);
 assert.equal(p.report.extra.length,0);assert.ok(p.report.missing.some(n=>n.id===1));
 const raw=simulate([tile],p.segs,cfg);assert.equal(raw.length,2);assert.equal(compare(targets(parseScore('1'),cfg),raw).extra.length,1);
});
test('砖位手调、变速、固定路线改速后都用几何事件校验',()=>{
 const p=run('1 2 3');const moved=p.tiles.map(t=>t.id===2?{...t,x:16}:t),ev=simulate(moved,p.segs,cfg),r=compare(p.goal,ev);
 assert.equal(ev[1].d,14);assert.deepEqual(r.missing.map(t=>t.id),[2]);assert.equal(r.extra.length,1);
 const fast=run('1 2 3',null,{...cfg,speed:38.8});assert.deepEqual(ds(fast),[0,20,40]);
 assert.ok(overlaps(tile,{...tile,x:3,y:3}));assert.equal(overlaps(tile,{...tile,x:4}),false);
});
test('两遍视频分别保留八次非等时起音，改 BPM 不改变实测秒数',()=>{
 const takes=recordingTakes;
 for(const e of takes)for(const bpm of [100,116.4]){
   const s=exampleScore(e,e.text,bpm),t=targets(s,{...cfg,bpm});
   assert.deepEqual(t.map(n=>Number(n.time.toFixed(3))),e.times);assert.deepEqual(t.map(n=>n.pitch),[2,1,0,1,2,3,2,1]);
 }assert.notDeepEqual(takes[0].times,takes[1].times);
});
test('复杂示例完整可跑，推荐指标包含偏差、操作、数量及占地',()=>{
 const e=resolveExample('valley'),plan=run(e.text,e.path);assert.deepEqual(ds(plan),[0,10,20,30,40,50,60,70]);
 const m=metrics(plan,cfg);assert.ok(m.mean<1e-8);assert.ok(m.difficulty>=2);assert.ok(m.area>0);assert.ok(Number.isFinite(m.rank));
 for(const [i,t] of plan.tiles.entries())assert.ok(!plan.tiles.slice(i+1).some(other=>overlaps(t,other)));
});
test('越过终点的目标不能借容差匹配，限声未响的砖不进入冷却',()=>{
 const goal=[{id:1,d:10.4,pitch:0}];
 assert.equal(compare(goal,[{d:10,pitch:0}],10).matched.size,0);
 const s=segments([P(0,0),P(8,0),P(8,2),P(0,2)]);
 const tiles=[{id:1,pitch:0,x:0,y:-4},{id:2,pitch:2,x:0,y:0}];
 assert.deepEqual(simulate(tiles,s,{...cfg,retrigger:false,voices:1}).map(e=>e.tile),[1,2]);
});
test('密集同音按顺序一对一校验，避免只配上最近的一个音',()=>{
 const goal=[{id:1,d:3,pitch:0},{id:2,d:4,pitch:0}];
 const events=[{d:1.6,pitch:0},{d:3.3,pitch:0}];
 const r=compare(goal,events);assert.equal(r.matched.size,2);assert.equal(r.matched.get(1),events[0]);
});
