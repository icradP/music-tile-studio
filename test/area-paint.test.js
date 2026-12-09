import test from 'node:test';
import assert from 'node:assert/strict';
import {worldCell,cellStroke,paintedRegion} from '../src/area-grid.js';
import {planPaintedArea} from '../src/area-plan.js';
import {parseScore,defaults,simulate,routeLength} from '../src/model.js';
import {constructionData} from '../src/plan-export.js';
import {compileLand} from '../src/land.js';
import {examples} from '../src/examples.js';
const rect=(w,h,x=0,y=0)=>Array.from({length:w*h},(_,i)=>({x:x+i%w,y:y+Math.floor(i/w)}));
function verify(text,cells,opt={},cfg=defaults){
 const score=parseScore(text),r=planPaintedArea(score,cfg,cells,opt);assert.equal(r.feasible,true,r.reason);
 const land=compileLand(r.region);assert.ok(land.legalPath(r.path));assert.ok(r.plan.tiles.every(land.tile));
 const ev=simulate(r.plan.tiles,r.plan.segs,cfg);assert.equal(ev.length,score.notes.length);assert.deepEqual(r.plan.report.split,[]);assert.equal(r.plan.report.matched.size,score.notes.length);
 assert.ok(routeLength(r.plan.segs)>=score.beats*60*cfg.speed/cfg.bpm-1e-7);
 const out=constructionData('test',score,cfg,r);assert.equal(out.check.bodyInRegion,true);assert.equal(out.check.tilesInRegion,true);assert.equal(out.check.controlsReplayed,true);assert.equal(out.solverStatus,'feasible');return r;
}
test('whole-brick brush uses floor at negative positions, joins strokes by edges and preserves holes',()=>{
 assert.deepEqual(worldCell({x:-.1,y:4}),{x:-1,y:1});
 const from={x:-3,y:1},to={x:2,y:4},stroke=cellStroke(from,to);
 assert.deepEqual(stroke[0],from);assert.deepEqual(stroke.at(-1),to);assert.equal(stroke.length,9);
 assert.ok(stroke.slice(1).every((p,i)=>Math.abs(stroke[i].x-p.x)+Math.abs(stroke[i].y-p.y)===1));
 const r=paintedRegion(rect(3,3,-1,-1).filter(p=>p.x||p.y));
 assert.deepEqual(r.origin,{x:-4,y:-4});assert.equal(r.rows[4],'....####....');assert.equal(r.rows.length,12);
});
test('horizontal and vertical one-brick strips allow one return using the original tile',()=>{
 for(const area of [rect(5,1,-12,8),rect(1,5,15,-21)]){
   const r=verify('1 2 1',area);assert.equal(r.stats.tiles,2);assert.equal(r.stats.turns,1);
   assert.ok(r.handStats.maxMs<1e-7);assert.deepEqual(r.plan.events.map(e=>e.tile),[1,2,1]);
   assert.equal(planPaintedArea(parseScore('1 2 1'),defaults,area,{straightOnly:true}).feasible,false);
 }
});
test('straight mode retains ten-cell spacing; tuning and rests preserve the time axis',()=>{
 const r=verify('1 2 3',rect(9,1,27,-9),{straightOnly:true});
 assert.deepEqual(r.plan.events.map(e=>e.d),[0,10,20]);assert.equal(r.stats.turns,0);
 assert.deepEqual(verify('1 - 0 2',rect(11,1),{straightOnly:true}).plan.events.map(e=>e.d),[0,30]);
 verify('1 2 1',rect(9,1),{},{...defaults,speed:17});
});
test('uses the bent corridor rather than its rectangular hull',()=>{
 const bent=[...rect(5,1,-4,6),...rect(1,4,0,7)];
 const r=verify('1 2 3',bent,{useLimits:true,limits:{maxTurns:1,minBars:0}});
 assert.equal(r.stats.turns,1);assert.equal(new Set(r.plan.segs.map(s=>!!s.dx)).size,2);
});
test('honors tiny, split, empty, over-budget regions and hard turn caps without outside previews',()=>{
 const s=parseScore('1 2 1');for(const [area,opts] of [
   [[],{}],[rect(1,1),{}],[[...rect(2,1),...rect(2,1,3,0)],{}],
   [rect(5,1),{useLimits:true,limits:{maxTurns:0,minBars:0}}],[[{x:0,y:0},{x:900,y:900}],{}]
 ]){const r=planPaintedArea(s,defaults,area,opts);assert.equal(r.feasible,false);assert.ok(r.reason);assert.deepEqual(r.path,[]);assert.deepEqual(r.plan.tiles,[])}
});
test('chords remain simultaneous on the legal side of a hole',()=>{
 const cells=rect(12,4,-4,-1).filter(p=>p.x!==1||p.y!==0);
 const r=verify('1+3 2+4 3+5',cells);assert.equal(r.plan.events.length,6);
 assert.equal(new Set(r.plan.events.map(e=>e.time)).size,3);
});
test('Twinkle retains all 42 onsets in a single strip and uses its repeated phrase on a wider site',()=>{
 const e=examples.find(e=>e.id==='twinkle'),cfg={...defaults,bpm:e.bpm};
 const strip=verify(e.text,rect(91,1),{},cfg);assert.ok(strip.stats.tiles<42);assert.ok(strip.handStats.maxMs<1e-7);
 const wide=verify(e.text,rect(46,6,-3,2),{strategy:'balanced'},cfg);
 assert.equal(wide.stats.tiles,28);assert.ok(wide.stats.turns<=6);assert.ok(wide.handStats.repeatBars>=4);
});
