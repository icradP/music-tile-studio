import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {P,defaults,parseScore,segments,targets,simulate,pressedAt,contactOrigins,straightPath,groupOnsets} from '../src/model.js';
import {freeStraight,straightConflict} from '../src/free-straight.js';
import {parseMidiBuffer} from '../src/song-import.js';
import {pianoSlice} from '../src/piano-score.js';
import {performedDocument} from '../src/performed-score.js';
import {leadForConversion} from '../src/track-conversion.js';
import {arrangeDuet} from '../src/duet.js';
import {searchBoard} from '../src/board-search.js';
import {constructionData} from '../src/plan-export.js';
import {usage} from '../src/compact.js';

// Independent raster oracle. With integer vertices every change in interior
// overlap occurs at an integer distance. A midpoint samples the entire open
// step. Compute area directly; never use a planner or contact helper here.
function oracle(tiles,path){
 const out=[];let at=0,old=new Set();
 for(let i=1;i<path.length;i++){
   const a=path[i-1],b=path[i],dx=Math.sign(b.x-a.x),dy=Math.sign(b.y-a.y);
   for(let j=0;j<Math.abs(a.x-b.x)+Math.abs(a.y-b.y);j++,at++){
     const x=a.x+(j+.5)*dx,y=a.y+(j+.5)*dy,now=new Set();
     for(const t of tiles){
       const w=Math.max(0,Math.min(t.x+4,x+1)-Math.max(t.x,x-1)),h=Math.max(0,Math.min(t.y+4,y+1)-Math.max(t.y,y-1));
       if(w*h===0)continue;now.add(t.id);if(!old.has(t.id))out.push([at,t.id,t.pitch]);
     }
     old=now;
   }
 }
 return out.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
}
const triples=(ts,path,cfg=defaults)=>simulate(ts,segments(path),cfg).map(e=>[e.d,e.tile,e.pitch]);
test('截图三排砖：中线只压中排，跨缝可压两排，WASD 及所有整数错位均按覆盖面积判定',()=>{
 for(const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]){
   const point=(u,v)=>P(dx*u-dy*v,dy*u+dx*v);
   const tiles=[-4,0,4].map((v,i)=>{const a=point(10,v),b=point(14,v+4);return {id:i+1,pitch:i,x:Math.min(a.x,b.x),y:Math.min(a.y,b.y)}});
   for(let cross=-4;cross<=8;cross++){
     const path=[point(0,cross),point(20,cross)],got=triples(tiles,path);
     assert.deepEqual(got,oracle(tiles,path));
     if(cross===2)assert.deepEqual(got,[[9,2,1]]);
     if(cross===4)assert.deepEqual(got,[[9,2,1],[9,3,2]]);
     const origins=new Set([...contactOrigins(segments(path),defaults)].map(p=>p.x+','+p.y));
     for(const t of tiles)assert.equal(origins.has(t.x+','+t.y),got.some(g=>g[1]===t.id));
   }
 }
});
test('到边界就掉头、沿边行进、碰角和结束在边界的压板状态',()=>{
 const t={x:4,y:4,id:1,pitch:2};
 for(const ps of [[P(0,3),P(12,3)],[P(0,5),P(3,5),P(0,5)],[P(3,0),P(3,3),P(6,3)],[P(0,5),P(3,5)]])assert.deepEqual(triples([t],ps),[]);
 const ps=[P(4,6),P(3,6),P(4,6),P(3,6),P(3,7),P(4,7),P(3,7)];
 assert.deepEqual(triples([t],ps),oracle([t],ps));const spans=simulate([t],segments(ps),defaults);
 assert.deepEqual(spans.map(s=>s.d),[0,4]);assert.deepEqual(pressedAt(spans,0),[1]);
 for(const d of [1,3,3.5,4,6])assert.deepEqual(pressedAt(spans,d),[]);
 assert.deepEqual(pressedAt(spans,4.001),[1]);assert.equal(spans.at(-1).endInside,false);
});
test('限定场地：锁定三排，不能用擦边凑三和弦，沿接缝能奏真正双音',()=>{
 const tiles=[-4,0,4].map((y,i)=>({x:12,y,id:i+1,pitch:i}));
 const cfg=defaults,region={origin:P(-2,-5),rows:Array(15).fill('.'.repeat(26))};
 for(const [y,text,ok] of [[2,'0 2',true],[2,'0 1+2+3',false],[4,'0 2+3',true]]){
   const score=parseScore(text),r=searchBoard(score,cfg,{region,tiles,start:P(1,y),end:P(21,y),distance:20,maxTurns:0,tolerance:0});
   assert.equal(r.feasible,ok);if(ok)assert.deepEqual(triples(tiles,r.path),oracle(tiles,r.path));
 }
 const g=targets(parseScore('0 1+3+5'),cfg);assert.match(straightConflict(g),/第 1 音.*同时新踩 3/);
 assert.equal(freeStraight(g,segments([P(0,2),P(20,2)]),cfg),null);
});
const summer=new URL('../.local-scores/full/summer.mid',import.meta.url);
test('Summer 整首双轨：54 小节逐步复核，每块砖都实际覆盖，保留主旋律与独立伴奏的每次起音',{skip:!existsSync(summer)&&'缺少本地曲谱 summer.mid'},()=>{
 const file=readFileSync(summer);
 const doc=performedDocument({...parseMidiBuffer(file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength),{whole:true}).pianoDocument,tileTranspose:-2});
 const base=pianoSlice(doc),lead=leadForConversion(base.source.filter(n=>n.hand===0),{...base,inputErrors:[]},-2).melody;
 assert.equal(doc.measures.length,54);assert.equal(lead.notes.length,490);
 for(const [step,bpm,count,backing,chords] of [[1,90,657,204,109],[.5,73,839,408,231]]){
   const cfg={...defaults,bpm},r=arrangeDuet(base,lead,'arpeggio',{step}),s=r.score,path=straightPath(s,cfg),ss=segments(path),g=targets(s,cfg);
   const p=freeStraight(g,ss,cfg);assert.ok(p);assert.equal(p.goal.length,count);assert.equal(p.report.matched.size,count);
   assert.equal(r.backing.length,backing);assert.equal(groupOnsets(g).filter(g=>g.length===2).length,chords);
   assert.equal(s.notes.flatMap(n=>n.parts.filter(q=>q.role==='lead')).length,490);
   assert.equal(s.notes.flatMap(n=>n.parts.filter(q=>q.role==='backing')).length,backing);
   assert.deepEqual(triples(p.tiles,path,cfg),oracle(p.tiles,path));
   const out=constructionData('双轨',s,cfg,{path,plan:p,baseline:usage(p)});
   assert.equal(out.physicsVersion,3);assert.equal(out.solverStatus,'feasible');assert.equal(out.check.missing+out.check.extra+out.check.split,0);
   if(step===.5){
     const fast={...cfg,bpm:90},go=targets(s,fast);
     assert.equal(freeStraight(go,segments(straightPath(s,fast)),fast),null);
     assert.match(straightConflict(go),/第 24 小节.*砖位已占满/);
   }
 }
});
