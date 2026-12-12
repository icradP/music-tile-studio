import test from 'node:test';
import assert from 'node:assert/strict';
import {compileLand} from '../src/land.js';
import {P,defaults,parseScore,simulate,segments,arrange} from '../src/model.js';
import {searchBoard} from '../src/board-search.js';
import {sweptBody,siteBounds,BODY_SIZE} from '../src/runner.js';
import {usage} from '../src/compact.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {constructionData} from '../src/plan-export.js';
import {resolveExample} from '../src/examples.js';

test('人物宽度为半砖，一格夹道不能走，两格夹道可贴墙通过',()=>{
 assert.equal(BODY_SIZE,2);assert.equal(defaults.width,2);
 for(const width of [1,2,3,4,5]){
  const region={origin:P(-2,-4),rows:Array(12).fill('#'+'~'.repeat(width)+'#')},l=compileLand(region);
  const x=0,valid=width>=2,a=P(x,-2),b=P(x,6);
  assert.equal(l.legalPath([a,b]),valid);assert.equal(!!l.walk[l.index(x,2)],valid);
  assert.equal(l.tile(P(-2,0)),false);
  if(width===2){assert.ok(l.fits(P(0,0)));assert.ok(!l.fits(P(.01,0)))}
  const r=searchBoard(parseScore('0'),{...defaults,width:0},{region,tiles:[],start:a,end:b,distance:8});
  assert.equal(r.feasible,valid,'缩小踩砖参数不改变身宽');
 }
});
test('扫过整条线段，拒绝身体侧碰孔洞和内角侵入，不将整个折线外接框误当墙体',()=>{
 const rows=Array.from({length:12},(_,y)=>Array.from({length:14},(_,x)=>x===6&&y===4?'#':'.').join(''));
 const l=compileLand({rows}),a=P(2,5),b=P(11,5);
 assert.ok(l.fits(a)&&l.fits(b));assert.ok(!l.legalPath([a,b])); // centre line y=5 is clear
 assert.ok(!l.legalPath([a,P(7,5),P(7,2)]));
 assert.ok(l.legalPath([a,P(2,8),P(11,8),b]));
 assert.ok(!l.legalPath([P(0,5),P(0,8)]));assert.ok(l.legalPath([P(2,6),P(11,6)]));
 assert.deepEqual(sweptBody(P(-3,0),P(4,0)),{x:-4,y:-1,X:5,Y:1});
 const manual=arrange(parseScore('1'),[a,b],defaults,{region:{rows}});
 assert.equal(manual.feasible,false);assert.match(manual.reason,/2×2/);
});
test('无墙时可以踩上砖，身体前沿入砖、停留不重响、身体后沿离开后可重响',()=>{
 const t={id:1,x:6,y:0,pitch:0};
 assert.deepEqual(simulate([t],segments([P(0,2),P(9,2),P(7,2)]),defaults).map(e=>[e.d,e.exit]),[[5,11]]);
 assert.deepEqual(simulate([t],segments([P(0,2),P(14,2),P(0,2)]),defaults).map(e=>[e.d,e.exit]),[[5,11],[17,23]]);
 const l=compileLand({origin:P(-2,-2),rows:Array(10).fill('.'.repeat(20))});assert.ok(l.legalPath([P(0,2),P(14,2)]));
});
test('2×2 占地影响限宽、预留面积、地图坐标和导出，关闭踩砖宽度也不缩小场地',()=>{
 const s=parseScore('0 0 0'),p=[P(0,0),P(10,0),P(10,8)],segs=segments(p),u=usage({tiles:[],segs,report:{matched:new Map()}});
 assert.deepEqual(siteBounds(p,[]),{x:-1,y:-1,X:11,Y:9,area:120,span:12});assert.equal(u.siteWidth,12);assert.equal(u.siteHeight,10);
 for(const width of [0,4]){
   const r=autoPlanRoute(s,{...defaults,width},{useLimits:true,limits:{maxWidth:30,minBars:0}});
   assert.equal(r.feasible,false);assert.equal(r.stats.siteWidth,32);
 }
 const ex=resolveExample('twinkle'),cfg={...defaults,bpm:ex.bpm},score=parseScore(ex.text),r=autoPlanRoute(score,cfg);
 assert.equal(r.feasible,true);const d=constructionData(ex.name,score,cfg,r);assert.equal(d.runner.width,2);assert.equal(d.runner.triggerWidth,2);
 assert.equal(d.siteBounds.X-d.siteBounds.x,d.stats.siteWidth);assert.equal(d.check.missing+d.check.extra+d.check.split,0);assert.ok(d.check.controlsReplayed);
});

test('自动候选及无音直道不能绕开显式场地的身体校验',()=>{
 const region={origin:P(-2,0),rows:['.....................','.....##########......','.....................','.....................']};
 for(const text of ['0','1 2']){
   const r=autoPlanRoute(parseScore(text),defaults,{region});
   assert.equal(r.feasible,false);assert.equal(r.path.length,0);
 }
});
