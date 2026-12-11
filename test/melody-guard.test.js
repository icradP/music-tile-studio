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

test('纸带八音盒编曲模式：1～2 小格错位拨音、同齿防卡顿冷却、分解和弦生成及一维纸带转二维复用路线',async()=>{
 const {resolveExample,exampleScore}=await import('../src/examples.js');
 const {straightPath,targets}=await import('../src/model.js');
 const {freeStraight}=await import('../src/free-straight.js');

 // 1. Piano work -> Paper-Strip Music Box 1D strip -> verified straight & 2D runs
 for(const id of ['summer','juebieshu','tooi-sora','kioku']){
   const ex=resolveExample(id),doc=ex.pianoDocument;
   const cfg={...defaults,bpm:doc.bpm||ex.bpm||96};
   const key=chooseTileKey(doc.notes,doc.tileTranspose||0,null,{measures:doc.measures,mode:'playable'});
   const raw=pianoSlice(doc,1,doc.measures.length,{key,mode:'playable'});
   const box=applyPianoTexture(raw,'music-box',{cfg});
   assert.equal(box.texture.voiceCrossings,0,id);
   assert.ok(box.texture.stripAudit.staggeredPlucks>0,`${id} should generate staggered plucks`);
   assert.ok(box.texture.stripAudit.arpeggioNotes>0,`${id} should weave arpeggio fills`);
   const fitted=fitTileTiming(box,cfg);
   assert.equal(fitted.adaptation.splitChords,0,id);
   const st=freeStraight(targets(fitted,cfg),segments(straightPath(fitted,cfg)),cfg);
   assert.ok(st&&st.events.length===st.goal.length,`${id} music-box straight run must replay cleanly`);
 }

 // 2. Pure single-track melody (no chords provided) automatically infers diatonic harmony,
 //    staggers plucks, obeys >=4-cell same-tooth reset spacing, and folds into a 2D reusable route!
 const tw=resolveExample('twinkle'),twCfg={...defaults,bpm:tw.bpm};
 const twBase=exampleScore(tw,tw.text,twCfg.bpm);
 const twBox=applyJianpuTexture(twBase,twBase,'music-box',{cfg:twCfg});
 assert.equal(twBox.texture.leadNotes,42);
 assert.ok(twBox.texture.stripAudit.staggeredPlucks>=10);
 assert.ok(twBox.texture.stripAudit.arpeggioNotes>=4);
 assert.ok(twBox.texture.stripAudit.minSameToothCells>=4);
 const tw2d=autoPlanRoute(twBox,twCfg,{strategy:'reuse'});
 // 省砖复用 uses closed loops (not the cramped matrix): real savings with few, long straights.
 assert.ok(tw2d.feasible&&tw2d.stats.tiles<=tw2d.baseline.tiles*0.75,'reuse tiles '+tw2d.stats.tiles+'/'+tw2d.baseline.tiles);
 assert.ok(tw2d.stats.turns<=16&&tw2d.handStats.minRun>=6,'reuse route stays easy to run');
 assert.deepEqual(simulate(tw2d.plan.tiles,segments(tw2d.path),twCfg),tw2d.plan.events);
 assert.equal(tw2d.plan.report.missing.length+tw2d.plan.report.extra.length+tw2d.plan.report.split.length,0);

 // 3. Native C4-C5 zero-fold 8-note music-box & handbell classics replay 100% on 2D routes
 for(const id of ['brahms-lullaby','ode-to-joy']){
   const ex=resolveExample(id),cfg={...defaults,bpm:ex.bpm};
   const base=exampleScore(ex,ex.text,cfg.bpm);
   assert.equal(base.errors.length,0,id);
   const dual=buildDualTrack(base,ex.accompaniment,{voicing:'arpeggio'});
   const box=applyJianpuTexture(dual,base,'music-box',{cfg});
   assert.ok(box.texture.stripAudit.staggeredPlucks>0,id);
   assert.ok(box.texture.stripAudit.minSameToothCells>=4,id);
   const plan2d=autoPlanRoute(box,cfg,{strategy:'balanced'});
   assert.ok(plan2d.feasible,id);
   assert.deepEqual(simulate(plan2d.plan.tiles,segments(plan2d.path),cfg),plan2d.plan.events);
   assert.equal(plan2d.plan.report.missing.length+plan2d.plan.report.extra.length+plan2d.plan.report.split.length,0,id);
 }

 // 4. Comb same-tooth rapid machine-gun guard absorbs <4-cell ornamental double-tap
 const trill=parseScore('5/8 5/8 5/2 3 | 2 - - -');
 const trillBox=applyJianpuTexture(trill,trill,'music-box',{cfg:defaults});
 assert.ok(trillBox.texture.stripAudit.toothFiltered>=1);
 assert.ok(trillBox.texture.stripAudit.minSameToothCells>=4);
});
