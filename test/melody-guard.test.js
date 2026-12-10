import test from 'node:test';
import assert from 'node:assert/strict';
import {pianoRepertoire} from '../src/library-scores.js';
import {pianoSlice} from '../src/piano-score.js';
import {chooseTileKey,fitTileTiming} from '../src/score-fit.js';
import {applyPianoTexture,applyJianpuTexture} from '../src/melody-guard.js';
import {parseScore,defaults,simulate,segments} from '../src/model.js';
import {buildDualTrack} from '../src/chord-track.js';
import {autoPlanRoute} from '../src/auto-route.js';

test('突出主旋律·轻伴奏在全部 15 首曲库曲目上彻底消除伴奏越顶且 100% 保留主旋律起音',()=>{
 for(const e of pianoRepertoire){
   const doc=e.pianoDocument;
   const key=chooseTileKey(doc.notes,doc.tileTranspose||0,null);
   const full=pianoSlice(doc,1,doc.measures.length,{key,mode:'playable'});
   const guarded=applyPianoTexture(full,'melody-first');
   const solo=applyPianoTexture(full,'solo');

   assert.equal(guarded.texture.voiceCrossings,0,e.id);
   assert.equal(guarded.texture.leadNotes,solo.notes.length,e.id);
   assert.ok(guarded.notes.length>=solo.notes.length&&guarded.notes.length<full.notes.length,e.id);

   const leadNotes=guarded.notes.filter(n=>n.parts?.some(p=>p.role==='lead'));
   for(const n of guarded.notes){
     const onlyBacking=n.parts?.every(p=>p.role==='backing');
     if(!onlyBacking)continue;
     const sameBeatLead=leadNotes.find(l=>Math.abs(l.beat-n.beat)<1e-6);
     const heldLead=leadNotes.find(l=>l.beat<n.beat-1e-6&&l.beat+l.length>n.beat+1e-6);
     if(sameBeatLead)assert.ok(n.pitch<=sameBeatLead.pitch-2,`${e.id} beat ${n.beat}: acc ${n.pitch} vs lead ${sameBeatLead.pitch}`);
     if(heldLead)assert.ok(n.pitch<=heldLead.pitch-2,`${e.id} held beat ${n.beat}: acc ${n.pitch} vs held ${heldLead.pitch}`);
   }

   const fitted=fitTileTiming(guarded,{...defaults,bpm:e.bpm});
   assert.equal(fitted.adaptation.splitChords,0,e.id);
 }
});

test('简谱配和弦在突出主旋律档位下严守低音边界，Do/Re 不被上方和弦音掩盖且物理回放零误差',()=>{
 const base=parseScore('1/2 2/2 3/2 5/2 | 6 - 3 2');
 const fullDual=buildDualTrack(base,'F | Am',{voicing:'half-arp'});
 const guarded=applyJianpuTexture(fullDual,base,'melody-first');
 const solo=applyJianpuTexture(fullDual,base,'solo');

 assert.equal(solo.notes.length,7);
 assert.ok(guarded.notes.length>solo.notes.length&&guarded.notes.length<fullDual.notes.length);
 // Beat 0 (Do=0) and Beat 0.5 (Re=1) must remain pure solo with zero higher chord notes
 assert.equal(guarded.notes.filter(n=>Math.abs(n.beat)<1e-6).length,1);
 assert.equal(guarded.notes.filter(n=>Math.abs(n.beat-0.5)<1e-6).length,1);
 // Bar 2 starts at beat 2.0 (4 half-beats = 2.0 beats): 6 (La, held 2 beats) admits low harmony strictly below pitch 5
 const bar2Down=guarded.notes.filter(n=>Math.abs(n.beat-2)<1e-6);
 assert.equal(bar2Down.length,2);
 assert.ok(Math.min(...bar2Down.map(n=>n.pitch))<=3);

 const r=autoPlanRoute(guarded,defaults,{strategy:'balanced'});
 assert.ok(r.feasible);
 assert.deepEqual(simulate(r.plan.tiles,segments(r.path),defaults),r.plan.events);
});
