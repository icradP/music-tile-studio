import test from 'node:test';
import assert from 'node:assert/strict';
import {pipelineForm,taskPath} from '../src/audio-search.js';

test('本地音频以原文件交给器乐编配，表单不含提前移调的谱',()=>{
  const audio=new File(['wav'],'原曲.wav',{type:'audio/wav'});
  const data=pipelineForm({file:audio,title:' 原曲 ',mode:'instrumental',gait:'walk',prompt:'piano'});
  assert.deepEqual([...data.keys()],['file','title','mode','gait','style_prompt']);
  assert.equal(data.get('file').name,'原曲.wav');
  assert.equal(data.get('gait'),'walk');
  assert.equal(data.get('style_prompt'),'piano');
  assert.equal(data.get('title'),'原曲');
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
