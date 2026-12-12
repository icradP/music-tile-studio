import test from 'node:test';
import assert from 'node:assert/strict';
import {pipelineForm,taskPath,importAction} from '../src/audio-search.js';

test('本地音频以原文件交给器乐编配，表单不含提前移调的谱',()=>{
  const audio=new File(['wav'],'原曲.wav',{type:'audio/wav'});
  const data=pipelineForm({file:audio,title:' 原曲 ',mode:'instrumental',gait:'walk',prompt:'piano'});
  assert.deepEqual([...data.keys()],['file','title','mode','output']);
  assert.equal(data.get('file').name,'原曲.wav');
  assert.equal(data.get('output'),'original');
  assert.equal(data.get('title'),'原曲');
});
test('钢琴模式不传自定义风格或跑砖速度，服务器固定钢琴独奏',()=>{
  for(const prompt of [undefined,'','violin','music box']){
    const data=pipelineForm({material:'item_'+'f'.repeat(32),title:'新曲',mode:'instrumental',prompt});
    assert.equal(data.has('style_prompt'),false);
    assert.equal(data.get('output'),'original');
    assert.equal(data.has('gait'),false);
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
  assert.equal(pipelineForm({...opts,mode:'instrumental'}).get('output'),'original');
});
test('恢复任务只读取本机接口，允许在回扒失败后使用原谱与原步速',()=>{
  const task={id:'aa1234567890',source_job_id:'abcdef123456',gait:'walk'};
  assert.equal(taskPath(task,'result'),'/api/pipeline/tiles/aa1234567890/result');
  assert.equal(taskPath(task,'fallback'),'/api/jobs/abcdef123456/tile-payload?style=star_tile&tile_mode=protect&gait=walk');
  assert.throws(()=>taskPath({id:'../../bad'}));
  assert.throws(()=>taskPath({...task,source_job_id:'../123'},'fallback'));
});
