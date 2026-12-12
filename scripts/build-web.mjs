// Create a self-contained static site from the browser entry point, not a copy of the checkout.
import {lstat, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const excluded=new Set(['audio-search.js','desktop-search.js','model-manager.js']);
const read=path=>readFile(join(root,path),'utf8');
const tiles=['C4','D4','E4','F4','G4','A4','B4','C5'];
const deps=/\b(?:from|import\s*\(|import|new\s+URL\s*\()\s*['"]\.\/([\w-]+\.js)['"]/g;

async function webSource(name){
  if(name==='studio-access.js')return 'export const isLocalStudio=false;\n';
  let text=await read('src/'+name);
  if(name==='side-drawers.js'){
    text=text.replace(/^const initSearch=.*import\(['"]\.\/desktop-search\.js['"]\).*$/m,'const initSearch=null;');
  }
  if(name==='sheetsage.js'){
    // Keep the file format and browser transpose implementation, with no desktop API client.
    text=text.replace(/^import .*from ['"]\.\/studio-access\.js['"];$/m,'')
      .replace(/^  if\(!isLocalStudio\)throw Error\([\s\S]+$/m,
        "  throw Error('仅支持浏览器自动选调。');\n}\nexport async function fetchSheet(){ throw Error('请导入本地星砖包。') }\n");
  }
  if(name==='examples.js'){
    // The optional full score belongs to the local library. The bundled practice clips remain.
    text=text.replace(/^\s*\{id:'haruhikage',full:true,.*$/m,'')
      .replace(/^ if\(id==='haruhikage-hand'[\s\S]*?^ \}/m,'');
  }
  if(name==='app.js'){
    text=text.replaceAll("fetch(new URL('../scores/haruhikage.json',import.meta.url))",
      "Promise.reject(Error('网页版不含此工程的原谱，请导入本地乐谱。'))");
  }
  if(/(?:desktop-search|audio-search|model-manager)\.js|\/api\/|\.local-scores|127\.0\.0\.1/.test(text)){
    throw Error('网页版仍引用桌面模块或专用资源，请检查 src/'+name);
  }
  return text;
}

async function collectFiles(){
  const files=new Map();
  const html=(await read('index.html')).replace(/<!--\s*desktop:[\w-]+\s*-->/g,'')
    .replace('id="open-full"','id="open-full" hidden');
  if(/tile-desktop|open-net-search|open-sheetsage|data-models|right-search-drawer/.test(html)){
    throw Error('网页版入口不能包含桌面功能。');
  }
  files.set('index.html',html);
  files.set('editor.webmanifest',await read('editor.webmanifest'));
  files.set('scores/whole/manifest.json','{}\n');
  files.set('src/style.css',(await read('src/style.css'))
    .replace(/^#model-manager \{[\s\S]*?(?=^dialog\.is-library \{)/m,'')
    .replace(/^\.search-switch, #net-pages,[\s\S]*?(?=^@media \(max-width: 1100px\))/m,'')
    .replace(/^\.net-search-bar \{[\s\S]*?(?=^\.drawer-empty, \.drawer-loading \{)/m,''));
  const queue=new Set(['app.js']);
  for(const name of queue){
    if(excluded.has(name))throw Error('网页版不能加载 '+name);
    const code=await webSource(name);
    files.set('src/'+name,code);
    for(const match of code.matchAll(deps))queue.add(match[1]);
  }
  const assets=['original-review.mp4',...tiles.map(n=>'tile-'+n+'.wav'),...[64,192,512].map(n=>'editor-'+n+'.png')];
  for(const name of assets)files.set('assets/'+name,await readFile(join(root,'assets',name)));
  for(const name of ['highs.mjs','highs.wasm'])files.set('vendor/'+name,await readFile(join(root,'node_modules/highs/build',name)));
  files.set('vendor/LICENSE',await read('node_modules/highs/LICENSE'));
  return files;
}

// Never clean a shared output directory. Reject unrecognized files and links before writing.
async function checkOutput(out,files,prefix=''){
  const entries=await readdir(join(out,prefix),{withFileTypes:true});
  for(const entry of entries){
    const name=prefix+entry.name;
    if(entry.isDirectory()&&[...files.keys()].some(file=>file.startsWith(name+'/'))){
      await checkOutput(out,files,name+'/');
    }else if(!entry.isFile()||!files.has(name)){
      throw Error('静态输出目录包含非构建文件，已停止写入：'+name);
    }
  }
}

export async function buildWeb(dist=join(root,'dist')){
  const files=await collectFiles();
  const out=join(dist,'web');
  for(const dir of [dist,out]){
    await mkdir(dir,{recursive:true});
    if(!(await lstat(dir)).isDirectory())throw Error('构建目标不能为链接。');
  }
  await checkOutput(out,files);
  for(const [name,bytes] of files){
    const output=join(out,name);
    await mkdir(dirname(output),{recursive:true});
    await writeFile(output,bytes);
  }
  return {out,count:files.size};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {out,count}=await buildWeb();
  console.log('网页版已生成，'+count+' 个静态文件位于 '+out);
}
