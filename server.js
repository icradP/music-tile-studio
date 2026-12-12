import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {searchNetSongs,fetchNetSong} from './scripts/net-song-service.mjs';
const root=new URL('./',import.meta.url),port=Number(process.env.PORT||4173);
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',wasm:'application/wasm',css:'text/css; charset=utf-8',svg:'image/svg+xml',png:'image/png',webmanifest:'application/manifest+json',jpg:'image/jpeg',mp4:'video/mp4',wav:'audio/wav',json:'application/json; charset=utf-8'};
const server=http.createServer(async(req,res)=>{
 try{
  const parsedUrl=new URL(req.url,'http://localhost');
  let p=parsedUrl.pathname;
  if(p==='/healthz'){
   const body='{"ok":true}\n';
   res.writeHead(200,{'Content-Type':types.json,'Cache-Control':'no-store','Content-Length':Buffer.byteLength(body)});
   return res.end(req.method==='HEAD'?undefined:body);
  }
  if(p==='/api/net-songs/search'){
   const q=parsedUrl.searchParams.get('q')||'',cat=parsedUrl.searchParams.get('cat')||'all';
   const params=parsedUrl.searchParams;
   const data=await searchNetSongs(q,cat,{
     page:Number(params.get('page')||1),pageSize:Number(params.get('pageSize')||24),
     source:params.get('source')||'all'
   });
   const body=JSON.stringify(data);
   res.writeHead(200,{'Content-Type':types.json,'Cache-Control':'no-store','Content-Length':Buffer.byteLength(body)});
   return res.end(req.method==='HEAD'?undefined:body);
  }
  if(p==='/api/net-songs/fetch'){
   try{
    const source=parsedUrl.searchParams.get('source')||'',id=parsedUrl.searchParams.get('id')||'';
    const titleOverride=parsedUrl.searchParams.get('title')||'';
    const item=await fetchNetSong(source,id);
    const finalTitle=(titleOverride||item.title||'在线曲目').trim();
    res.writeHead(200,{
     'Content-Type':item.mime,
     'Cache-Control':'no-store',
     'Content-Length':item.bytes.byteLength,
     'X-Song-Ext':item.ext,
     'X-Song-Title':encodeURIComponent(finalTitle),
     'X-Song-File':encodeURIComponent(finalTitle+'.'+item.ext)
    });
    return res.end(req.method==='HEAD'?undefined:Buffer.from(item.bytes));
   }catch(err){
    const body=JSON.stringify({error:err?.message||'曲谱获取失败'});
    res.writeHead(400,{'Content-Type':types.json,'Cache-Control':'no-store','Content-Length':Buffer.byteLength(body)});
    return res.end(body);
   }
  }
  // Named complete whole-song score assets (available both locally and behind reverse proxy).
  const full=/^\/scores\/whole\/(manifest\.json|[a-z0-9-]+\.(?:mxl|mid))$/.exec(p);
  if(full){
    const buf=await readFile(fileURLToPath(new URL('./.local-scores/full/'+full[1],root)));
    res.writeHead(200,{'Content-Type':full[1]==='manifest.json'?types.json:'application/octet-stream','Cache-Control':'no-cache','Content-Length':buf.length});
    res.end(req.method==='HEAD'?undefined:buf);return;
  }
  if(p==='/')p='/index.html';
  if(!/^\/(index\.html|editor\.webmanifest|src\/[\w-]+\.(js|svg|css)|vendor\/highs\.(mjs|wasm)|assets\/(editor-(?:64|192|512)\.png|original-review\.mp4|onsets\.jpg|C4-C5\.wav|tile-(?:[CDEFGAB]4|C5)\.wav)|scores\/haruhikage\.json)$/.test(p))throw Error();
  if(p==='/index.html'){
   const rawPrefix=String(req.headers['x-forwarded-prefix']||'').trim().replace(/\/+$/,'');
   if(/^\/[\w/-]+$/.test(rawPrefix)){
    const html=(await readFile(fileURLToPath(new URL('./index.html',root)),'utf8'))
     .replace('<meta charset="utf-8">','<meta charset="utf-8"><base href="'+rawPrefix+'/">');
    const buf=Buffer.from(html,'utf8');
    res.writeHead(200,{'Content-Type':types.html,'Cache-Control':'no-cache','Content-Length':buf.length});
    return res.end(req.method==='HEAD'?undefined:buf);
   }
  }
  if(p==='/scores/haruhikage.json')p='/.local-scores/haruhikage.json';
  if(p==='/vendor/highs.mjs')p='/node_modules/highs/build/highs.mjs';
  if(p==='/vendor/highs.wasm')p='/node_modules/highs/build/highs.wasm';
  const file=fileURLToPath(new URL('.'+p,root)),size=(await stat(file)).size;
  const headers={'Content-Type':types[p.split('.').pop()],'Cache-Control':'no-cache','Accept-Ranges':'bytes'};
  let first=0,last=size-1,status=200;
  if(req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end()}
    first=m[1]?+m[1]:Math.max(0,size-(+m[2]));last=m[1]&&m[2]?Math.min(+m[2],size-1):size-1;
    if(first>last||first>=size){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end()}
    status=206;headers['Content-Range']='bytes '+first+'-'+last+'/'+size;
  }
  res.writeHead(status,{...headers,'Content-Length':last-first+1});
  if(req.method==='HEAD')return res.end();
  const stream=createReadStream(file,{start:first,end:last});res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);
 }catch{res.writeHead(404);res.end('Not found')}
});
server.on('error',err=>{console.error(err.code==='EADDRINUSE'?'端口已占用，可用 PORT=4174 npm start 更换端口。':err.message);process.exit(1)});
server.listen(port,'127.0.0.1',()=>console.log('星布谷地音乐地砖编排编辑器  http://127.0.0.1:'+server.address().port));
