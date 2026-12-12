import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream,existsSync,readFileSync,statSync} from 'node:fs';
import {mkdir,writeFile,rename,cp,open} from 'node:fs/promises';
import {join,isAbsolute,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {request} from 'node:http';

const here=dirname(fileURLToPath(import.meta.url));
const snapshots=JSON.parse(readFileSync(join(here,'setup/snapshots.json'),'utf8'));
const folders={sheet:'sheetsage2/models/sheet',mert:'sheetsage2/models/mert',mot:'yue2/models/mot',vae:'yue2/models/vae'};
const engines={core:'sheetsage-studio',media:'sheetsage-studio/media',sheet:'sheetsage2',yue:'yue2'};
const isFile=path=>statSync(path,{throwIfNoEntry:false})?.isFile()===true;
const python=(root,engine)=>join(root,engines[engine],'.venv/Scripts/python.exe');
const baseUrl=port=>'http://127.0.0.1:'+port;
const send=(res,data,status=200)=>{
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
  res.end(JSON.stringify(data));
};
async function jsonBody(req){
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw Error('无效的安装请求。');
  let data='';
  req.setEncoding('utf8');
  for await(const chunk of req){data+=chunk;if(data.length>16384)throw Error('配置太长。')}
  return JSON.parse(data);
}
export const weights=Object.entries(folders).map(([id,folder])=>{
  const {repo,files}=snapshots[folder];
  return {id,folder,repo,bytes:Object.values(files).reduce((sum,[n])=>sum+n,0)};
});
export function parsePlan(plan){
  if(!plan||!['managed','external'].includes(plan.mode))throw Error('请选择服务方式。');
  if(plan.mode==='external')return {mode:'external',components:[],downloads:[],paths:{}};
  const {components=[],downloads=[],paths={},workspace=''}=plan;
  if(!Array.isArray(components)||!Array.isArray(downloads)||!paths||typeof paths!=='object'||Array.isArray(paths)||
    components.some(x=>typeof x!=='string'||!Object.hasOwn(engines,x))||
    downloads.some(x=>typeof x!=='string'||!Object.hasOwn(folders,x)))throw Error('未知的安装项目。');
  const local={};
  for(const [id,value] of Object.entries(paths)){
    if(!Object.hasOwn(folders,id)||typeof value!=='string'||!isAbsolute(value)||value.includes('\0')||downloads.includes(id))throw Error('请选择一种模型来源。');
    local[id]=resolve(value);
  }
  if(typeof workspace!=='string'||workspace.includes('\0')||(workspace&&(!isAbsolute(workspace)||!statSync(workspace,{throwIfNoEntry:false})?.isDirectory())))throw Error('请选择现有的安装目录。');
  return {mode:'managed',components:[...new Set(components)],downloads:[...new Set(downloads)],paths:local,workspace};
}
export function installArgs(root,uv,plan){
  // Only explicit selections reach the downloader. Never infer paired weights.
  const components=plan.components.filter(c=>c!=='core');
  if(!components.length&&(plan.components.length||plan.downloads.length))components.push('core');
  return components.map((component,i)=>[
    'run','--no-config','--no-project','--python','3.12','--', 'python','-B','-u',join(here,'setup/install.py'),
    '--root',root,'--uv',uv,'--component',component,
    ...(i===0&&plan.downloads.length?['--weights',plan.downloads.join(',')]:[])
  ]);
}

function matchesFolder(folder,id){
  try{
    return Object.entries(snapshots[folders[id]].files).every(([file,[size]])=>{
      const entry=statSync(join(folder,file),{throwIfNoEntry:false});
      return entry?.isFile()&&entry.size===size;
    });
  }catch{return false}
}
async function verifyFolder(folder,id){
  const {repo,files}=snapshots[folders[id]];
  if(!matchesFolder(folder,id))throw Error(repo+' 目录缺少文件或版本不匹配。请选择包含完整官方快照的目录。');
  for(const [file,[,hash]] of Object.entries(files)){
    const digest=createHash('sha256');
    for await(const chunk of createReadStream(join(folder,file)))digest.update(chunk);
    if(digest.digest('hex')!==hash)throw Error(repo+' · '+file+' 校验失败，未启用该目录。');
  }
}

async function capabilities(port){
  if(!port)return null;
  try{
    const r=await fetch(baseUrl(port)+'/api/pipeline/tiles',{signal:AbortSignal.timeout(2300),redirect:'error'});
    const state=r.ok?await r.json():null;
    return typeof state?.sheetsage_ready==='boolean'?state:null;
  }catch{return null}
}

export function createManager({dataDir,packageDir}){
  const profile=join(dataDir,'desktop.json');
  const packed=!!packageDir;
  const studioSrc=packed?join(packageDir,'studio'):resolve(here,'../../sheetsage-studio');
  const uv=packed?join(packageDir,'runtime/uv.exe'):'uv.exe';
  let config={mode:'managed',paths:{},workspace:''};
  const rootFor=cfg=>cfg.workspace?join(cfg.workspace,'MusicTileStudio-runtime'):join(dataDir,'runtime');
  let backend=null,port=null,active=false,phase='idle',lines=[],inflight=0,installChild=null;
  function log(msg){
    for(const line of String(msg).split(/[\r\n]+/))if(line.trim())lines.push(line.slice(-360));
    lines=lines.slice(-18);
  }
  function state(caps){
    const root=rootFor(config);
    const markers={core:'.venv/Scripts/ffmpeg.exe',media:'.venv/Lib/site-packages/musicdl/__init__.py',sheet:'run_transcribe.py',yue:'src/yue2/pipeline.py'};
    const installed=Object.fromEntries(Object.keys(engines).map(k=>[k,isFile(python(root,k))&&isFile(join(root,engines[k],markers[k]))]));
    return {mode:config.mode,workspace:config.workspace,root,port:!!caps?port:null,installed,phase,lines,active,caps,
      weights:weights.map(w=>{
        const custom=config.paths[w.id]||'';
        return {...w,custom,available:matchesFolder(custom||join(root,w.folder),w.id)};
      })};
  }
  function env(root,paths){
    const sheet=join(root,'sheetsage2'),yue=join(root,'yue2'),studio=join(root,engines.core);
    const vars={...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1',
      DATA_DIR:join(root,'user-data'),CACHE_DIR:join(root,'cache'),HF_HOME:join(root,'cache/hf'),
      TORCH_HOME:join(root,'cache/torch'),UV_CACHE_DIR:join(root,'cache/uv'),
      SHEETSAGE2_LOCAL_DIR:sheet,SHEETSAGE2_MODEL_PATH:paths.sheet||join(root,folders.sheet),
      TILE_SHEET_DIR:paths.sheet||join(root,folders.sheet),TILE_MERT_DIR:paths.mert||join(root,folders.mert),
      TILE_YUE2_ROOT:yue,YUE2_TILES_ROOT:yue,YUE2_TILES_MODEL:paths.mot||join(root,folders.mot),
      YUE2_TILES_VAE:paths.vae||join(root,folders.vae),FFMPEG_PATH:join(studio,'.venv/Scripts/ffmpeg.exe'),
      MUSIC_WORKSPACE:'',HF_HUB_OFFLINE:'1'};
    const pathKey=Object.keys(vars).find(k=>k.toLowerCase()==='path')||'PATH';
    vars[pathKey]=join(studio,'.venv/Scripts')+';'+(vars[pathKey]||'');
    delete vars.TILE_LAUNCH_TOKEN;
    return vars;
  }
  async function stopManaged(){
    const child=backend;
    backend=null;port=null;
    if(child?.pid&&child.exitCode===null&&child.signalCode===null){
      // uv's venv python.exe can be a launcher. Only stop the tree we started.
      if(process.platform==='win32'){
        const killer=spawn(join(process.env.SystemRoot,'System32/taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        await once(killer,'close');
      }else child.kill();
      if(child.exitCode===null)await Promise.race([once(child,'close'),delay(2500)]);
    }
  }
  async function startManaged(cfg){
    const root=rootFor(cfg),cwd=join(root,engines.core);
    if(!isFile(python(root,'core')))return;
    if(await capabilities(4186))throw Error('4186 已由其他程序使用，请关闭其他实例。');
    log('正在启动内置抄谱屋…');
    const handle=await open(join(root,'studio.log'),'a');
    try{
      backend=spawn(python(root,'core'),['-B','-m','uvicorn','app.main:app','--host','127.0.0.1','--port','4186'],{
        cwd,env:env(root,cfg.paths),windowsHide:true,stdio:['ignore',handle.fd,handle.fd]});
      await once(backend,'spawn');
    }finally{await handle.close()}
    const child=backend;
    child.on('exit',()=>{if(backend===child){port=null;backend=null}});
    for(let i=0;i<60&&backend===child;i++){
      await delay(500);
      if(await capabilities(4186)&&backend===child){port=4186;return}
    }
    await stopManaged();
    throw Error('抄谱屋没有启动，请检查安装目录中的 studio.log。');
  }

  async function prepare(root){
    await mkdir(root,{recursive:true});
    const dest=join(root,engines.core);
    // Copy just packaged code. A source checkout may also contain private data and environments.
    for(const name of ['app','static','requirements.txt','media/requirements.txt','scripts/yue2_cover_bridge.py']){
      await cp(join(studioSrc,name),join(dest,name),{recursive:true,filter:path=>!path.includes('__pycache__')&&!path.endsWith('.pyc')});
    }
  }
  async function install(root,args,paths){
    const child=installChild=spawn(uv,args,{cwd:root,env:env(root,paths),windowsHide:true,stdio:['ignore','pipe','pipe']});
    for(const stream of [child.stdout,child.stderr]){
      stream.setEncoding('utf8');
      stream.on('data',log);
    }
    try{
      const [code]=await once(child,'close');
      if(code!==0)throw Error('安装未完成。请检查上方日志，再选择同一项重试。');
    }finally{installChild=null}
  }
  async function apply(plan,initial=false){
    active=true;phase='running';lines=[];
    try{
      if(!initial&&(inflight||(await capabilities(port))?.busy))throw Error('当前有任务在运行，请完成后再切换。');
      if(plan.mode==='external'){
        if(!await capabilities(4176))throw Error('找不到正在运行的 4176 抄谱屋，请启动已有服务或改用内置安装。');
        await stopManaged();port=4176;log('已连接本机已有的抄谱屋。');
      }else{
        for(const [id,folder] of Object.entries(plan.paths)){
          if(!initial&&config.paths[id]!==folder){log('校验本地权重 '+id+'…');await verifyFolder(folder,id)}
        }
        const root=rootFor(plan);
        await stopManaged();
        if(plan.components.length||plan.downloads.length||isFile(python(root,'core'))){
          await prepare(root);
          for(const args of installArgs(root,uv,plan))await install(root,args,plan.paths);
          await startManaged(plan);
        }
        log(port?'内置服务就绪。':'已保存选择。可随时安装运行环境。');
      }
      config={mode:plan.mode,workspace:plan.mode==='external'?config.workspace:plan.workspace,paths:plan.mode==='external'?config.paths:plan.paths};
      await mkdir(dataDir,{recursive:true});
      await writeFile(profile+'.tmp',JSON.stringify(config,null,2),'utf8');
      await rename(profile+'.tmp',profile);
      phase='done';
    }catch(err){phase='error';log(err.message)}
    finally{active=false}
  }
  async function init(){
    if(existsSync(profile)){
      // Never replay installer commands from disk. A malformed or stale profile
      // must leave the editor usable so the user can pick a new directory.
      try{
        const {mode,paths,workspace}=JSON.parse(readFileSync(profile,'utf8'));
        if(!['external','managed'].includes(mode))throw Error();
        const saved=parsePlan({mode:'managed',paths,workspace});
        config={mode,paths:saved.paths,workspace:saved.workspace};
      }catch{throw Error('无法读取之前的配置或安装目录已移走，请在模型管理中重新选择。')}
    }else if(await capabilities(4176))config.mode='external';
    if(config.mode==='external'||isFile(python(rootFor(config),'core')))await apply({...config,components:[],downloads:[]},true);
  }
  const ready=init().catch(e=>{phase='error';log(e.message)});
  return {
    async busy(){return !!(active||inflight||(await capabilities(port))?.busy)},
    async close(){installChild?.kill();await stopManaged()},
    async handle(req,res,p){
      if(p==='/api/desktop/state'&&req.method==='GET'){
        if(!active)await ready;
        return send(res,state(await capabilities(port)));
      }
      if(p==='/api/desktop/apply'&&req.method==='POST'){
        if(active)return send(res,{detail:'正在安装中。'},409);
        try{
          const plan=parsePlan(await jsonBody(req));
          await ready;
          if(active)return send(res,{detail:'正在安装中。'},409);
          void apply(plan);
          return send(res,{started:true},202);
        }catch(err){return send(res,{detail:err.message},400)}
      }
      if(!p.startsWith('/api/studio/'))return send(res,{detail:'没有此接口。'},404);
      const endpoint=p.slice('/api/studio'.length);
      const allowed=req.method==='POST'?/^\/(?:materials\/(?:search|download)|pipeline\/tiles|tiles\/transpose)$/:
        ['GET','HEAD'].includes(req.method)&&/^\/(?:materials(?:\/item_[a-f0-9]{32}\/audio)?|pipeline\/tiles(?:\/[a-f0-9]{12}(?:\/audio|\/result|\/original)?)?|jobs\/[a-f0-9]{12}\/tile-payload)$/;
      if(!allowed||!allowed.test(endpoint))return send(res,{detail:'没有此接口。'},404);
      await ready;
      if(!port||active)return send(res,{detail:active?'正在配置本地服务。':'请打开模型管理，选择内置安装或连接已有服务。'},503);
      const headers={};
      for(const h of ['content-length','content-type','range'])if(req.headers[h])headers[h]=req.headers[h];
      if(req.method==='POST'&&(!headers['content-length']||Number(headers['content-length'])>65*1024*1024))return send(res,{detail:'请求过大。'},413);
      inflight++;
      res.once('close',()=>inflight--);
      const upstream=request({host:'127.0.0.1',port,path:'/api'+endpoint+new URL(req.url,'http://localhost').search,method:req.method,headers},reply=>{
        const out={'cache-control':'no-store'};
        for(const h of ['content-length','content-type','content-range','accept-ranges','content-disposition'])if(reply.headers[h])out[h]=reply.headers[h];
        res.writeHead(reply.statusCode,out);reply.pipe(res);
      });
      upstream.on('error',()=>{if(!res.headersSent)send(res,{detail:'服务已停止，请重新应用配置。'},503);else res.destroy()});
      res.once('close',()=>upstream.destroy());
      req.pipe(upstream);
    }
  };
}
