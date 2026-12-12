import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readStudioScore,writeStudioScore,readTilePackage,fetchSheet,tileSelection,transposeSelection} from '../src/sheetsage.js';
import {browserMelody} from '../src/audio-pitch-worker.js';
import {pianoSlice,referenceEvents,describeStaff} from '../src/piano-score.js';
import {editPianoDocByTime} from '../src/song-import.js';
import {saveProject,getProject} from '../src/project-store.js';
import {tileMidi,defaults,straightPath,arrange,simulate,compare,targets} from '../src/model.js';
import {fitTileTiming} from '../src/score-fit.js';

const bridge = {
  schema:'star-tile-bridge/v1', title:'Sample', bpm:93, start_bar:26,end_bar:27,
  bars:[{start_beat:0,end_beat:4},{start_beat:4,end_beat:8}],
  notes:tileMidi.map((midi,i)=>({midi,beat:i,length:.75,hand:i%2}))
};
const original={
  schema:'studio-score/v1',title:'原调合奏',bpm:103.125,labels:['主旋律','器乐'],
  measures:[0,1.125,4.125,8.125].map((beat,i)=>({bar:i+1,label:String(i+1),beat,end:[1.125,4.125,8.125,12.125][i]})),
  notes:[
    {midi:80,beat:1.125+1/3,length:1/7,hand:0},
    {midi:87,beat:1.125+1/3,length:2/3,hand:0},
    {midi:0,beat:1.125+1/3,length:3,hand:1},
    {midi:127,beat:7.5,length:.125,hand:0}
  ]
};

test('原谱试听保留小数速度、首尾空小节、跨小节延音、和弦及 MIDI 全音域，不产生砖音',()=>{
  const data=structuredClone(original);
  const doc=readStudioScore(data);
  assert.equal(doc.format,'studio-score');
  assert.deepEqual(writeStudioScore(doc),original);
  assert.deepEqual(data,original);
  const part=pianoSlice(doc,1,4,{mode:'playable',key:{shift:-12}});
  assert.deepEqual(part.notes,[]);
  assert.equal(part.beats,12.125);
  assert.equal(part.folded,0);
  assert.deepEqual(referenceEvents(part,doc.bpm),original.notes.map(({midi,beat,length,hand})=>({
    midi,time:beat*60/doc.bpm,duration:length*60/doc.bpm,hand
  })));
  assert.deepEqual(referenceEvents(part,doc.bpm,0).map(n=>n.midi),[80,87,127]);
  assert.match(describeStaff(part,1),/C-1/);
  assert.match(describeStaff(part,0),/G9/);
  assert.equal(pianoSlice(doc,1,1).source.length,0);
  assert.equal(pianoSlice(doc,4,4).source.length,0);
  const held=pianoSlice(doc,3,3).source[0];
  assert.equal(held.beat,0);
  assert.ok(Math.abs(held.length-1/3)<1e-9);
});

test('原谱修音仍保留高低音和不等长的小节，工程恢复后另存八音不改写原谱',async t=>{
  const spy=t.mock.method(globalThis,'fetch',()=>{throw Error('不应联网')});
  const doc=readStudioScore(original);
  const copy=editPianoDocByTime(doc,1,4,doc.bpm,'shiftPitch',4,4.55,-12);
  assert.deepEqual(copy.measures,doc.measures);
  assert.deepEqual(copy.notes.map(n=>n.midi),[80,87,0,115]);
  const project=await saveProject({name:doc.title,payload:{kind:'piano',pianoDocument:doc}});
  const restored=(await getProject(project.id)).payload.pianoDocument;
  const part=pianoSlice(restored);
  const selection=tileSelection({part,bpm:restored.bpm,trimStart:0,trimEnd:part.beats*60/restored.bpm});
  const {doc:tiles}=await transposeSelection({...selection,tile_mode:'browser',title:restored.title});
  assert.equal(tiles.format,'star-tile');
  assert.ok(tiles.notes.every(n=>tileMidi.includes(n.midi)));
  assert.deepEqual(tiles.notes.map(n=>n.beat),original.notes.map(n=>n.beat));
  assert.deepEqual(writeStudioScore(restored),original);
  assert.deepEqual(writeStudioScore(doc),original);
  assert.equal(spy.mock.callCount(),0);
});

test('原谱与八音包分开校验，拒绝越界音高、无效声部、不连续的小节与错误时值',()=>{
  assert.throws(()=>readStudioScore(bridge),/原谱/);
  assert.throws(()=>readTilePackage(original),/星砖包/);
  for(const field of [{midi:-1},{midi:128},{midi:65.2},{hand:2},{beat:NaN},{beat:-1},{length:0},{length:12}]){
    assert.throws(()=>readStudioScore({...original,notes:[{...original.notes[0],...field}]}),/原谱/);
  }
  for(const invalid of [{notes:[]},{measures:[]},{bpm:0},{measures:[{bar:1,label:'1',beat:1,end:4}]},{measures:[null]}]){
    assert.throws(()=>readStudioScore({...original,...invalid}),/原谱/);
  }
});
test('音程优先报告实际改动和重复乐句，并把停步交给路线规划',()=>{
  const info={shift:-12,auto_stops:true,motifs:2,consistent:1,after:{reversed:0,flattened:1},
    protection:{status:'interval',reviewed:2,changes:[{index:5}],intervals:5,edges:7,literal:1,moved:1}};
  const doc=readTilePackage({...bridge,tile_info:info});
  assert.equal(doc.autoStops,true);
  assert.equal(doc.provenance.transposeMode,'interval');
  assert.match(doc.provenance.transposeSummary,/原音程 5\/7.*重复动机一致 1\/2.*整句移八度 1 句.*2 个候选音，实际调整 1 音/);
  info.protection.reviewed=0;
  info.protection.changes=[];
  assert.match(readTilePackage({...bridge,tile_info:info}).provenance.transposeSummary,/无需调用 YuE2/);
});
test('YuE2 降调标明八音与保轮廓版差异和小节位置',()=>{
  const info={shift:-14,after:{reversed:0},protection:{status:'down',alternatives:[{},{}],
    reviewed:8,strict_outside:1,flattened:[{bar:2}]}};
  const doc=readTilePackage({...bridge,tile_info:info});
  assert.match(doc.provenance.transposeSummary,/降 14 半音.*7\/8.*0 处反向.*第 27 小节/);
});
test('通用移调传递裁剪前的真实音高，保留弱起、三连音与小节线',()=>{
  const part={source:[{beat:0,length:1,hand:1,midi:43},{beat:1,length:1/3,midi:85,hand:0}],
    measures:[{beat:0,end:1},{beat:1,end:4}]};
  const data=tileSelection({part,trimStart:.25,trimEnd:1.5,bpm:120});
  assert.deepEqual(data.measures,[{beat:0,end:.5},{beat:.5,end:2.5}]);
  assert.deepEqual(data.notes.map(n=>[n.beat,n.midi,n.hand]),[[0,43,1],[.5,85,0]]);
  assert.ok(Math.abs(data.notes[1].length-1/3)<1e-6);
  const swapped=tileSelection({part,trimStart:.25,trimEnd:1.5,bpm:120,leadHand:'1'});
  assert.deepEqual(swapped.notes.map(n=>n.hand),[0,1]);
  assert.equal(part.source[0].hand,1);
});
test('扒谱片段按速度转换为拍，超出选段的音被切齐',()=>{
  const clip={notes:[{midi:58,startSec:1.5,durSec:1},{midi:90,startSec:4,durSec:1}]};
  const data=tileSelection({clip,trimStart:1,trimEnd:2,bpm:120});
  assert.deepEqual(data.notes,[{midi:58,beat:1,length:1,hand:0}]);
  assert.deepEqual(data.measures,[{beat:0,end:2}]);
});
test('完整双轨八音，保留原谱小节、C4 与 C5',()=>{
  const doc=readTilePackage(bridge);
  assert.deepEqual(doc.measures.map(m=>m.label),['26','27']);
  const parts=pianoSlice(doc,1,2,{mode:'playable',key:{shift:0}});
  assert.deepEqual(parts.notes.map(n=>tileMidi[n.pitch]),tileMidi);
  assert.equal(parts.source.filter(n=>n.hand===1).length,4);
  assert.equal(parts.beats,8);
});
test('拒绝半音、超出音域和错误的时值',()=>{
  for(const field of [{midi:61},{midi:59},{midi:74},{hand:2},{length:0},{beat:8}]){
    assert.throws(()=>readTilePackage({...bridge,notes:[{...bridge.notes[0],...field}]}));
  }
});
test('网页不会向访客本机请求外部任务或发送选段',async t=>{
  const spy=t.mock.method(globalThis,'fetch',()=>{throw Error('不应联网')});
  await assert.rejects(fetchSheet(new URLSearchParams({sheet:'abcdef123456'})),/本地/);
  await assert.rejects(transposeSelection({tile_mode:'interval'}),/浏览器/);
  assert.equal(spy.mock.callCount(),0);
});
test('浏览器星砖包传递步态，两种速度下重放全部八音且无二次移调',async t=>{
  assert.equal(readTilePackage(bridge).tileSpeed,null);
  const spy=t.mock.method(globalThis,'fetch',()=>{throw Error('不应联网')});
  for(const [gait,speed] of [['run',19.4],['walk',5.72]]){
    const {doc,file}=await transposeSelection({...readTilePackage(bridge),tile_mode:'browser',gait});
    assert.deepEqual(readTilePackage(JSON.parse(await file.text())),doc);
    assert.equal(doc.tileSpeed,speed);
    const cfg={...defaults,speed:doc.tileSpeed,bpm:doc.bpm};
    const score=fitTileTiming(pianoSlice(doc,1,2,{mode:'playable',key:{shift:0}}),cfg);
    const plan=arrange(score,straightPath(score,cfg),cfg);
    const events=simulate(plan.tiles,plan.segs,cfg);
    assert.deepEqual(events.map(e=>tileMidi[e.pitch]),tileMidi);
    const report=compare(targets(score,cfg),events);
    assert.equal(report.extra.length+report.missing.length+report.split.length,0);
  }
  assert.equal(spy.mock.callCount(),0);
});
test('浏览器选调保存长曲的两轨原始节奏和休止，不经过短简谱截断',async()=>{
  const notes=Array.from({length:760},(_,i)=>({
    beat:i*.5+.125,length:.33,hand:i%2,midi:[46,55,61,68,74,83,88,92][i%8]
  }));
  const measures=Array.from({length:95},(_,i)=>({beat:i*4,end:i*4+4}));
  const original=structuredClone(notes);
  const {doc}=await transposeSelection({notes,measures,bpm:108,title:'选段',tile_mode:'browser',gait:'run'});
  assert.equal(doc.notes.length,notes.length);
  assert.equal(doc.measures.length,measures.length);
  assert.equal(doc.provenance.transposeMode,'browser');
  assert.ok(doc.notes.every(n=>tileMidi.includes(n.midi)));
  const timing=({beat,length,hand})=>[beat,length,hand];
  assert.deepEqual(doc.notes.map(timing),notes.map(timing));
  assert.deepEqual(notes,original);
});
test('本地立体声音频可直接离线识别、适配并存谱，静音不会覆盖工程',async t=>{
  const spy=t.mock.method(globalThis,'fetch',()=>{throw Error('不应联网')});
  const sampleRate=22050,length=sampleRate*2,channels=[new Float32Array(length),new Float32Array(length)];
  const audio={sampleRate,length,numberOfChannels:2,getChannelData:c=>channels[c]};
  await assert.rejects(browserMelody(audio),/未识别/);
  for(const [index,midi] of [55,57,59,60].entries()){
    const freq=440*2**((midi-69)/12);
    for(let i=0;i<sampleRate*.425;i++)channels[1][i+index*sampleRate/2]=Math.sin(2*Math.PI*freq*i/sampleRate)*.7;
  }
  const clip=await browserMelody(audio);
  assert.deepEqual(clip.notes.map(n=>n.midi),[55,57,59,60]);
  const picked=tileSelection({clip,trimStart:0,trimEnd:2,bpm:120});
  const {doc}=await transposeSelection({...picked,title:'试听',tile_mode:'browser',gait:'walk'});
  assert.deepEqual(doc.notes.map(n=>n.beat),picked.notes.map(n=>n.beat));
  assert.deepEqual(doc.notes.map(n=>n.length),picked.notes.map(n=>n.length));
  assert.ok(doc.notes.every(n=>tileMidi.includes(n.midi)));
  assert.equal(spy.mock.callCount(),0);
});
test('旧版四小节换行，检测被截断的长曲',()=>{
  const old={...bridge,notes:undefined,bars:undefined,end_bar:30,jianpu_melody:"1 - - - | 2 - - - | 3 - - - | 4 - - -\n1' - - -"};
  const doc=readTilePackage(old);
  assert.equal(doc.measures.length,5);
  assert.equal(doc.notes.at(-1).midi,72);
  assert.throws(()=>readTilePackage({...old,end_bar:50}),/截断/);
});
