import test from 'node:test';
import assert from 'node:assert/strict';
import {pipelineForm,taskPath,importAction,presets} from '../src/audio-search.js';

test('本地音频以原文件交给器乐编配，表单不含提前移调的谱',()=>{
  const audio=new File(['wav'],'原曲.wav',{type:'audio/wav'});
  const data=pipelineForm({file:audio,title:' 原曲 ',mode:'instrumental',gait:'walk',prompt:'piano'});
  assert.deepEqual([...data.keys()],['file','title','mode','output','style_prompt']);
  assert.equal(data.get('file').name,'原曲.wav');
  assert.equal(data.get('output'),'original');
  assert.equal(data.get('style_prompt'),'piano');
  assert.equal(data.get('title'),'原曲');
});
test('四个音色预设实际送入 YuE2，只有八音音阶建议具体音域',()=>{
  for(const [key,style] of Object.entries({musicbox:/music box/,eight:/C4 D4 E4 F4 G4 A4 B4 C5/,bells:/handbells/,chip:/8-bit chiptune/})){
    const prompt=presets[key];
    const form=pipelineForm({material:'item_'+'f'.repeat(32),title:'新曲',mode:'instrumental',prompt});
    assert.match(form.get('style_prompt'),style);
    assert.equal(prompt,form.get('style_prompt'));
    assert.equal(form.get('output'),'original');
    assert.equal(form.has('gait'),false);
    if(key!=='eight')assert.doesNotMatch(prompt,/C4|C5/);
  }
});
test('旧器乐任务读回扒原谱，失败时不把第一次扒谱误当作回扒或自动降成八音',()=>{
  const t={id:'aa1234567890',mode:'instrumental',status:'done',source_job_id:'abcdef123456'};
  assert.equal(taskPath(t,importAction(t)),'/api/pipeline/tiles/aa1234567890/original');
  assert.equal(importAction({...t,output:'tiles'}),'original');
  assert.equal(importAction({...t,output:'original'}),'result');
  assert.equal(importAction({...t,status:'error'}),null);
  assert.equal(importAction({...t,status:'running'}),null);
  assert.equal(importAction({...t,mode:'direct'}),'result');
  assert.equal(importAction({...t,mode:'direct',status:'error'}),'fallback');
});
test('素材编号直接扒谱，不携带器乐设置或额外文件',()=>{
  const opts={material:'item_'+'b'.repeat(32),title:'Test',mode:'direct',gait:'run',prompt:'ignored'};
  const data=pipelineForm(opts);
  assert.deepEqual([...data.keys()],['material_key','title','mode','gait']);
  assert.equal(data.get('material_key'),opts.material);
  assert.throws(()=>pipelineForm({...opts,file:new File(['x'],'x.wav')}));
  assert.throws(()=>pipelineForm({...opts,material:''}));
  assert.throws(()=>pipelineForm({...opts,mode:'instrumental',prompt:' '}));
});
test('恢复任务只读取本机接口，允许在回扒失败后使用原谱与原步速',()=>{
  const task={id:'aa1234567890',source_job_id:'abcdef123456',gait:'walk'};
  assert.equal(taskPath(task,'result'),'/api/pipeline/tiles/aa1234567890/result');
  assert.equal(taskPath(task,'fallback'),'/api/jobs/abcdef123456/tile-payload?style=star_tile&tile_mode=protect&gait=walk');
  assert.throws(()=>taskPath({id:'../../bad'}));
  assert.throws(()=>taskPath({...task,source_job_id:'../123'},'fallback'));
});
