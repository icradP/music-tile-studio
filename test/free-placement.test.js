import test from 'node:test';
import assert from 'node:assert/strict';
import {P,defaults,parseScore,segments,arrange,candidates,contactOrigins,simulate,contacts,pressedAt,overlaps} from '../src/model.js';
import {freeStraight} from '../src/free-straight.js';
import {compileLand} from '../src/land.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {resolveExample} from '../src/examples.js';

test('offset T: solver chooses a centered tile and two opposite, staggered tiles on four headings',()=>{
 const e=resolveExample('offset-t'),s=parseScore(e.text),cfg={...defaults,bpm:e.bpm};
 for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){
   const a=P(-5,9),p=arrange(s,[a,P(a.x+dx*13,a.y+dy*13)],cfg);
   assert.deepEqual(p.events.map(e=>e.d),[0,4,5]);assert.equal(p.segs.length,1);
   assert.ok(Math.abs((p.events[2].time-p.events[1].time)*1000-1000/19.4)<1e-9);
   assert.deepEqual(pressedAt(p.events,5.001),[1,2,3]);
   const cross=dx?'y':'x',fwd=dx?'x':'y',t=p.tiles;
   assert.equal(t[0][cross]+2,a[cross]);
   assert.deepEqual(t.slice(1).map(q=>q[cross]+2-a[cross]).sort((a,b)=>a-b),[-2,2]);
   assert.equal(Math.abs(t[1][fwd]-t[2][fwd]),1);
   assert.ok(t.every((q,i)=>t.slice(i+1).every(u=>!overlaps(q,u))));
 }
 const auto=autoPlanRoute(s,cfg);assert.equal(auto.stats.turns,0);assert.deepEqual(auto.plan.events.map(e=>e.d),[0,4,5]);
});
test('integer candidates match an independent brute-force contact oracle, including starts, turns, negative and fractional centers',()=>{
 const segs=segments([P(-3.5,1.5),P(7.5,1.5),P(7.5,-6.5),P(-3.5,-6.5),P(-3.5,1.5)]);
 for(const width of [0,3.5,4,6]){
   const cfg={...defaults,width,edge:.25},expected=new Set(),observed=new Map();
   for(let x=-14;x<=15;x++)for(let y=-17;y<=12;y++){
     const hits=contacts({x,y},segs,cfg);if(!hits.length)continue;
     const xy=x+','+y;expected.add(xy);observed.set(xy,hits.map(h=>h.d));
   }
   assert.deepEqual(new Set([...contactOrigins(segs,cfg)].map(p=>p.x+','+p.y)),expected);
   for(const target of [0,.5,4.25,10.75,11,12.25,19,29,38]){
     const valid=([,ds])=>ds.some(d=>Math.abs(target-d)<=1.5+1e-7),want=new Set([...observed].filter(valid).map(([xy])=>xy));
     const got=new Set(candidates({d:target},segs,cfg).map(p=>p.x+','+p.y).filter(xy=>observed.has(xy)&&valid([xy,observed.get(xy)])));
     assert.deepEqual(got,want);
   }
 }
});
test('masked board allows off-grid asymmetric integer positions; initial overlap is a legal first contact',()=>{
 const cfg={...defaults,bpm:291},e=resolveExample('offset-t'),s=parseScore(e.text),path=e.path;
 const positions=[P(-3,2),P(-5,-2),P(-1,-3)];
 const region={origin:P(-7,-8),rows:Array.from({length:19},(_,j)=>Array.from({length:14},(_,i)=>{
   const x=i-7,y=j-8;
   if(positions.some(t=>x>=t.x&&x<t.x+4&&y>=t.y&&y<t.y+4))return '.';
   return x>=-2&&x<2?'~':'#';
 }).join(''))},land=compileLand(region);
 const p=arrange(s,path,cfg,{region});assert.equal(p.feasible,true);assert.ok(land.legalPath(path));assert.ok(p.tiles.every(land.tile));
 assert.deepEqual(p.events.map(e=>e.d),[0,4,5]);
 const only=t=>positions.some(q=>q.x===t.x&&q.y===t.y),r=freeStraight(p.goal,p.segs,cfg,{allowTile:only,tolerance:0});
 assert.deepEqual(r.tiles.map(({x,y})=>({x,y})),positions);
 const startOnly=t=>t.x===-1&&t.y===7,one=freeStraight([{id:1,d:0,pitch:0,beat:0}],p.segs,cfg,{allowTile:startOnly,tolerance:0});assert.equal(one.events[0].d,0);
 assert.deepEqual(simulate(r.tiles,r.segs,cfg),r.events);
});

test('four independently touching tiles at the start are legal; no fixed polyphony or lane count',()=>{
 const s=parseScore('1+2+3+4'),segs=segments([P(0,2),P(10,2)]);
 const goal=s.notes.map(n=>({...n,d:0})),p=freeStraight(goal,segs,defaults);
 assert.deepEqual(p.events.map(e=>e.d),[0,0,0,0]);assert.equal(pressedAt(p.events,.001).length,4);
});
