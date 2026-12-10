import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults as cfg,parseScore,arrange,straightPath} from '../src/model.js';
import {buildDualTrack} from '../src/chord-track.js';
import {pianoSlice} from '../src/piano-score.js';
import {pianoRepertoire} from '../src/library-scores.js';
import {chooseTileKey} from '../src/score-fit.js';
import {
 clipFromScore,
 cutMiddleRange,
 silenceMiddleRange,
 cropClipRange,
 editPianoDocByTime,
 convertClipToJianpu
} from '../src/song-import.js';

test('双谱表钢琴曲时间轴波纹切除拼接、清空留白与仅留选区：两手同步重排且可直接铺砖',()=>{
 const doc=pianoRepertoire.find(r=>r.id==='summer').pianoDocument;
 const key=chooseTileKey(doc.notes,doc.tileTranspose??0);
 const bpm=120; // 0.5s per beat -> 2.0s per 4-beat bar

 // 1. Ripple-cut bar 2 ([2.0s .. 4.0s] = beats [4 .. 8]) out of bars 1..4 (16 beats -> 12 beats = 3 bars)
 const cutDoc=editPianoDocByTime(doc,1,4,bpm,'cut',2.0,4.0);
 assert.equal(cutDoc.beats,12);
 assert.equal(cutDoc.measures.length,3);
 assert.ok(cutDoc.notes.some(n=>n.hand===0)&&cutDoc.notes.some(n=>n.hand===1));
 const sliced=pianoSlice(cutDoc,1,cutDoc.measures.length,{key,mode:'playable'});
 assert.equal(sliced.errors.length,0);
 assert.ok(sliced.notes.length>0&&sliced.notes.length<pianoSlice(doc,1,4,{key,mode:'playable'}).notes.length);

 // 2. Silence bar 2 ([2.0s .. 4.0s]) -> total beats remain 16, no note onsets in [4 .. 8)
 const silenced=editPianoDocByTime(doc,1,4,bpm,'silence',2.0,4.0);
 assert.equal(silenced.beats,16);
 assert.equal(silenced.notes.filter(n=>n.beat>=4.01&&n.beat<7.99).length,0);

 // 3. Crop to bar 3 ([4.0s .. 6.0s] = 4 beats = 1 bar)
 const cropped=editPianoDocByTime(doc,1,4,bpm,'crop',4.0,6.0);
 assert.equal(cropped.beats,4);
 assert.equal(cropped.measures.length,1);
 assert.ok(cropped.notes.every(n=>n.beat>=0&&n.beat<4));
});

test('双轨和弦简谱时间轴切除拼接与清空留白：主旋律与伴奏轨同步缩减重排不脱节',()=>{
 const bpm=120; // 0.5s per beat, 2.0s per bar
 const lead=parseScore('1 2 3 4 | 5 6 5 4 | 3 2 1 -');
 const dual=buildDualTrack(lead,'C | G | C',{voicing:'arpeggio'});
 const clip=clipFromScore(dual,bpm);
 assert.equal(clip.duration,6);
 assert.ok(clip.notes.some(n=>n.hand===0)&&clip.notes.some(n=>n.hand===1));

 // Cut middle bar 2 ([2.0s .. 4.0s]) -> duration becomes 4.0s (2 bars = 8 beats)
 const cutClip=cutMiddleRange(clip,2.0,4.0);
 assert.equal(cutClip.duration,4);
 const res=convertClipToJianpu(cutClip,{bpm,grid:'source',transpose:'0',preservePolyphony:true});
 assert.equal(res.hasAccompaniment,true);
 const rebuilt=buildDualTrack(parseScore(res.text),res.accompanimentText,{voicing:'arpeggio'});
 assert.equal(rebuilt.errors.length,0);
 assert.equal(rebuilt.beats,8);
 const plan=arrange(rebuilt,straightPath(rebuilt,{...cfg,bpm}),{...cfg,bpm});
 assert.equal(plan.report.missing.length+plan.report.extra.length,0);

 // Silence bar 2 -> duration stays 6.0s (12 beats)
 const silClip=silenceMiddleRange(clip,2.0,4.0);
 assert.equal(silClip.duration,6);
 const croppedClip=cropClipRange(clip,2.0,4.0);
 assert.equal(croppedClip.duration,2);
});
