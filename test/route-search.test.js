import test from 'node:test';
import assert from 'node:assert/strict';
import {P,defaults,parseScore,arrange,segments,simulate,straightPath,compare} from '../src/model.js';
import {autoPlanRoute,searchBoard} from '../src/auto-route.js';
import {controlSheet,replayControls} from '../src/controls.js';
import {compileLand} from '../src/land.js';
import {constructionData} from '../src/plan-export.js';

const cfg={...defaults,bpm:97},score=parseScore('0*5/12 1 2 3 4 | 1 2 3 4 | 5');
const tiles=[[6,-2],[10,6],[2,10],[-2,2],[-2,-10]].map(([x,y],i)=>({x,y,id:i+1,pitch:i}));
const region={origin:P(-2,-12),rows:Array.from({length:26},(_,j)=>Array.from({length:16},(_,i)=>i-2>=4&&i-2<8&&j-12>=4&&j-12<8?'#':'.').join(''))};
const start=P(0,0),end=P(0,-10);
const path=[start,P(12,0),P(12,12),P(0,12),start,P(12,0),P(12,12),P(0,12),start,end];
test('有孔场地：从锁定砖搜索两圈和出口，导出的八次长按独立重放',()=>{
 const board={region,tiles,start,end,heading:'D',distance:106,tolerance:0};
 const r=autoPlanRoute(score,cfg,{board});assert.ok(r.feasible);assert.deepEqual(r.plan.tiles,tiles);assert.ok(compileLand(region).legalPath(r.path));
 const d=constructionData('两圈后退出',score,cfg,r),expected=['D','S','A','W','D','S','A','W'];
 assert.deepEqual(d.segments.map(s=>s.keys[0]),expected);assert.deepEqual(d.segments.map(s=>s.distance),[12,12,12,12,12,12,12,22]);
 assert.equal(d.stats.turns,7);assert.equal(d.check.controlsReplayed,true);const again=replayControls(start,d.segments,tiles,cfg);assert.deepEqual(again.events,r.plan.events);
 assert.deepEqual(again.events.map(e=>e.d),[5,17,29,41,53,65,77,89,101]);
 const j=d.junctions.find(p=>p.x===0&&p.y===0);assert.deepEqual(j.visits.map(v=>[v.at,v.action]),[[0,'起跑'],[48,'换 D'],[96,'保持 W']]);
 assert.deepEqual(path[8],start);assert.deepEqual(controlSheet(path,tiles,cfg,again.events).runs,d.segments);
});
test('固定路线全局回退能修复贪心失配，也能减少已可行布局的实体数',()=>{
 const cfg=defaults;
 let s=parseScore('2 1/2 2+4/2'),p=[P(0,2),P(10,2),P(6,2),P(6,8)];
 const greedy=arrange(s,p,cfg,{repair:false});assert.deepEqual(greedy.events,simulate(greedy.tiles,segments(p),cfg));
 const repaired=arrange(s,p,cfg);assert.equal(repaired.report.missing.length,0);assert.equal(repaired.report.split.length,0);
 s=parseScore('1+3/2 1 1/2 1 1/2');p=[P(0,2),P(0,-4),P(6,-4),P(-6,-4),P(-6,16)];
 const c97={...cfg,bpm:97},greedy2=arrange(s,p,c97,{repair:false}),best=arrange(s,p,c97,{minimizeTiles:true});
 assert.ok(best.tiles.length<greedy2.tiles.length&&best.tiles.length===5);assert.deepEqual(simulate(best.tiles,segments(p),c97),best.events);
 assert.equal(compare(best.goal,best.events).matched.size,s.notes.length);
});
test('禁摆通道与锁定砖：检查完整砖面，新砖不能破坏早先经过的路段',()=>{
 const l=compileLand({origin:P(-2,-1),rows:['....~....','....~....','....~....','....~....','##..~..##']});
 assert.ok(l.tile({x:-2,y:-1}));assert.equal(l.tile({x:-1,y:-1}),false);assert.ok(l.legalPath([P(2,1),P(2,2)]));
 const keep=tiles.slice(0,4),r=arrange(score,path,cfg,{region,lockedTiles:keep,budget:8000});
 assert.equal(r.feasible,true);assert.equal(r.tiles.length,5);assert.deepEqual(r.tiles.slice(0,4),keep);assert.deepEqual(r.events.map(n=>n.d),[5,17,29,41,53,65,77,89,101]);
 const bad=arrange(score,[P(0,4),P(10,4)],cfg,{region});assert.equal(bad.feasible,false);assert.match(bad.reason,/越出/);
 assert.throws(()=>arrange(score,path,cfg,{region,lockedTiles:[{id:1,x:2,y:2,pitch:0}]}),/禁摆/);
});
test('密集短音不删音，过严场地限制只返回未通过校验的参考预览',()=>{
 const s=parseScore("1/4 2/4 3/4 4/4 5/4 6/4 7/4 1'/4");
 const r=autoPlanRoute(s,cfg);assert.ok(r.feasible);assert.equal(r.plan.events.length,8);assert.deepEqual(r.plan.events.map(e=>e.pitch),[0,1,2,3,4,5,6,7]);
 const hard=autoPlanRoute(parseScore('1 2 3'),cfg,{useLimits:true,limits:{maxTiles:1,minBars:0,maxTurns:0}});
 assert.equal(hard.feasible,false);assert.equal(hard.status,'unknown');assert.ok(hard.issues.some(s=>s.includes('上限 1')));assert.ok(hard.path.length);
 const tri=autoPlanRoute(parseScore('0 1+3+5'),{...cfg,voices:2});assert.equal(tri.feasible,false);assert.ok(tri.plan.report.missing.length);
 const ok=autoPlanRoute(parseScore('1 2 3'),cfg,{useLimits:true,limits:{maxTurns:0,minBars:0,maxTiles:3}});assert.ok(ok.feasible);assert.equal(ok.stats.turns,0);
});
test('不锁定砖位也能自动发现重复乐句之后的分支出口',()=>{
 const r=autoPlanRoute(score,cfg,{strategy:'balanced'});assert.ok(r.feasible);assert.equal(r.plan.tiles.length,5);assert.equal(r.plan.events.length,9);assert.ok(r.stats.turns>=7&&r.stats.turns<=8);
 assert.deepEqual(simulate(r.plan.tiles,r.plan.segs,cfg).map(e=>e.pitch),[0,1,2,3,0,1,2,3,4]);
});
test('固定砖区区分预算耗尽、不连通和完整路径，保留冷却且忽略旧宽度',()=>{
 const board={region,tiles,start,end,heading:'D',distance:106,tolerance:0};
 assert.equal(searchBoard(score,cfg,{...board,budget:1}).status,'unknown');
 assert.equal(searchBoard(score,cfg,{...board,distance:105}).status,'infeasible');
 assert.equal(searchBoard(score,cfg,{...board,end:P(4,4)}).status,'infeasible');
 assert.equal(searchBoard(score,{...cfg,retrigger:false},board).feasible,false);
 assert.equal(searchBoard(score,{...cfg,cooldown:3000},board).feasible,false);
 const simple={region:{origin:P(-2,0),rows:Array(5).fill('...............')},tiles:[{x:4,y:0,id:1,pitch:0}],start:P(0,2),end:P(10,2),distance:10};
 const s={beats:1,notes:[{beat:3/12,id:1,pitch:0,length:.5}],errors:[]};
 assert.deepEqual(searchBoard(s,{...cfg,width:1},{...simple,tolerance:1e-6}).plan.events.map(e=>e.d),[3]);
});
test('小图独立穷举对照：跑步优先空弯，排除擦边后最少换键数一致',()=>{
 const terrain={origin:P(-2,-2),rows:Array(8).fill('..........')},ts=[{id:1,pitch:0,x:4,y:0}],N=7,a=P(1,2),z=P(4,2);
 const seen=new Map();
 function enumerate(ps,dir,turns,singles=0){
  const here=ps.at(-1);
  if(ps.length===N+1){
    if(here.x!==z.x||here.y!==z.y)return;
    const k=simulate(ts,segments(ps),cfg).map(e=>e.d).join(',');
    const cost=singles*(N+1)+turns;
    seen.set(k,Math.min(seen.get(k)??Infinity,cost));return;
  }
  for(const [i,[x,y]] of [[1,0],[0,1],[-1,0],[0,-1]].entries()){
    const p=P(here.x+x,here.y+y);if(p.x< -1||p.x>7||p.y< -1||p.y>5)continue;
    const turn=dir>=0&&dir!==i;
    // Midpoints suffice on integer unit edges. Test the one physical tile
    // at (4,0) independently of the planner's swept rectangles.
    const touches=q=>Math.abs((q.x+here.x)/2-6)<3&&Math.abs((q.y+here.y)/2-2)<3;
    const single=turn&&(touches(ps.at(-2))||touches(p));
    if(single&&[dir,i].some(d=>d%2?here.x!==6:here.y!==2))continue;
    enumerate([...ps,p],i,turns+Number(turn),singles+Number(single));
  }
 }
 enumerate([a],-1,0);assert.ok(seen.size>=2);
 for(const [k,n] of seen){const s={beats:1,notes:k.split(',').map((d,i)=>({id:i+1,pitch:0,beat:Number(d)/12,length:.1})),errors:[]};
   const r=searchBoard(s,cfg,{region:terrain,tiles:ts,start:a,end:z,distance:N,tolerance:1e-6});
   assert.ok(r.feasible,k);assert.equal(r.plan.segs.length-1,n%(N+1),k);
 }
});
test('圈地多边形保留多个孔和禁摆通道，导入路点能往返同一坐标',async()=>{
 const {rasterizeRegion}=await import('../src/land.js'),{designerRoute}=await import('../src/designer-route.js');
 const rect=(a,b,c,d)=>[P(a,b),P(c,b),P(c,d),P(a,d)];
 const region=rasterizeRegion({outer:[P(0,0),P(18,0),P(18,5),P(16,5),P(16,13),P(0,13)],holes:[rect(1,1,3,3),rect(11,8,15,11)],walkOnly:[rect(6,0,8,13)]});
 const land=compileLand(region);assert.equal(land.legalPath([P(1,1),P(1,2)]),false);assert.ok(!land.legalPath([P(11,8),P(11,9)]));assert.ok(!land.legalPath([P(17,6),P(17,9)]));assert.ok(land.legalPath([P(7,2),P(7,11)]));assert.ok(!land.tile(P(6,0)));
 const route=designerRoute({schema_version:1,form:'custom',waypoints:[[6,3],[8,5],[6,5],[6,3],[6,1]],cells:10},P(-1,-1),2);
 assert.deepEqual(route,[P(-1,-1),P(3,-1),P(3,3),P(-1,3),P(-1,-1),P(-1,-3)]);
});
test('结尾休止仍持续跑步，经过最终路程后不产生额外声音',()=>{
 const cfg=defaults,s=parseScore('1 2 3 2 1 0 0 0'),r=autoPlanRoute(s,cfg);assert.ok(r.feasible);
 assert.equal(r.plan.segs.at(-1).at+r.plan.segs.at(-1).len,80);assert.deepEqual(r.plan.events.map(e=>e.d),[0,10,20,30,40]);
});
