import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readTilePackage,fetchSheet,tileSelection} from '../src/sheetsage.js';
import {pianoSlice} from '../src/piano-score.js';
import {tileMidi,defaults,straightPath,arrange,simulate,compare,targets} from '../src/model.js';
import {fitTileTiming} from '../src/score-fit.js';

const bridge = {
  schema:'star-tile-bridge/v1', title:'Sample', bpm:93, start_bar:26,end_bar:27,
  bars:[{start_beat:0,end_beat:4},{start_beat:4,end_beat:8}],
  notes:tileMidi.map((midi,i)=>({midi,beat:i,length:.75,hand:i%2}))
};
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
test('星砖直通传递步态，两种速度下重放全部八音且无二次移调',async t=>{
  assert.equal(readTilePackage(bridge).tileSpeed,null);
  t.mock.method(globalThis,'fetch',async url=>({
    ok:true,json:async()=>({...bridge,tile_info:{gait:url.searchParams.get('gait')}})
  }));
  for(const [gait,speed] of [['run',19.4],['walk',5.72]]){
    const {doc}=await fetchSheet(new URLSearchParams({sheet:'abcdef123456',gait}));
    assert.equal(doc.tileSpeed,speed);
    const cfg={...defaults,speed:doc.tileSpeed,bpm:doc.bpm};
    const score=fitTileTiming(pianoSlice(doc,1,2,{mode:'playable',key:{shift:0}}),cfg);
    const plan=arrange(score,straightPath(score,cfg),cfg);
    const events=simulate(plan.tiles,plan.segs,cfg);
    assert.deepEqual(events.map(e=>tileMidi[e.pitch]),tileMidi);
    const report=compare(targets(score,cfg),events);
    assert.equal(report.extra.length+report.missing.length+report.split.length,0);
  }
});
test('旧版四小节换行，检测被截断的长曲',()=>{
  const old={...bridge,notes:undefined,bars:undefined,end_bar:30,jianpu_melody:"1 - - - | 2 - - - | 3 - - - | 4 - - -\n1' - - -"};
  const doc=readTilePackage(old);
  assert.equal(doc.measures.length,5);
  assert.equal(doc.notes.at(-1).midi,72);
  assert.throws(()=>readTilePackage({...old,end_bar:50}),/截断/);
});
