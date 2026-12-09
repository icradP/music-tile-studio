import test from 'node:test';
import assert from 'node:assert/strict';
import {arrangeDuet,DUET_MODES} from '../src/duet.js';
import {defaults,parseScore,segments,simulate,pressedAt,pressureSpans,targets,compare} from '../src/model.js';
import {resolveExample} from '../src/examples.js';
import {buildDualTrack} from '../src/chord-track.js';
import {constructionData} from '../src/plan-export.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {usage} from '../src/compact.js';

test('press each plate independently, hold through reversals, rearm only after leaving, retain a held endpoint',()=>{
 const e=resolveExample('pressure-duet'),score=buildDualTrack(parseScore(e.text),e.accompaniment),cfg={...defaults,bpm:97};
 const segs=segments(e.path),events=simulate(e.tiles,segs,cfg),goal=targets(score,cfg),report=compare(goal,events);
 assert.deepEqual(events,pressureSpans(e.tiles,segs,cfg));
 assert.deepEqual(events.map(x=>[x.d,x.exit,x.tile]),[[0,8,1],[0,8,2],[6,20,3],[18,26,1],[18,26,2],[24,38,3],[36,44,1],[36,44,2],[42,48,3]]);
 assert.deepEqual(pressedAt(events,6),[1,2]);assert.deepEqual(pressedAt(events,8),[3]);
 for(const d of [6.001,7.99])assert.deepEqual(pressedAt(events,d),[1,2,3]);
 for(const d of [8.001,13,13,17.999])assert.deepEqual(pressedAt(events,d),[3]);
 assert.deepEqual(pressedAt(events,21),[1,2]);assert.equal(report.matched.size,9);
 const plan={tiles:e.tiles,events,goal,segs,report};const out=constructionData('压力板',score,cfg,{plan,path:e.path,baseline:usage(plan)});
 assert.equal(out.check.controlsReplayed,true);assert.equal(out.plateContacts.at(-1).heldAtEnd,true);assert.equal(out.plateContacts.at(-1).releaseAfterSeconds,null);
});
test('edge touch then reverse on the boundary does not rearm; leave a fraction and re-enter immediately',()=>{
 const tile={id:1,x:2,y:0,pitch:0},cfg=defaults;
 for(const [turn,count] of [[8,1],[8.001,2]]){const segs=segments([{x:0,y:2},{x:turn,y:2},{x:0,y:2}]);assert.equal(simulate([tile],segs,cfg).length,count)}
});
test('each duet mode is non-destructive; echo carries its tail and preserves polyphonic onsets; octave uses only suitable Do',()=>{
 const melody=parseScore("0/4 1/4 2+4/2 1' | 3 7"),original=buildDualTrack(melody,'5 - - -'),snapshot=structuredClone(original);
 for(const mode of Object.keys(DUET_MODES)){
   const r=arrangeDuet(original,melody,mode,{delay:1});assert.deepEqual(original,snapshot);
   if(mode==='source'){assert.equal(r.score,original);continue}
   assert.deepEqual(r.score.notes.flatMap(n=>n.parts.filter(p=>p.role==='lead')).map(p=>[p.beat,p.pitch,p.length]),melody.notes.map(n=>[n.beat,n.pitch,n.length]));
   assert.ok(r.backing.every(n=>Number.isInteger(n.pitch)&&n.pitch>=0&&n.pitch<=7));
   if(mode==='echo'){assert.deepEqual(r.backing.map(n=>[n.beat,n.pitch]),melody.notes.map(n=>[n.beat+1,n.pitch]));assert.equal(r.score.beats,melody.beats+1)}
   if(mode==='octave')assert.deepEqual(r.backing.map(n=>[n.beat,n.pitch]),[[1,0]]);
 }
 const e=arrangeDuet(parseScore('1 1'),parseScore('1 1'),'echo',{delay:1});assert.equal(e.score.notes.length,3);assert.equal(e.score.notes[1].parts.length,2);
});
test('thirds are diatonic; arpeggio has a separate beat grid; alternate fits between lead attacks',()=>{
 const m=parseScore('1 2 3 1 | 0 0 0 0');
 const t=arrangeDuet(m,m,'thirds');assert.ok(t.backing.every((n,i)=>Math.abs(n.pitch-m.notes[i].pitch)===2));
 const a=arrangeDuet(m,m,'arpeggio',{step:.5});assert.deepEqual(a.backing.map(n=>n.beat),[0,.5,1,1.5,2,2.5,3,3.5]);assert.equal(new Set(a.backing.map(n=>n.pitch)).size,3);
 const b=arrangeDuet(m,m,'alternate');assert.deepEqual(b.backing.map(n=>n.beat),[.5,1.5,2.5,3.5]);
});
test('all seven Twinkle variants admit a complete physical replay and preserve written melody',()=>{
 const e=resolveExample('twinkle'),s=parseScore(e.text),cfg={...defaults,bpm:e.bpm};
 for(const mode of Object.keys(DUET_MODES)){
   const r=arrangeDuet(s,s,mode),p=autoPlanRoute(r.score,cfg,{strategy:'balanced'});
   assert.equal(p.feasible,true,mode);assert.equal(p.plan.report.matched.size,r.score.notes.length,mode);
   assert.equal(p.plan.report.extra.length+p.plan.report.split.length,0,mode);
   assert.deepEqual(p.plan.events,simulate(p.plan.tiles,segments(p.path),cfg),mode);
   if(mode==='mixed'){assert.ok(new Set(r.sections.map(s=>s.kind)).size>=2);assert.ok(r.sections.some(s=>s.kind==='echo'&&s.why));assert.equal(r.sections.at(-1).end,s.beats)}
 }
});
