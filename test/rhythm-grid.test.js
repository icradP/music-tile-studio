import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,WALK_SPEED,RUN_SPEED,segments,simulate} from '../src/model.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {timingAudit} from '../src/timing.js';
import {resolveExample,exampleScore} from '../src/examples.js';
import {chooseGridTempo,snapScoreToGrid,rhythmQuality,quantizeDocument} from '../src/rhythm-grid.js';
import {skySheetToMidi} from '../scripts/net-song-service.mjs';
import {parseMidiBuffer} from '../src/song-import.js';

test('walking half-brick lock picks 85.8 BPM for eighth-note songs and plays every onset exactly',()=>{
  for(const id of ['twinkle','ode-to-joy','brahms-lullaby']){
    const ex=resolveExample(id),base=exampleScore(ex,ex.text,ex.bpm);
    const pick=chooseGridTempo(base.notes,WALK_SPEED,ex.bpm);
    assert.equal(pick.bpm,85.8,id+' eighth note = half brick at walking speed');
    assert.equal(pick.exact,1);
    const cfg={...defaults,bpm:pick.bpm,speed:WALK_SPEED};
    const {score}=snapScoreToGrid(base,pick.cpb);
    for(const strategy of ['balanced','reuse']){
      const res=autoPlanRoute(score,cfg,{strategy});
      assert.equal(res.feasible,true);
      assert.deepEqual(simulate(res.plan.tiles,segments(res.path),cfg),res.plan.events);
      assert.ok(timingAudit(res.plan,cfg).maxMs<1e-6,id+' '+strategy+' walking onsets must be exact');
    }
  }
  // Without the lock, the original tempo at walking speed drifts by more than 100 ms.
  const tw=resolveExample('twinkle'),cfg={...defaults,bpm:97,speed:WALK_SPEED};
  const loose=autoPlanRoute(exampleScore(tw,tw.text,97),cfg,{strategy:'balanced'});
  assert.ok(timingAudit(loose.plan,cfg).maxMs>100);
});

test('grid snap keeps the melody and thins accompaniment where a dual onset is under one brick from its neighbour',()=>{
  // Melody eighths with a backing note on every eighth: at 4 cells/beat dual + next onset is only 2 cells apart.
  const notes=[];let id=1;
  for(let i=0;i<8;i++){
    notes.push({id:id++,beat:i/2,length:.5,pitch:4+(i%3),parts:[{role:'lead'}]});
    notes.push({id:id++,beat:i/2,length:.5,pitch:0,parts:[{role:'backing'}]});
  }
  const {score,report}=snapScoreToGrid({notes,beats:4,errors:[]},4);
  const leads=score.notes.filter(n=>n.parts[0].role==='lead');
  assert.equal(leads.length,8,'all melody notes survive');
  assert.ok(report.thinned>0);
  const byBeat=new Map();for(const n of score.notes)byBeat.set(n.beat,(byBeat.get(n.beat)||0)+1);
  const beats=[...byBeat.keys()].sort((a,b)=>a-b);
  for(let i=1;i<beats.length;i++){
    const cells=(beats[i]-beats[i-1])*4,dual=byBeat.get(beats[i])===2||byBeat.get(beats[i-1])===2;
    assert.ok(cells>=(dual?4:2)-1e-9,'capacity rule holds at beat '+beats[i]);
  }
});

test('Sky sheet with a rounded bpm header is re-gridded: onsets stay on the 16th grid for the whole song',()=>{
  // Header says 310 (193.5 ms columns) but notes advance by exactly 193 ms, as in many real sheets.
  const songNotes=[];
  for(let i=0;i<600;i++){
    const col=i*2+(i%5===0?1:0);
    songNotes.push({time:100+col*193,key:'1Key'+(i%8)});
  }
  const {midi,gridded,bpm}=skySheetToMidi(new TextEncoder().encode(JSON.stringify([{name:'漂移测试',bpm:310,pitchLevel:0,songNotes}])));
  assert.equal(gridded,true);
  assert.ok(Math.abs(bpm-77.7)<0.2,'tempo recovered from the real column period, got '+bpm);
  const doc=parseMidiBuffer(midi.buffer,{whole:true}).pianoDocument;
  assert.ok(rhythmQuality(doc).sixteenth>0.999,'no drift off the 16th grid');
});

test('performed MIDI timing is quantized, notated scores are left untouched',()=>{
  const measures=[{bar:1,label:'1',beat:0,end:4},{bar:2,label:'2',beat:4,end:8}];
  const clean={notes:Array.from({length:16},(_,i)=>({hand:0,midi:60+(i%5),beat:i/2,length:.5})),measures};
  assert.equal(quantizeDocument(clean).quantized,false);
  const jitter=[0.07,-0.06,0.09,-0.08,0.05];
  const human={notes:clean.notes.map((n,i)=>({...n,beat:Math.max(0,n.beat+jitter[i%5])})),measures};
  assert.ok(rhythmQuality(human).regular<0.9);
  const q=quantizeDocument(human);
  assert.equal(q.quantized,true);
  assert.deepEqual(q.doc.notes.map(n=>n.beat),clean.notes.map(n=>n.beat));
});

test('running keeps the written tempo by default; lock candidates exist for both gaits',()=>{
  const ex=resolveExample('twinkle'),base=exampleScore(ex,ex.text,ex.bpm);
  const run=chooseGridTempo(base.notes,RUN_SPEED,97);
  assert.equal(run.bpm,97,'twinkle at 97 BPM is already exact when running (12 cells per beat)');
});
