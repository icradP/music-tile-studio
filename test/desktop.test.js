import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rmdir,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable,Writable} from 'node:stream';
import {once} from 'node:events';
import http from 'node:http';
import {syncBuiltinESMExports} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {createManager,weights,parsePlan,installArgs} from '../desktop/manager.mjs';

const managed=options=>parsePlan({mode:'managed',...options});
const commands=options=>installArgs('demo','uv.exe',managed(options));

test('only individually selected weights reach the installer, once per selection',()=>{
  assert.deepEqual(weights.map(w=>w.id),['sheet','mert','mot','vae']);
  assert.ok(weights.every(w=>w.bytes>0));
  assert.deepEqual(commands({}),[]);
  assert.deepEqual(commands({paths:{sheet:tmpdir()}}),[]);
  const environments=commands({components:['core','sheet','yue','media','sheet']});
  assert.deepEqual(environments.map(a=>a[a.indexOf('--component')+1]),['sheet','yue','media']);
  assert.ok(environments.every(a=>!a.includes('--weights')));
  const partial=commands({components:['sheet','yue'],downloads:['sheet','sheet','vae']});
  assert.deepEqual(partial.filter(a=>a.includes('--weights')).map(a=>a[a.indexOf('--weights')+1]),['sheet,vae']);
  assert.ok(!partial.flat().includes('mot')&&!partial.flat().includes('mert'));
  const single=commands({downloads:['mert']});
  assert.deepEqual(single[0].slice(-4),['--component','core','--weights','mert']);
  const external=parsePlan({mode:'external',components:['core'],downloads:['sheet']});
  assert.deepEqual(installArgs('demo','uv.exe',external),[]);
});

test('paths, components and conflicting download choices are validated before setup',()=>{
  assert.throws(()=>parsePlan({mode:'other'}));
  for(const plan of [
    {paths:[]},{paths:null},{paths:{sheet:'relative'}},{paths:{mot:tmpdir()+'\0'}},
    {paths:{vae:tmpdir()},downloads:['vae']},{paths:{unknown:tmpdir()}},
    {workspace:'relative'},{workspace:42},{workspace:join(tmpdir(),'missing-subdir-for-test-do-not-create')},
    {downloads:['unknown']},{downloads:'sheet'},{components:['all']},{components:['constructor']}
  ])assert.throws(()=>managed(plan));
  assert.equal(managed({workspace:tmpdir()}).workspace,tmpdir());
});

async function fixture(t,{profile,online=false}={}){
  const dir=await mkdtemp(join(tmpdir(),'tile-models-'));
  const path=join(dir,'desktop.json');
  if(profile!==undefined)await writeFile(path,profile);
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'http://127.0.0.1:4176/api/pipeline/tiles');
    return online?Response.json({ready:true,sheetsage_ready:true,busy:false}):new Response(null,{status:503});
  });
  const manager=createManager({dataDir:dir});
  t.after(async()=>{
    await manager.close();
    await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e});
    await rmdir(dir);
  });
  async function handle(url,method='GET',body,headers={}){
    const req=Readable.from(body?[JSON.stringify(body)]:[]);
    Object.assign(req,{url,method,headers:{...(body?{'content-type':'application/json'}:{}),...headers}});
    let code,head,raw='';
    const res=new Writable({write(chunk,encoding,done){raw+=chunk;done()}});
    res.writeHead=(status,h)=>{code=status;head=h};
    const complete=once(res,'close');
    await manager.handle(req,res,url.split('?')[0]);
    await complete;
    return {code,head,data:JSON.parse(raw)};
  }
  async function state(){
    for(let i=0;i<100;i++){
      const {data}=await handle('/api/desktop/state');
      if(!data.active)return data;
      await delay(10);
    }
    throw Error('manager did not settle');
  }
  return {handle,state,dir,path};
}

test('no service is required on first launch, denied routes never reach the proxy',async t=>{
  const {handle,state,dir}=await fixture(t);
  const info=await state();
  assert.equal(info.mode,'managed');
  assert.equal(info.phase,'idle');
  assert.equal(info.port,null);
  assert.ok(info.weights.every(w=>!w.available&&!w.custom));
  const task='/api/studio/pipeline/tiles/1234abcdef56';
  for(const [route,method] of [
    ['/api/studio/config','GET'],['/api/studio/orchestration/status','GET'],['/api/studio/pipeline/tiles/invalid/original','GET'],
    [task+'/original','POST'],[task+'/audio','DELETE'],[task+'/original/more','GET'],[task+'/../../secret','GET'],
    ['/api/studio/materials/download','GET'],['/api/studio/materials','POST'],['/api/studio/tiles/transpose','GET']
  ])assert.equal((await handle(route,method)).code,404,method+' '+route);
  assert.equal((await handle(task+'/original')).code,503);
  const post=(body,headers)=>handle('/api/desktop/apply','POST',body,headers);
  assert.equal((await post({mode:'managed'},{'content-type':'application/jsonp'})).code,400);
  assert.equal((await post({mode:'managed',downloads:['evil']})).code,400);
  assert.equal((await post({mode:'managed',paths:{sheet:dir}})).code,202);
  const invalid=await state();
  assert.equal(invalid.phase,'error');
  assert.ok(invalid.lines.some(s=>s.includes('完整官方快照')));
  assert.ok(invalid.weights.every(w=>!w.custom));
});

test('bad configuration leaves model settings usable and never replays saved downloads',async t=>{
  const {handle,state,path}=await fixture(t,{profile:'{invalid'});
  assert.equal((await state()).phase,'error');
  assert.equal((await handle('/api/desktop/apply','POST',{mode:'managed'})).code,202);
  assert.equal((await state()).phase,'done');
  assert.deepEqual(JSON.parse(await readFile(path,'utf8')),{mode:'managed',workspace:'',paths:{}});
});

test('a saved download request is not replayed when the app starts',async t=>{
  const {state}=await fixture(t,{profile:JSON.stringify({mode:'managed',downloads:['sheet'],components:['yue']})});
  assert.equal((await state()).phase,'idle');
  assert.equal(globalThis.fetch.mock.callCount(),0);
});

test('original exports use the fixed local service and only forward safe headers',async t=>{
  const {handle,state}=await fixture(t,{online:true});
  assert.equal((await state()).port,4176);
  const calls=[];
  const mock=t.mock.method(http,'request',(options,write)=>{
    calls.push(options);
    const upstream=new Writable({write(chunk,enc,done){done()}});
    upstream.on('finish',()=>{
      const reply=Readable.from(['{"score":1}']);
      reply.statusCode=200;
      reply.headers={'content-type':'application/json','content-disposition':'attachment; filename="original.json"','set-cookie':'private'};
      write(reply);
    });
    return upstream;
  });
  syncBuiltinESMExports();
  try{
    const id='a0b1c2d3e4f5';
    const input='/api/studio/pipeline/tiles/'+id+'/original';
    const result=await handle(input,'GET',null,{authorization:'secret',cookie:'internal','x-tile-token':'private'});
    assert.equal(result.code,200);
    assert.equal(result.data.score,1);
    assert.equal(result.head['set-cookie'],undefined);
    assert.equal(result.head['content-disposition'],'attachment; filename="original.json"');
    assert.deepEqual(calls,[{host:'127.0.0.1',port:4176,path:'/api/pipeline/tiles/'+id+'/original',method:'GET',headers:{}}]);
    assert.equal((await handle('/api/studio/pipeline/tiles','POST',{}, {'content-length':String(66*1024*1024)})).code,413);
    assert.equal(calls.length,1);
  }finally{mock.mock.restore();syncBuiltinESMExports()}
});
