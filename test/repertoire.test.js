import test from 'node:test';
import assert from 'node:assert/strict';
import {examples,resolveExample,uniqueWorks} from '../src/examples.js';
import {pianoRepertoire} from '../src/library-scores.js';
import {pianoSlice,referenceEvents} from '../src/piano-score.js';
import {defaults,straightPath,arrange,simulate} from '../src/model.js';
import {constructionData} from '../src/plan-export.js';
import {usage} from '../src/compact.js';
import {autoPlanRoute} from '../src/auto-route.js';
// Long window source counts; null means the written chromatic notes must
// remain audible in reference playback, without a fabricated tile solution.
const expected={
 canon:[112,160,252,40],elise:[146,123,null,34],minuet:[65,37,99,22],laputa:[43,39,null,41],summer:[80,80,144,36],
 mariage:[80,68,null,16],childhood:[71,50,111,53],wind:[34,53,84,50],river:[52,36,87,32],kiss:[43,43,83,34],
 'tori-no-uta':[70,63,129,37],'tooi-sora':[70,22,82,16],kioku:[45,59,98,33],juebieshu:[64,69,130,62],luvsic:[59,95,143,34]
};
test('fifteen continuous long excerpts with independent source staves and a verified runnable practice range each',()=>{
 assert.equal(pianoRepertoire.length,15);
 for(const e of pianoRepertoire){
   assert.equal(examples.filter(n=>n.id===e.id).length,1);assert.ok(e.source.startsWith('https://'));
   for(const [range,long] of [[e.window,true],[e.practiceWindow,false]]){
     const score=pianoSlice(e.pianoDocument,...range),cfg={...defaults,bpm:e.bpm};
     const upper=referenceEvents(score,e.bpm,0),lower=referenceEvents(score,e.bpm,1),[u,l,hits,practiceHits]=expected[e.id];
     if(long){
       assert.deepEqual([upper.length,lower.length],[u,l]);assert.ok(score.beats*60/e.bpm>=20,e.id);
       assert.notDeepEqual(upper.map(n=>n.time),lower.map(n=>n.time));
       if(hits===null){assert.ok(score.unsupported>0&&score.errors.length);continue}
     }
     assert.deepEqual(score.errors,[],e.id);
     const path=straightPath(score,cfg),p=arrange(score,path,cfg);
     assert.equal(p.goal.length,long?hits:practiceHits,e.id);
     // On a straight after the starting footprint, three fresh tones on a
     // single beat cannot all have positive overlap on the leading face.
     if(long&&['canon','summer','childhood','wind','river','kiss','tori-no-uta','tooi-sora','kioku','juebieshu','luvsic'].includes(e.id)){
       assert.ok(p.report.missing.length,e.id);assert.deepEqual(p.events,simulate(p.tiles,p.segs,cfg));
       const out=constructionData(e.name,score,cfg,{plan:p,path,baseline:usage(p)});
       assert.equal(out.solverStatus,'unverified');assert.equal(out.onsets.flatMap(n=>n.written).length,upper.length+lower.length);
       continue;
     }
     assert.equal(p.events.length,long?hits:practiceHits,e.id);
     assert.equal(p.report.extra.length+p.report.missing.length+p.report.split.length,0,e.id);
     assert.deepEqual(p.events,simulate(p.tiles,p.segs,cfg));
     const out=constructionData(e.name,score,cfg,{plan:p,path,baseline:usage(p)});assert.equal(out.scoreSource.url,e.source);assert.equal(out.check.controlsReplayed,true);
     assert.equal(out.onsets.flatMap(n=>n.written).length,upper.length+lower.length);assert.ok(out.onsets.every(n=>n.written.length));
   }
 }
});
test('ground bass, chromatic notes, tie across a bar and slow LH vs sixteenths survive source loading',()=>{
 const c=resolveExample('Canon in D'),s=pianoSlice(c.pianoDocument,...c.practiceWindow);
 assert.deepEqual(s.source.filter(n=>n.hand===0).map(n=>n.midi),[78,76,74,73,71,69,71,73]);
 assert.equal(s.tileTranspose,-2);assert.equal(s.source[0].midi,78);
 const e=resolveExample('Für Elise'),opening=pianoSlice(e.pianoDocument,1,3);
 assert.ok(opening.unsupported>0);assert.deepEqual(opening.source.slice(0,2).map(n=>n.midi),[76,75]);
 const r=resolveExample('你的心河'),river=pianoSlice(r.pianoDocument,...r.window);
 assert.equal(river.source.find(n=>n.beat===3&&n.hand===1).length,4);
 const wedding=resolveExample('梦中的婚礼'),m=pianoSlice(wedding.pianoDocument,...wedding.window);
 assert.equal(m.source[0].length,.5);assert.ok(m.source.some(n=>!n.hand&&n.length===.25));assert.equal(m.measures[2].end-m.measures[2].beat,5);
});
test('aliases, case, spellings and old ids resolve to one card without erasing distinct exercises',()=>{
 assert.equal(resolveExample('雨的印记'),resolveExample('KISS THE RAIN'));assert.equal(resolveExample('風の住む街').name,'风居住的街道');
 assert.equal(resolveExample("Mariage d’Amour").name,'梦中的婚礼');
 assert.equal(resolveExample('鳥の詩').id,'tori-no-uta');assert.equal(resolveExample('Tori no Uta').name,'鸟之诗');
 assert.equal(resolveExample('飞向遥远的天空').id,'tooi-sora');assert.equal(resolveExample('Old Memory').id,'kioku');
 assert.notEqual(resolveExample('遠い空へ'),resolveExample('記憶'));
 assert.equal(resolveExample('Farewell Book').id,'juebieshu');assert.equal(resolveExample('lusic'),resolveExample('Luv(sic) Part 2'));
 const {list,ids}=uniqueWorks([{id:'minuet',workKey:'bwv114',name:'小步舞曲'},{id:'old-bach',workKey:'bwv114',name:'Minuet in G'}]);
 assert.equal(list.length,1);assert.equal(ids.get('old-bach'),ids.get('minuet'));
 assert.notEqual(resolveExample('return'),resolveExample('pressure-duet'));
});
test('featured additions include complete multi-section scores, preserve meter/shift and admit feasible route plans',()=>{
 assert.deepEqual(['tori-no-uta','tooi-sora','kioku','juebieshu','luvsic'].map(id=>resolveExample(id).pianoDocument.measures.length),[95,88,39,32,144]);
 const tori=resolveExample('鸟之诗'),ts=pianoSlice(tori.pianoDocument,...tori.practiceWindow);
 assert.equal(ts.tileTranspose,-2);assert.ok(tori.pianoDocument.notes.length>1900);
 const sora=resolveExample('遠い空へ'),ss=pianoSlice(sora.pianoDocument,...sora.practiceWindow);
 assert.equal(ss.measures[0].end-ss.measures[0].beat,3);assert.equal(sora.pianoDocument.measures.length,88);
 const jue=resolveExample('诀别书'),js=pianoSlice(jue.pianoDocument,...jue.practiceWindow);
 assert.equal(js.tileTranspose,-5);assert.deepEqual(js.source.filter(n=>n.hand===0).slice(0,4).map(n=>n.midi),[74,81,79,81]);
 for(const id of ['tori-no-uta','tooi-sora','kioku','juebieshu','luvsic']){
   const e=resolveExample(id),s=pianoSlice(e.pianoDocument,...e.practiceWindow),cfg={...defaults,bpm:e.practiceBpm};
   const r=autoPlanRoute(s,cfg,{strategy:'balanced'});
   assert.ok(r.feasible,id);assert.equal(r.plan.report.matched.size,r.plan.goal.length,id);
   assert.equal(r.plan.report.extra.length+r.plan.report.missing.length+r.plan.report.split.length,0,id);
 }
});
