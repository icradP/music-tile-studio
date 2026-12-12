import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tileMidi,defaults,parseScore,straightPath,arrange,SIZE,targets,simulate,segments} from '../src/model.js';
import {resolveExample} from '../src/examples.js';
import {tileFaces} from '../src/tile-face.js';
import {octaveSequence,sampleFor,scheduleTiles,sustainLoop,tileWindow} from '../src/sound.js';
function mockNodes(){
 const calls=[];
 const context={
  createGain:()=>({connect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){}}}),
  createBufferSource:()=>({playbackRate:{},connect(){},start(at,offset){calls.push([this.buffer.name,this.playbackRate.value,at,offset])},stop(at){this.end=at}})
 };
 const samples='C4 D4 E4 F4 G4 A4 B4 C5'.split(' ').map(name=>({name,sampleRate:48000,numberOfChannels:0}));
 return {context,calls,samples};
}
test('地砖音域只含 C4 至 C5 的八个白键',()=>{
 assert.deepEqual(tileMidi,[60,62,64,65,67,69,71,72]);
 assert.deepEqual(octaveSequence.map(n=>tileMidi[n.pitch]),tileMidi);
 for(const m of [48,59,61,66,68,73,79,84,undefined]) assert.throws(()=>sampleFor(m),RangeError);
 for(const midi of tileMidi){const {i,rate}=sampleFor(midi);assert.ok(Math.abs(tileMidi[i]+12*Math.log2(rate)-midi)<1e-9)}
});
test('播放以目标砖为准，源谱 MIDI 信息不能覆盖砖音',()=>{
 const {context,samples,calls}=mockNodes();
 scheduleTiles(context,{},samples,[{pitch:7,midi:84,time:0},{pitch:0,midi:48,time:1}],2);
 assert.deepEqual(calls,[['C5',1,2,0],['C4',1,3,0]]);
 assert.throws(()=>scheduleTiles(context,{},[],[{midi:84,time:0}],0),RangeError);
});
test('八音试砖的跑步和走路示例均为一行连续八砖，音色顺序一致',()=>{
 assert.deepEqual(tileFaces.map(([label])=>label),['do','re','mi','fa','so','la','ti','do']);
 for(const id of ['octave-run','octave-walk']){
  const ex=resolveExample(id),score=parseScore(ex.text),cfg={...defaults,speed:ex.speed,bpm:ex.bpm};
  const plan=arrange(score,straightPath(score,cfg),cfg);
  assert.deepEqual(plan.tiles.map(t=>t.x),tileMidi.map((_,i)=>SIZE*(i+.5)));
  assert.ok(plan.tiles.every(t=>t.y===0));
  assert.deepEqual(plan.events.map(e=>tileMidi[e.pitch]),tileMidi);
  assert.ok(plan.events.every(e=>Math.abs(e.duration-6/cfg.speed)<1e-8));
  assert.equal(plan.report.extra.length+plan.report.missing.length,0);
 }
});
test('每个延音循环接缝平滑，循环中不包含起音和录音尾声',()=>{
 for(const [i,sample] of mockNodes().samples.entries()){
  const b=readFileSync(new URL('../assets/tile-'+sample.name+'.wav',import.meta.url));
  const data=Float32Array.from({length:(b.length-44)/2},(_,k)=>b.readInt16LE(44+2*k)/32768);
  const raw=data.slice(),buffer={numberOfChannels:1,sampleRate:48000,getChannelData:()=>data};
  const loop=sustainLoop(buffer,i),a=Math.round(loop.loopStart*48000),z=Math.round(loop.loopEnd*48000);
  assert.equal(loop,sustainLoop(buffer,i));
  assert.ok(a>=.19*48000&&z<.70*48000&&z-a>.30*48000);
  assert.equal(data[z-1],data[a-1]);
  assert.deepEqual(data.slice(0,a),raw.slice(0,a));
  assert.ok(Math.max(...data.slice(a,z))>.08);
 }
});
test('长音跨越采样长度，折返只延音，彻底离开后才重新起音',()=>{
 const {context,samples,calls}=mockNodes();
 const cfg={...defaults,speed:4};
 const events=simulate([{x:2,y:0,id:1,pitch:1}],segments([0,7,3,12,3].map(x=>({x,y:2}))),cfg);
 assert.deepEqual(events.map(e=>e.duration),[3.5,1]);
 const voices=scheduleTiles(context,{},samples,events,0);
 assert.equal(calls.length,2);
 assert.equal(voices[0].loop,true);
 assert.equal(voices[0].end,events[0].time+3.5+.09);
 assert.equal(voices[1].end,events[1].time+1+.09);
 const tail=tileWindow(events,2,3.5);
 assert.equal(tail[0].duration,1.5);assert.equal(tail[0].offset,1.75);
 const [carried]=scheduleTiles(context,{},samples,tail,0);
 assert.ok(calls.at(-1)[3]>=carried.loopStart&&calls.at(-1)[3]<carried.loopEnd);
 assert.equal(tileWindow(events,events.at(-1).time,9)[0].duration,9-events.at(-1).time);
});
test('按谱播放保留延长线、短音和双音的各自时值',()=>{
 const notes=targets(parseScore('1+3 - - 4/2 0/2'),{...defaults,bpm:60});
 assert.deepEqual(notes.map(n=>n.duration),[3,3,.5]);
 const {context,samples}=mockNodes();
 const voices=scheduleTiles(context,{},samples,notes,0);
 assert.deepEqual(voices.map(v=>v.end),[3.09,3.09,3.59]);
});
