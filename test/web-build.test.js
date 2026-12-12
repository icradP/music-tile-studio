import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildWeb} from '../scripts/build-web.mjs';

const dist=fileURLToPath(new URL('../dist/',import.meta.url));
async function workspace(t){
  await mkdir(dist,{recursive:true});
  const dir=await mkdtemp(join(dist,'web-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,'package.json'),'{"type":"module"}');
  return dir;
}

test('静态构建只发布网页依赖，嵌套路径下可加载模块、模型无关的音频识别、图标及求解器',async t=>{
  const tmp=await workspace(t);
  const {out,count}=await buildWeb(tmp);
  assert.equal(out,join(tmp,'web'));
  const names=new Set((await readdir(out,{recursive:true,withFileTypes:true})).filter(d=>d.isFile())
    .map(d=>resolve(d.parentPath??d.path,d.name).slice(out.length+1).replaceAll('\\','/')));
  assert.equal(names.size,count);
  const text=file=>readFile(join(out,file),'utf8');
  const origin=new URL('https://example.invalid/tiles/demo/');
  function needed(path,src='index.html'){
    assert.ok(!path.startsWith('/'),src+' 指向站点根目录 '+path);
    const url=new URL(path,new URL(src,origin));
    assert.ok(url.href.startsWith(origin.href),src+' 引用了其他站点 '+path);
    const ref=url.pathname.slice(origin.pathname.length);
    if(ref)assert.ok(names.has(ref),src+' 缺少 '+ref);
  }
  for(const file of names){
    assert.match(file,/^(?:index\.html|editor\.webmanifest|src\/[\w-]+\.(?:js|css)|vendor\/(?:highs\.(?:mjs|wasm)|LICENSE)|assets\/(?:editor-(?:64|192|512)\.png|tile-(?:[A-G]4|C5)\.wav|original-review\.mp4)|scores\/whole\/manifest\.json)$/);
    assert.doesNotMatch(file,/desktop-search|audio-search|model-manager/);
    if(file.startsWith('src/')||file==='index.html'){
      const data=await text(file);
      assert.doesNotMatch(data,/\/api\/|tile-desktop|desktop-search\.js|audio-search\.js|model-manager|\.local-scores|127\.0\.0\.1|localhost:|网络搜歌|模型管理/);
      for(const [,path] of data.matchAll(/(?:from|import\s*\(|new URL\s*\()\s*['"](\.[^'"]+)['"](?=\s*[,;)])/g)){
        if(!path.startsWith('./?'))needed(path,file);
      }
    }
  }
  const html=await text('index.html');
  assert.doesNotMatch(html,/open-sheetsage|open-net-search|data-models|right-search-drawer|desktop:/);
  for(const [,path] of html.matchAll(/(?:src|href)="([^"]+)"/g))needed(path);
  const manifest=JSON.parse(await text('editor.webmanifest'));
  for(const path of [manifest.start_url,manifest.scope,...manifest.icons.map(icon=>icon.src)])needed(path);
  for(const pitch of ['C4','D4','E4','F4','G4','A4','B4','C5'])needed('./assets/tile-'+pitch+'.wav');
  assert.deepEqual(JSON.parse(await text('scores/whole/manifest.json')),{});
  assert.match(await text('vendor/LICENSE'),/MIT License/);
  assert.ok(WebAssembly.validate(await readFile(join(out,'vendor/highs.wasm'))));
  const load=name=>import(pathToFileURL(join(out,'src',name+'.js')).href);
  assert.equal((await load('studio-access')).isLocalStudio,false);
  const {browserMelody}=await load('audio-pitch-worker');
  const samples=Float32Array.from({length:22050},(_,i)=>Math.sin(i*2*Math.PI*440/22050));
  const clip=await browserMelody({sampleRate:22050,length:samples.length,numberOfChannels:1,getChannelData:()=>samples});
  assert.deepEqual(clip.notes.map(n=>n.midi),[69]);
  const {tileSelection,transposeSelection}=await load('sheetsage');
  const selection=tileSelection({clip,bpm:90,trimStart:0,trimEnd:1});
  const {doc}=await transposeSelection({...selection,title:'测试',tile_mode:'browser'});
  assert.equal(doc.notes[0].midi,69);
  await load('side-drawers');
  await load('examples');
  // Import resolves and links every static dependency before touching browser globals.
  await assert.rejects(load('app'),/(?:document|HTMLSelectElement) is not defined/);
  await assert.rejects(load('compact-worker'),/self is not defined/);
});

test('重复构建可更新网页，检测到额外文件时保留原目录并停止写入',async t=>{
  const tmp=await workspace(t);
  const {out}=await buildWeb(tmp);
  await buildWeb(tmp);
  const keep=join(out,'untouched.txt');
  await writeFile(keep,'user');
  await assert.rejects(buildWeb(tmp),/非构建文件/);
  assert.equal(await readFile(keep,'utf8'),'user');
});
