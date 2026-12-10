import test from 'node:test';
import assert from 'node:assert/strict';
import {pianoSlice,describeAdaptedStaff} from '../src/piano-score.js';
import {chooseTileKey,fitTileTiming} from '../src/score-fit.js';
import {applyPianoTexture} from '../src/melody-guard.js';
import {parseMidiBuffer} from '../src/song-import.js';
import {pianoRepertoire} from '../src/library-scores.js';
import {defaults,groupOnsets,simulate,segments} from '../src/model.js';
import {autoPlanRoute} from '../src/auto-route.js';

function makeMidi(tracks,ppq=96){
 const varLen=v=>{const out=[v&0x7f];while((v>>=7)>0)out.unshift((v&0x7f)|0x80);return out};
 const buildTrack=events=>{
   const sorted=[];
   for(const [t0,t1,midi,ch=0] of events){
     sorted.push({t:t0,bytes:[0x90|(ch&0x0f),midi,84]});
     sorted.push({t:t1,bytes:[0x80|(ch&0x0f),midi,0]});
   }
   sorted.sort((a,b)=>a.t-b.t||(a.bytes[0]&0xf0)-(b.bytes[0]&0xf0));
   const data=[];let cur=0;
   for(const ev of sorted){data.push(...varLen(ev.t-cur),...ev.bytes);cur=ev.t}
   data.push(0x00,0xff,0x2f,0x00);
   const len=data.length;
   return [77,84,114,107,(len>>>24)&255,(len>>>16)&255,(len>>>8)&255,len&255,...data];
 };
 const n=tracks.length;
 const bytes=[77,84,104,100,0,0,0,6,0,1,(n>>>8)&255,n&255,(ppq>>>8)&255,ppq&255];
 for(const tr of tracks)bytes.push(...buildTrack(tr));
 return Uint8Array.from(bytes).buffer;
}

test('8×9 联合双声部和声动态规划：重配伴奏化解同音塌陷与越顶，生成平滑三六度对位并可物理回放',()=>{
 // Classic benchmark:
 // Beat 0: RH E5(76), LH C3(48) -> E4(2) + C4(0)
 // Beat 1: RH G5(79), LH C3(48) -> G4(4) + E4(2) (re-voiced from stagnant C4 to chord 3rd E4)
 // Beat 2: RH A5(81), LH F3(53) -> A4(5) + F4(3)
 // Beat 3: RH G5(79), LH G3(55) -> G4(4) + D4(1) (avoids G4+G4 unison collision & B4>G4 crossing)
 const doc={
   measures:[{bar:1,label:'1',beat:0,end:4}],
   notes:[
     {hand:0,voice:'1',midi:76,beat:0,length:1,bar:0,label:'1'},
     {hand:1,voice:'2',midi:48,beat:0,length:1,bar:0,label:'1'},
     {hand:0,voice:'1',midi:79,beat:1,length:1,bar:0,label:'1'},
     {hand:1,voice:'2',midi:48,beat:1,length:1,bar:0,label:'1'},
     {hand:0,voice:'1',midi:81,beat:2,length:1,bar:0,label:'1'},
     {hand:1,voice:'2',midi:53,beat:2,length:1,bar:0,label:'1'},
     {hand:0,voice:'1',midi:79,beat:3,length:1,bar:0,label:'1'},
     {hand:1,voice:'2',midi:55,beat:3,length:1,bar:0,label:'1'}
   ],
   beats:4
 };
 const key=chooseTileKey(doc.notes,0,0);
 const slice=pianoSlice(doc,1,1,{key,mode:'playable'});
 const dp=applyPianoTexture(slice,'harmony-dp',{cfg:defaults});

 const gs=groupOnsets(dp.notes);
 assert.equal(gs.length,4);
 const rh=gs.map(g=>g.find(n=>n.parts.some(p=>p.role==='lead')).pitch);
 const lh=gs.map(g=>g.find(n=>n.parts.some(p=>p.role==='backing')).pitch);
 assert.deepEqual(rh,[2,4,5,4]);
 assert.deepEqual(lh,[0,2,3,1]);
 assert.ok(dp.texture.dpAudit.revoicedNotes>=2);
 assert.equal(dp.texture.dpAudit.avoidedCollisions,1);

 const route=autoPlanRoute(dp,defaults,{strategy:'balanced'});
 assert.ok(route.feasible);
 assert.deepEqual(simulate(route.plan.tiles,segments(route.path),defaults),route.plan.events);
 assert.equal(route.plan.report.missing.length+route.plan.report.extra.length+route.plan.report.split.length,0);
});

test('全部 15 首钢琴曲在和声增强档位下零声部越顶、零三四音拆奏且完整保住主旋律线',()=>{
 for(const e of pianoRepertoire){
   const doc=e.pianoDocument,cfg={...defaults,bpm:e.bpm};
   const key=chooseTileKey(doc.notes,doc.tileTranspose||0,null,{measures:doc.measures,mode:'playable'});
   const full=pianoSlice(doc,1,doc.measures.length,{key,mode:'playable'});
   const dp=applyPianoTexture(full,'harmony-dp',{cfg});
   const solo=applyPianoTexture(full,'solo',{cfg});
   assert.equal(dp.texture.voiceCrossings,0,e.id);
   assert.equal(dp.texture.leadNotes,solo.notes.length,e.id);
   const fit=fitTileTiming(dp,cfg);
   assert.equal(fit.adaptation.splitChords,0,e.id);
 }
});

test('Oh Sheet 风格多轨 MIDI 与单轨复音 MIDI 自动双手分离：直接衔接联合和声 DP 铺砖',()=>{
 // 1. 4-track MIDI: Track 0 Lead Melody, Track 1 Block Chords, Track 2 Bass, Track 3 Duplicate Bass
 const multiBuf=makeMidi([
   [[0,96,76,0],[96,192,79,0],[192,288,81,0],[288,384,79,0]],
   [[0,192,60,1],[0,192,64,1],[0,192,67,1],[192,384,65,1],[192,384,69,1]],
   [[0,192,48,2],[192,288,41,2],[288,384,43,2]],
   [[0,192,48,3],[192,288,53,3],[288,384,55,3]]
 ]);
 const parsedMulti=parseMidiBuffer(multiBuf);
 assert.ok(parsedMulti.pianoDocument);
 const pDoc=parsedMulti.pianoDocument;
 assert.equal(pDoc.notes.filter(n=>n.hand===0).length,4);
 assert.ok(pDoc.notes.filter(n=>n.hand===1).length>=6);

 const key=chooseTileKey(pDoc.notes,0,0);
 const sliced=pianoSlice(pDoc,1,pDoc.measures.length,{key,mode:'playable'});
 const arranged=applyPianoTexture(sliced,'harmony-dp',{cfg:defaults});
 assert.equal(arranged.texture.voiceCrossings,0);
 const plan2d=autoPlanRoute(arranged,defaults,{strategy:'balanced'});
 assert.ok(plan2d.feasible);
 assert.deepEqual(simulate(plan2d.plan.tiles,segments(plan2d.path),defaults),plan2d.plan.events);

 // 2. 1-track polyphonic piano MIDI (RH melody + LH bass merged on single track/channel 0)
 const singlePolyBuf=makeMidi([
   [
     [0,96,72,0],[0,96,48,0],
     [96,192,74,0],[96,192,43,0],
     [192,288,76,0],[192,288,45,0],
     [288,384,79,0],[288,384,41,0]
   ]
 ]);
 const parsedSingle=parseMidiBuffer(singlePolyBuf);
 assert.ok(parsedSingle.pianoDocument);
 assert.equal(parsedSingle.pianoDocument.notes.filter(n=>n.hand===0).length,4);
 assert.equal(parsedSingle.pianoDocument.notes.filter(n=>n.hand===1).length,4);
});

test('全曲连续乐句二维折叠复用与第一页八音改编分轨文本实时渲染',()=>{
 for(const [id,minSaved] of [['tooi-sora',50],['juebieshu',25],['kioku',12],['luvsic',50]]){
   const item=pianoRepertoire.find(e=>e.id===id);
   assert.ok(item,id);
   const doc=item.pianoDocument;
   const cfg={...defaults,bpm:doc.bpm||96};
   const key=chooseTileKey(doc.notes,doc.tileTranspose||0,null,{measures:doc.measures,mode:'playable'});
   const slice=pianoSlice(doc,1,doc.measures.length,{key,mode:'playable'});
   const mf=applyPianoTexture(slice,'melody-first',{cfg});
   const dp=applyPianoTexture(slice,'harmony-dp',{cfg});
   const solo=applyPianoTexture(slice,'solo',{cfg});
   assert.notEqual(describeAdaptedStaff(mf,slice.measures,'backing'),describeAdaptedStaff(dp,slice.measures,'backing'),id+' backing track text reflects DP revoicing');
   assert.match(describeAdaptedStaff(solo,slice.measures,'backing'),/已静默/);

   const timed=fitTileTiming(mf,cfg);
   const planned=autoPlanRoute(timed,cfg,{strategy:'reuse'});
   assert.ok(planned.feasible,id+' 2D reuse feasible');
   assert.ok(planned.stats.turns>0,id+' folds into 2D circuit');
   assert.ok(timed.notes.length-planned.plan.tiles.length>=minSaved,id+' expected >='+minSaved+' saved bricks, got '+(timed.notes.length-planned.plan.tiles.length));
   assert.equal(planned.plan.report.missing.length+planned.plan.report.extra.length+planned.plan.report.split.length,0);
 }
});
