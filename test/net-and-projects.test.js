import test from 'node:test';
import assert from 'node:assert/strict';
import {examples,resolveExample} from '../src/examples.js';
import {saveProject,listProjects,getProject,deleteProject,formatProjectTime} from '../src/project-store.js';
import {skySheetToMidi,searchNetSongs,fetchNetSong} from '../scripts/net-song-service.mjs';
import {parseMidiBuffer} from '../src/song-import.js';
import {defaults,segments,simulate} from '../src/model.js';
import {applyPianoTexture} from '../src/melody-guard.js';
import {chooseTileKey,fitTileTiming} from '../src/score-fit.js';
import {pianoSlice} from '../src/piano-score.js';
import {autoPlanRoute} from '../src/auto-route.js';

test('user-facing examples contain only complete musical works and exclude non-music calibration demos',()=>{
  const bannedIds=new Set(['valley','offset-t','pressure-duet','harmony-reuse','loop-reuse','two-laps-exit','straight','rest','return','seam']);
  assert.ok(examples.length>=20,'expected complete musical repertoire');
  for(const item of examples){
    assert.equal(bannedIds.has(item.id),false,`non-music demo ${item.id} must not appear in UI examples`);
    assert.equal(item.completeExample,true,`example ${item.id} must be marked as a complete musical example`);
  }
  // Hidden calibration fixtures remain resolvable by explicit ID for physics unit tests
  assert.equal(resolveExample('straight').id,'straight');
  assert.equal(resolveExample('offset-t').id,'offset-t');
});

test('project-store saves, lists, restores, and deletes recent engineering projects',async()=>{
  const p1=await saveProject({
    name:'测试工程 A · 团子走路版',
    payload:{kind:'jianpu',scoreText:'5 5 6 6 | 7 5 2 -',bpm:85.8,speed:5.72,mode:'compact',strategy:'balanced'},
    summary:{measures:2,noteCount:7,tileCount:7,gait:'走路',sizeBricks:'8×6 砖'}
  });
  assert.ok(p1.id.startsWith('proj-'));
  const p2=await saveProject({
    name:'测试工程 B · 跑步双轨',
    payload:{kind:'jianpu',scoreText:'1 2 3 5 | 6 5 3 2',bpm:108,speed:19.4,mode:'compact',strategy:'wide'},
    summary:{measures:2,noteCount:8,tileCount:8,gait:'跑步',sizeBricks:'18×8 砖'}
  });
  const all=await listProjects();
  assert.ok(all.length>=2);
  assert.equal(all[0].id,p2.id,'most recently updated project comes first');
  const loaded=await getProject(p1.id);
  assert.equal(loaded.name,'测试工程 A · 团子走路版');
  assert.equal(loaded.payload.speed,5.72);
  assert.equal(formatProjectTime(Date.now()),'刚刚');

  await deleteProject(p1.id);
  await deleteProject(p2.id);
  assert.equal(await getProject(p1.id),null);
});

test('SkyStudio sheet converter produces dual-staff Type-1 MIDI that plans into a verified 2D star-tile circuit',async()=>{
  const skySheet=[{
    name:'星轨测试曲',
    bpm:384, // 96 quarter-note BPM
    pitchLevel:2, // D major -> auto-transposes -2 semitones cleanly to C4-C5
    songNotes:[
      {time:0,key:'1Key7'},{time:0,key:'2Key0'},
      {time:625,key:'1Key8'},{time:625,key:'2Key4'},
      {time:1250,key:'1Key9'},{time:1250,key:'2Key7'},
      {time:1875,key:'1Key11'},{time:1875,key:'2Key4'},
      {time:2500,key:'1Key9'},{time:2500,key:'2Key2'},
      {time:3125,key:'1Key8'},{time:3125,key:'2Key5'},
      {time:3750,key:'1Key7'},{time:3750,key:'2Key0'},
      {time:5000,key:'1Key7'},{time:5000,key:'2Key0'},
      {time:5625,key:'1Key8'},{time:5625,key:'2Key4'},
      {time:6250,key:'1Key9'},{time:6250,key:'2Key7'},
      {time:6875,key:'1Key11'},{time:6875,key:'2Key4'},
      {time:7500,key:'1Key12'},{time:7500,key:'2Key5'},
      {time:8125,key:'1Key11'},{time:8125,key:'2Key4'},
      {time:8750,key:'1Key9'},{time:8750,key:'2Key0'}
    ]
  }];
  const rawBytes=new TextEncoder().encode(JSON.stringify(skySheet));
  const {midi,title,bpm,noteCount}=skySheetToMidi(rawBytes);
  assert.equal(title,'星轨测试曲');
  assert.equal(bpm,96);
  assert.equal(noteCount,28);

  const parsed=parseMidiBuffer(midi.buffer,{whole:true});
  assert.ok(parsed.pianoDocument);
  const doc=parsed.pianoDocument;
  assert.equal(doc.notes.length,28);
  assert.ok(doc.notes.some(n=>n.hand===0)&&doc.notes.some(n=>n.hand===1),'preserves both melody and backing hands');

  const cfg={...defaults,bpm};
  const key=chooseTileKey(doc.notes,0,null,{measures:doc.measures,mode:'playable'});
  const sliced=pianoSlice(doc,1,doc.measures.length,{key,mode:'playable'});
  const adapted=fitTileTiming(applyPianoTexture(sliced,'melody-first',{cfg}),cfg);
  const res=autoPlanRoute(adapted,cfg,{strategy:'balanced'});
  assert.equal(res.feasible,true);
  assert.equal(res.plan.report.missing.length+res.plan.report.extra.length+res.plan.report.split.length,0);
  assert.deepEqual(simulate(res.plan.tiles,segments(res.path),cfg),res.plan.events);

  // Curated empty-query search returns instant hot songs without network dependency
  const curated=await searchNetSongs('','all');
  assert.equal(curated.curated,true);
  assert.ok(curated.results.length>=10);

  // SSRF guard rejects private, loopback, and non-HTTPS URLs
  for(const badUrl of ['http://example.com/a.mid','https://localhost/a.mid','https://127.0.0.1/a.mid','https://192.168.1.5/a.mid','https://169.254.169.254/latest']){
    await assert.rejects(()=>fetchNetSong('url',badUrl),/仅支持公开 HTTPS/);
  }
});
