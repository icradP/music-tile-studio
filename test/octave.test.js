import test from 'node:test';
import assert from 'node:assert/strict';
import {tileMidi} from '../src/model.js';
import {octaveSequence,sampleFor,scheduleTiles} from '../src/sound.js';
test('地砖音域只含 C4 至 C5 的八个白键',()=>{
 assert.deepEqual(tileMidi,[60,62,64,65,67,69,71,72]);
 assert.deepEqual(octaveSequence.map(n=>tileMidi[n.pitch]),tileMidi);
 for(const m of [48,59,61,66,68,73,79,84,undefined]) assert.throws(()=>sampleFor(m),RangeError);
 for(const midi of tileMidi){const {i,rate}=sampleFor(midi);assert.ok(Math.abs(tileMidi[i]+12*Math.log2(rate)-midi)<1e-9)}
});
test('播放以目标砖为准，源谱 MIDI 信息不能覆盖砖音',()=>{
 const calls=[],context={createBufferSource:()=>({playbackRate:{},connect(){},start(at){calls.push([this.buffer,this.playbackRate.value,at])}})};
 scheduleTiles(context,{},['C4','D4','E4','F4'],[{pitch:7,midi:84,time:0},{pitch:0,midi:48,time:1}],2);
 assert.deepEqual(calls,[['F4',2**(7/12),2],['C4',1,3]]);
 assert.throws(()=>scheduleTiles(context,{},[],[{midi:84,time:0}],0),RangeError);
});
