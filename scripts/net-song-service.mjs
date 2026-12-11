// Online hot song catalog search & SSRF-safe score fetch/conversion service.
// Aggregates full-length Chinese/Anime/Game sheets (Sky1984), global MIDI (BitMidi),
// and dual-staff MusicXML classics (MuseTrainer), converting Sky sheets on the fly to 2-track MIDI.

import {readFileSync} from 'node:fs';
import {parseMidiBuffer} from '../src/song-import.js';

// Offline title indexes (scripts/build-net-indexes.mjs): POP909 (MIT, 909 Chinese pop piano
// arrangements with melody track + beat annotations) and the Nottingham folk set (melody + chords).
const loadIndex=name=>{try{return JSON.parse(readFileSync(new URL('./data/'+name,import.meta.url),'utf8'))}catch{return []}};
const POP909=loadIndex('pop909-index.json').map(x=>({source:'pop909',id:x.id,title:x.title+(x.artist?' · '+x.artist:''),category:'pop',
  badge:'华语流行钢琴编配 · 主旋律+伴奏 · 节拍校准',meter:x.meter,key:''}));
const FOLK=loadIndex('nottingham-index.json').map(x=>({source:'folk',id:x.id,title:x.title,category:'folk',
  badge:'英伦民谣 · 旋律+和弦'+(x.meter?' · '+x.meter:''),key:''}));
const UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) StarTileStudio/1.0';
const MAX_FETCH_BYTES=2*1024*1024;
const MAJOR_OFFSETS=[0,2,4,5,7,9,11];

// Instant curated hot repertoire (works immediately with zero cold-start latency, even if GitHub rate-limits).
const CURATED_HOT=[
  {source:'pop909',id:'516',title:'晴天 · 周杰伦',category:'pop',badge:'华语流行钢琴编配 · 主旋律+伴奏 · 节拍校准',hot:101},
  {source:'pop909',id:'330',title:'小幸运 · 田馥甄',category:'pop',badge:'华语流行钢琴编配 · 主旋律+伴奏 · 节拍校准',hot:100.5},
  {source:'pop909',id:'292',title:'夜曲 · 周杰伦',category:'pop',badge:'华语流行钢琴编配 · 主旋律+伴奏 · 节拍校准',hot:100.2},
  {source:'folk',id:'waltzes1',title:'Alnwick Castle · 英伦圆舞曲',category:'folk',badge:'英伦民谣 · 旋律+和弦 · 3/4',hot:88},
  {source:'sky',id:'Songs/Chinese/Q/晴天.txt',title:'晴天 · 周杰伦',category:'cn',badge:'华语热门 · 双轨完整版',size:55480,hot:100},
  {source:'sky',id:'Songs/Chinese/Q/起风了 高度还原.txt',title:'起风了 · 买辣椒也用券',category:'cn',badge:'华语热门 · 完整高还原',size:113132,hot:99},
  {source:'sky',id:'Songs/Chinese/Q/青花瓷 _~{[#v4]}~_.txt',title:'青花瓷 · 周杰伦',category:'cn',badge:'国风经典 · 双轨完整版',size:61161,hot:98},
  {source:'sky',id:'Songs/Chinese/D/大鱼 完整版还原.txt',title:'大鱼 · 大鱼海棠',category:'cn',badge:'国漫原声 · 完整双轨',size:92805,hot:97},
  {source:'sky',id:'Songs/Chinese/Q/千与千寻 _~{[#v2]}~_.txt',title:'千与千寻 · 永远同在',category:'cn',badge:'吉卜力 · 双轨完整版',size:12099,hot:96},
  {source:'sky',id:'Songs/Chinese/W/我不曾忘记(原神).txt',title:'我不曾忘记 · 原神兰那罗之歌',category:'cn',badge:'游戏原声 · 完整双轨',size:48759,hot:95},
  {source:'builtin',id:'stardew-spring',title:'星露谷春之牧场 · Stardew Overture',category:'global',badge:'田园原声 · 双轨完整版',hot:94.5},
  {source:'musetrainer',id:'Chopin_-_Nocturne_Op_9_No_2_E_Flat_Major.mxl',title:'肖邦降 E 大调夜曲 Op.9 No.2',category:'piano',badge:'双谱表钢琴 · 完整 MXL',hot:93},
  {source:'musetrainer',id:'WA_Mozart_Marche_Turque_Turkish_March_fingered.mxl',title:'土耳其进行曲 · 莫扎特',category:'piano',badge:'双谱表钢琴 · 完整 MXL',hot:92},
  {source:'musetrainer',id:'Clair_de_Lune__Debussy.mxl',title:'月光 · 德彪西 Clair de Lune',category:'piano',badge:'双谱表钢琴 · 完整 MXL',hot:91},
  {source:'musetrainer',id:'Sonate_No._14_Moonlight_1st_Movement.mxl',title:'月光奏鸣曲第一乐章 · 贝多芬',category:'piano',badge:'双谱表钢琴 · 完整 MXL',hot:90},
  {source:'musetrainer',id:'Erik_Satie_-_Gymnopedie_No.1.mxl',title:'裸体舞曲第一号 · 萨蒂',category:'piano',badge:'双谱表钢琴 · 完整 MXL',hot:89.5},
  {source:'bitmidi',id:'104765',title:'邻家的龙猫 · Tonari no Totoro',category:'global',badge:'多轨编曲 MIDI · 自动量化',plays:6523,hot:89},
  {source:'bitmidi',id:'68140',title:'塞尔达传说主题曲 · Zelda Overworld',category:'global',badge:'游戏 MIDI · 5.2万播放 · 自动量化',plays:52025,hot:88.5}
];

let skyCache={at:0,items:null,pending:null};
let museCache={at:0,items:null,pending:null};
const searchMemo=new Map();

const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s_\-·.()（）【】[\]~{}#]+/g,'');

function cleanSkyTitle(filePath){
  const parts=filePath.split('/');
  const raw=parts.at(-1).replace(/\.(txt|json)$/i,'');
  const verMatch=/_~\{\[#v(\d+)\]}~_/i.exec(raw);
  const title=raw.replace(/_~\{\[#v\d+\]}~_/gi,'').replace(/\s+/g,' ').trim();
  const folder=parts[1]||'';
  const folderLabel=folder==='Chinese'?'华语热曲':folder==='Japanese'?'日系动漫':folder==='Anime'?'动漫原声':folder==='Game'?'游戏原声':folder==='English'?'欧美流行':'精选乐谱';
  return {title:title||raw,badge:folderLabel+(verMatch?' · v'+verMatch[1]+' 完整谱':' · 完整谱')};
}

async function fetchWithTimeout(url,ms=4800,headers={}){
  const ctrl=new AbortController();
  const timer=setTimeout(()=>ctrl.abort(),ms);
  try{
    return await fetch(url,{signal:ctrl.signal,headers:{'User-Agent':UA,...headers}});
  }finally{clearTimeout(timer)}
}

async function getSkyIndex(){
  const now=Date.now();
  if(skyCache.items&&now-skyCache.at<30*60_000)return skyCache.items;
  if(skyCache.pending)return skyCache.pending;
  skyCache.pending=(async()=>{
    try{
      const r=await fetchWithTimeout('https://api.github.com/repos/Ai-Vonie/Sky1984-Sheets-Collection/git/trees/master?recursive=1',5500,{'Accept':'application/vnd.github+json'});
      if(!r.ok)throw Error('github tree '+r.status);
      const data=await r.json();
      const items=[];
      for(const node of (data.tree||[])){
        if(node.type!=='blob'||!node.path.startsWith('Songs/')||node.path.includes('/!'))continue;
        if((node.size||0)<1500||!/\.(txt|json)$/i.test(node.path))continue;
        const {title,badge}=cleanSkyTitle(node.path);
        items.push({source:'sky',id:node.path,title,key:norm(title+' '+node.path),category:'cn',badge,size:node.size||0});
      }
      if(items.length){skyCache={at:Date.now(),items,pending:null};return items}
    }catch{}
    skyCache.pending=null;
    return skyCache.items||CURATED_HOT.filter(x=>x.source==='sky').map(x=>({...x,key:norm(x.title+' '+x.id)}));
  })();
  return skyCache.pending;
}

async function getMuseIndex(){
  const now=Date.now();
  if(museCache.items&&now-museCache.at<60*60_000)return museCache.items;
  if(museCache.pending)return museCache.pending;
  museCache.pending=(async()=>{
    try{
      const r=await fetchWithTimeout('https://api.github.com/repos/musetrainer/library/contents/scores',4500,{'Accept':'application/vnd.github+json'});
      if(!r.ok)throw Error('muse '+r.status);
      const arr=await r.json();
      const items=(Array.isArray(arr)?arr:[])
        .filter(x=>x.name&&/\.mxl$/i.test(x.name))
        .map(x=>{
          const title=x.name.replace(/\.mxl$/i,'').replace(/_/g,' ');
          return {source:'musetrainer',id:x.name,title,key:norm(title),category:'piano',badge:'双谱表钢琴 · 完整 MXL',size:x.size||0};
        });
      if(items.length){museCache={at:Date.now(),items,pending:null};return items}
    }catch{}
    museCache.pending=null;
    return museCache.items||CURATED_HOT.filter(x=>x.source==='musetrainer').map(x=>({...x,key:norm(x.title+' '+x.id)}));
  })();
  return museCache.pending;
}

async function searchBitMidi(query){
  if(!query)return [];
  try{
    const r=await fetchWithTimeout('https://bitmidi.com/api/midi/search?q='+encodeURIComponent(query)+'&page=0',4200,{'Accept':'application/json'});
    if(!r.ok)return [];
    const data=await r.json();
    const list=data?.result?.results||[];
    return list.slice(0,14).map(item=>{
      const rawName=String(item.name||item.slug||'MIDI').replace(/\.mid$/i,'').replace(/_/g,' ').trim();
      const plays=Number(item.plays||0),views=Number(item.views||0);
      const pop=plays>=1000?(plays/1000).toFixed(1)+'k 播放':views?views+' 浏览':'完整 MIDI';
      return {
        source:'bitmidi',
        id:String(item.id),
        title:rawName,
        category:'global',
        badge:'多轨编曲 MIDI · 自动提取主旋律 · '+pop,
        plays
      };
    });
  }catch{return []}
}

export async function searchNetSongs(query='',category='all'){
  const q=String(query||'').trim();
  const cat=['all','cn','pop','global','piano','folk'].includes(category)?category:'all';
  if(!q){
    const base=cat==='all'?CURATED_HOT:CURATED_HOT.filter(x=>x.category===cat);
    return {query:'',category:cat,results:base,curated:true};
  }
  const memoKey=cat+'::'+q.toLowerCase();
  const cached=searchMemo.get(memoKey);
  if(cached&&Date.now()-cached.at<5*60_000)return cached.data;

  const qNorm=norm(q);
  const tokens=q.toLowerCase().split(/\s+/).map(norm).filter(Boolean);
  const matchScore=(item)=>{
    const k=item.key||norm(item.title);
    if(!tokens.every(t=>k.includes(t)))return -1;
    let sc=0;
    if(k===qNorm)sc+=200;
    else if(k.startsWith(qNorm))sc+=120;
    else if(k.includes(qNorm))sc+=70;
    sc+=Math.min(45,Math.round((item.size||0)/2500));
    sc-=Math.min(30,Math.max(0,item.title.length-q.length));
    return sc;
  };

  const localMatch=(list,limit)=>list.map(item=>{item.key||=norm(item.title+' '+item.id);return {item,sc:matchScore(item)}})
    .filter(x=>x.sc>=0).sort((a,b)=>b.sc-a.sc).slice(0,limit)
    .map(({item})=>({source:item.source,id:item.id,title:item.title,category:item.category,badge:item.badge}));
  const popMatches=(cat==='all'||cat==='cn'||cat==='pop')?localMatch(POP909,12):[];
  const folkMatches=(cat==='all'||cat==='folk')?localMatch(FOLK,10):[];
  const tasks=[
    (cat==='all'||cat==='cn')?getSkyIndex():Promise.resolve([]),
    (cat==='all'||cat==='global')?searchBitMidi(q):Promise.resolve([]),
    (cat==='all'||cat==='piano')?getMuseIndex():Promise.resolve([])
  ];
  const [skyList,bitList,museList]=await Promise.all(tasks);

  const skyMatches=skyList
    .map(item=>({item,sc:matchScore(item)}))
    .filter(x=>x.sc>=0)
    .sort((a,b)=>b.sc-a.sc||(b.item.size||0)-(a.item.size||0))
    .slice(0,18)
    .map(({item})=>({source:item.source,id:item.id,title:item.title,category:item.category,badge:item.badge,size:item.size}));

  const museMatches=museList
    .map(item=>({item,sc:matchScore(item)}))
    .filter(x=>x.sc>=0)
    .sort((a,b)=>b.sc-a.sc)
    .slice(0,10)
    .map(({item})=>({source:item.source,id:item.id,title:item.title,category:item.category,badge:item.badge}));

  // Also check curated hot items so Chinese aliases like "龙猫" / "月光" / "塞尔达" match even on English sources
  const curatedMatches=CURATED_HOT
    .filter(x=>(cat==='all'||x.category===cat)&&tokens.every(t=>norm(x.title+' '+x.id).includes(t)));

  // Clean notated sources first (Sky sheets are gridded, MuseTrainer is engraved piano);
  // BitMidi files are multi-instrument band arrangements and go last.
  const merged=[],seen=new Set();
  const push=x=>{const k=x.source+':'+x.id;if(!seen.has(k)){seen.add(k);merged.push(x)}};
  for(const x of curatedMatches)push(x);
  // POP909 first: notated melody track + piano accompaniment, beat-calibrated.
  for(const x of popMatches)push(x);
  const maxLen=Math.max(skyMatches.length,museMatches.length);
  for(let i=0;i<maxLen&&merged.length<28;i++){
    if(i<skyMatches.length)push(skyMatches[i]);
    if(i<museMatches.length)push(museMatches[i]);
  }
  for(const x of folkMatches){if(merged.length>=36)break;push(x)}
  for(const x of bitList){if(merged.length>=40)break;push(x)}

  const data={query:q,category:cat,results:merged,curated:false};
  if(searchMemo.size>120)searchMemo.clear();
  searchMemo.set(memoKey,{at:Date.now(),data});
  return data;
}

function writeVarLen(v){
  const out=[v&0x7f];
  let n=v>>>7;
  while(n>0){out.unshift((n&0x7f)|0x80);n>>>=7}
  return out;
}

function buildMidiTrack(events,endTick){
  events.sort((a,b)=>a.tick-b.tick||a.prio-b.prio||a.midi-b.midi);
  const bytes=[];
  let at=0;
  for(const ev of events){
    const dt=Math.max(0,ev.tick-at);
    bytes.push(...writeVarLen(dt),...ev.msg);
    at=ev.tick;
  }
  bytes.push(...writeVarLen(Math.max(0,endTick-at)),0xff,0x2f,0x00);
  const out=new Uint8Array(8+bytes.length);
  out.set([0x4d,0x54,0x72,0x6b],0);
  new DataView(out.buffer).setUint32(4,bytes.length,false);
  out.set(bytes,8);
  return out;
}

// Recover the sheet's real column period. The declared bpm is often rounded
// (e.g. 310 -> 193.5 ms while notes sit on 192.5 ms), which makes onsets
// drift off the beat over a long song. Fit period + least-squares refine.
function estimateColumn(times,declared){
  const t0=times[0],N=times.length;
  const fitAt=p=>{let hit=0;for(const t of times){const x=(t-t0)/p;if(Math.abs(x-Math.round(x))<0.12)hit++}return hit/N};
  // Progressive least squares: refine on the first notes, then double the window.
  const refine=p0=>{
    let p=p0;
    for(let n=Math.min(N,8);;n=Math.min(N,n*2)){
      let num=0,den=0;
      for(let i=0;i<n;i++){const d=times[i]-t0,k=Math.round(d/p);num+=k*d;den+=k*k}
      if(den)p=num/den;
      if(n===N)break;
    }
    return p;
  };
  let best=null;
  for(const base of [declared,declared/2,declared/3]){
    const p=refine(base),hit=fitAt(p);
    if(!best||hit>best.hit+1e-9)best={p,hit};
    if(best.hit>=0.995)break;
  }
  if(!best||best.hit<0.9)return null;
  return {period:best.p,fit:best.hit,index:times.map(t=>Math.round((t-t0)/best.p))};
}

// Choose columns per quarter: 16th-note grid must hold, tempo nearest 90 BPM.
function chooseColumnsPerQuarter(index,period){
  const opts=[];
  for(let k=1;k<=24;k++){
    const bpm=60000/(k*period);if(bpm<55||bpm>160)continue;
    const on16=index.filter(i=>(i*4)%k===0).length/index.length;
    opts.push({k,bpm,on16});
  }
  if(!opts.length)return null;
  const top=Math.max(...opts.map(o=>o.on16));
  return opts.filter(o=>o.on16>=top-0.03).sort((a,b)=>Math.abs(Math.log2(a.bpm/90))-Math.abs(Math.log2(b.bpm/90)))[0];
}

// Pure JS converter from SkyStudio JSON/TXT sheet (UTF-8 or UTF-16) to a 2-track Type-1 Standard MIDI File.
export function skySheetToMidi(rawBuf){
  const u8=rawBuf instanceof Uint8Array?rawBuf:new Uint8Array(rawBuf);
  let text;
  if(u8[0]===0xff&&u8[1]===0xfe)text=new TextDecoder('utf-16le').decode(u8);
  else if(u8[0]===0xfe&&u8[1]===0xff)text=new TextDecoder('utf-16be').decode(u8);
  else text=new TextDecoder('utf-8').decode(u8);
  const parsed=JSON.parse(text.replace(/^\uFEFF/,'').trim());
  const doc=Array.isArray(parsed)?parsed[0]:parsed;
  if(!doc||doc.isEncrypted||!Array.isArray(doc.songNotes)||!doc.songNotes.length){
    throw Error('该在线曲谱暂不支持直接解析，请换选同曲其他版本');
  }

  const rawBpm=Number(doc.bpm)||320;
  const qBpm=rawBpm>168?Math.max(48,Math.min(188,Math.round((rawBpm/4)*10)/10)):Math.max(48,Math.min(188,Math.round(rawBpm*10)/10));
  const ppq=480;
  const usPerQuarter=Math.round(60_000_000/qBpm);
  const semi=(Number.isInteger(doc.pitchLevel)&&doc.pitchLevel>=0&&doc.pitchLevel<12)?doc.pitchLevel:0;

  const rawNotes=[];
  for(const n of doc.songNotes){
    const m=/^(?:(\d+)Key|Key)(\d+)$/i.exec(String(n?.key||''));
    if(!m||!Number.isFinite(n?.time))continue;
    const lane=Math.max(1,Number(m[1]||1));
    const idx=Math.max(0,Math.min(27,Number(m[2]||0)));
    const midi=60+semi+12*Math.floor(idx/7)+MAJOR_OFFSETS[idx%7];
    rawNotes.push({timeMs:Number(n.time),lane,idx,midi});
  }
  if(!rawNotes.length)throw Error('曲谱内未检测到有效音符');
  rawNotes.sort((a,b)=>a.timeMs-b.timeMs||b.midi-a.midi);
  const t0=rawNotes[0].timeMs;
  const multiLane=rawNotes.some(n=>n.lane>=2);

  // Snap each attack to its exact column, and derive the real tempo from the grid.
  const uniqTimes=[...new Set(rawNotes.map(n=>n.timeMs))];
  const col=estimateColumn(uniqTimes,60000/rawBpm);
  const cpq=col&&chooseColumnsPerQuarter(col.index,col.period);
  let tickOf,qBpmFinal=qBpm,usPQ=usPerQuarter,gridded=false;
  if(col&&cpq){
    const colIndex=new Map(uniqTimes.map((t,i)=>[t,col.index[i]]));
    tickOf=ms=>Math.round((colIndex.get(ms)??Math.round((ms-t0)/col.period))*ppq/cpq.k);
    qBpmFinal=Math.round(cpq.bpm*10)/10;usPQ=Math.round(60_000_000/qBpmFinal);gridded=true;
  }else{
    tickOf=ms=>Math.max(0,Math.round(((ms-t0)*1000/usPerQuarter)*ppq));
  }

  // Group near-simultaneous attacks (<= 18ms) to assign clean melody (hand 0) vs backing (hand 1) when single-lane
  const groups=[];
  for(const n of rawNotes){
    if(!groups.length||n.timeMs-groups.at(-1)[0].timeMs>18)groups.push([n]);
    else groups.at(-1).push(n);
  }
  const hands=[[],[]];
  for(let gi=0;gi<groups.length;gi++){
    const g=groups[gi];
    g.sort((a,b)=>b.midi-a.midi);
    const nextTick=gi+1<groups.length?tickOf(groups[gi+1][0].timeMs):tickOf(g[0].timeMs)+ppq;
    const tick=Math.max(0,tickOf(g[0].timeMs));
    const gapTicks=nextTick-tick;
    const durTicks=Math.max(Math.round(ppq*0.25),Math.min(Math.round(ppq*1.5),gapTicks>20?gapTicks-8:Math.round(ppq*0.5)));

    g.forEach((n,idxInChord)=>{
      const hand=multiLane?(n.lane===1?0:1):(idxInChord===0?0:1);
      const ch=hand;
      hands[hand].push(
        {tick,prio:1,midi:n.midi,msg:[0x90+ch,n.midi,hand===0?96:78]},
        {tick:tick+durTicks,prio:0,midi:n.midi,msg:[0x80+ch,n.midi,0]}
      );
    });
  }

  const activeHands=hands.filter(h=>h.length>0);
  const endTick=Math.max(ppq,...activeHands.flatMap(h=>h.map(e=>e.tick)));
  const metaEvents=[
    {tick:0,prio:0,midi:0,msg:[0xff,0x51,0x03,(usPQ>>16)&0xff,(usPQ>>8)&0xff,usPQ&0xff]},
    {tick:0,prio:0,midi:0,msg:[0xff,0x58,0x04,0x04,0x02,0x18,0x08]}
  ];
  const tracks=[buildMidiTrack(metaEvents,endTick),...activeHands.map(h=>buildMidiTrack(h,endTick))];
  const totalBytes=14+tracks.reduce((s,t)=>s+t.length,0);
  const out=new Uint8Array(totalBytes);
  const dv=new DataView(out.buffer);
  out.set([0x4d,0x54,0x68,0x64],0);
  dv.setUint32(4,6,false);
  dv.setUint16(8,1,false);
  dv.setUint16(10,tracks.length,false);
  dv.setUint16(12,ppq,false);
  let pos=14;
  for(const tr of tracks){out.set(tr,pos);pos+=tr.length}
  return {midi:out,title:String(doc.name||'在线乐谱').trim(),bpm:qBpmFinal,noteCount:rawNotes.length,gridded,gridFit:col?.fit??0};
}

function isBlockedHost(hostname){
  const h=String(hostname||'').toLowerCase().replace(/^\[|\]$/g,'');
  if(!h||h==='localhost'||h.endsWith('.local')||h.endsWith('.internal'))return true;
  if(h==='::1'||h.startsWith('fe80:')||h.startsWith('fc')||h.startsWith('fd'))return true;
  const ipv4=/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if(ipv4){
    const [a,b]=ipv4.slice(1).map(Number);
    if(a===10||a===127||a===0||(a===169&&b===254)||(a===192&&b===168)||(a===172&&b>=16&&b<=31))return true;
  }
  return false;
}

async function readBoundedBytes(res){
  const reader=res.body?.getReader?.();
  if(!reader){
    const ab=await res.arrayBuffer();
    if(ab.byteLength>MAX_FETCH_BYTES)throw Error('曲谱文件超过 2 MB 上限');
    return new Uint8Array(ab);
  }
  const chunks=[];let total=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    total+=value.byteLength;
    if(total>MAX_FETCH_BYTES){reader.cancel();throw Error('曲谱文件超过 2 MB 上限')}
    chunks.push(value);
  }
  const out=new Uint8Array(total);let at=0;
  for(const c of chunks){out.set(c,at);at+=c.byteLength}
  return out;
}

const BUILTIN_NET_SHEETS={
  'stardew-spring':{
    name:'星露谷春之牧场',
    bpm:384,
    pitchLevel:0,
    songNotes:(()=>{
      const barA=[[0,7,0],[500,9,4],[1000,11,7],[1500,12,4],[2000,11,2],[2500,9,5],[3000,7,0]];
      const barB=[[0,8,3],[500,9,5],[1000,11,7],[1500,9,5],[2000,8,1],[2500,7,4],[3000,9,4]];
      const notes=[];
      [barA,barB,barA,barB].forEach((bar,bi)=>{
        const base=bi*4000;
        for(const [dt,mel,acc] of bar){
          notes.push({time:base+dt,key:'1Key'+mel},{time:base+dt,key:'2Key'+acc});
        }
      });
      return notes;
    })()
  }
};

// POP909: warp performed MIDI times onto the annotated beats, quantize to the 16th (or
// triplet) grid, and write two tracks: MELODY -> track 1, BRIDGE + PIANO -> track 2.
async function fetchPop909(id){
  const num=String(id||'').padStart(3,'0');
  if(!/^\d{3}$/.test(num)||Number(num)<1||Number(num)>909)throw Error('无效的 POP909 编号');
  const base='https://raw.githubusercontent.com/music-x-lab/POP909-Dataset/master/POP909/'+num+'/';
  const [midRes,beatRes]=await Promise.all([fetchWithTimeout(base+num+'.mid',8000),fetchWithTimeout(base+'beat_midi.txt',8000)]);
  if(!midRes.ok||!beatRes.ok)throw Error('POP909 曲谱读取失败（'+midRes.status+'）');
  const midBytes=await readBoundedBytes(midRes);
  const beatRows=(await beatRes.text()).trim().split(/\n+/).map(l=>l.trim().split(/\s+/).map(Number)).filter(r=>Number.isFinite(r[0]));
  if(beatRows.length<8)throw Error('POP909 节拍标注缺失');
  const clip=parseMidiBuffer(midBytes.buffer.slice(midBytes.byteOffset,midBytes.byteOffset+midBytes.byteLength));
  // Track name per MTrk chunk (the tempo track usually has none), so indices match clip.notes[].tr.
  const names=[];
  {const dv=new DataView(midBytes.buffer,midBytes.byteOffset,midBytes.byteLength);let off=14;
   while(off+8<=midBytes.length){const len=dv.getUint32(off+4);const body=midBytes.subarray(off+8,Math.min(midBytes.length,off+8+len));let name='';
     for(let i=0;i<body.length-3;i++)if(body[i]===0xff&&body[i+1]===0x03){name=new TextDecoder().decode(body.subarray(i+3,i+3+body[i+2])).toUpperCase();break}
     names.push(name);off+=8+len}}
  const melodyTrack=Math.max(0,names.indexOf('MELODY'));
  const beats=beatRows.map(r=>r[0]),firstDown=Math.max(0,beatRows.findIndex(r=>r[2]===1));
  const entry=POP909.find(x=>x.id===num),meter=entry?.meter||4;
  const pad=(meter-(firstDown%meter))%meter;
  const step=(beats.at(-1)-beats[0])/(beats.length-1);
  const toBeat=t=>{
    if(t<=beats[0])return (t-beats[0])/step;
    let l=0,r=beats.length-1;while(l<r-1){const m=(l+r)>>1;if(beats[m]<=t)l=m;else r=m}
    if(t>=beats.at(-1))return beats.length-1+(t-beats.at(-1))/step;
    return l+(t-beats[l])/(beats[l+1]-beats[l]);
  };
  const grid=4,ppq=480;
  const tracks=[[],[]];let last=0;
  for(const n of clip.notes){
    const b0=Math.round((toBeat(n.startSec)+pad)*grid)/grid,b1=Math.round((toBeat(n.startSec+n.durSec)+pad)*grid)/grid;
    if(b0<0)continue;
    const hand=n.tr===melodyTrack?0:1,len=Math.max(1/grid,b1-b0);
    const t0=Math.round(b0*ppq),t1=Math.round((b0+len)*ppq)-4;last=Math.max(last,t1);
    tracks[hand].push({tick:t0,prio:1,midi:n.midi,msg:[0x90+hand,n.midi,hand?72:96]},{tick:t1,prio:0,midi:n.midi,msg:[0x80+hand,n.midi,0]});
  }
  if(!tracks[0].length)throw Error('POP909 主旋律轨为空');
  const bpm=Math.round(600/step)/10,us=Math.round(60_000_000/bpm);
  const meta=[{tick:0,prio:0,midi:0,msg:[0xff,0x51,0x03,(us>>16)&255,(us>>8)&255,us&255]},{tick:0,prio:0,midi:0,msg:[0xff,0x58,0x04,meter,0x02,0x18,0x08]}];
  const parts=[buildMidiTrack(meta,last),...tracks.filter(t=>t.length).map(t=>buildMidiTrack(t,last))];
  const out=new Uint8Array(14+parts.reduce((a,t)=>a+t.length,0)),dv=new DataView(out.buffer);
  out.set([0x4d,0x54,0x68,0x64],0);dv.setUint32(4,6);dv.setUint16(8,1);dv.setUint16(10,parts.length);dv.setUint16(12,ppq);
  let p=14;for(const t of parts){out.set(t,p);p+=t.length}
  const title=entry?.title||('POP909 #'+num);
  return {bytes:out,ext:'mid',mime:'audio/midi',fileName:title+'.mid',title,meta:{bpm,source:'pop909'}};
}

export async function fetchNetSong(source,id){
  if(source==='pop909')return fetchPop909(id);
  if(source==='folk'){
    const key=String(id||'');
    if(!/^[a-z-]+\d{1,3}$/.test(key))throw Error('无效的民谣编号');
    const res=await fetchWithTimeout('https://raw.githubusercontent.com/jukedeck/nottingham-dataset/master/MIDI/'+key+'.mid',8000);
    if(!res.ok)throw Error('民谣曲谱读取失败（'+res.status+'）');
    const bytes=await readBoundedBytes(res);
    const title=FOLK.find(x=>x.id===key)?.title||key;
    return {bytes,ext:'mid',mime:'audio/midi',fileName:title+'.mid',title,meta:{source:'folk'}};
  }
  if(source==='builtin'){
    const sheet=BUILTIN_NET_SHEETS[id];
    if(!sheet)throw Error('未找到内置精选曲谱');
    const raw=new TextEncoder().encode(JSON.stringify([sheet]));
    const {midi,title,bpm,noteCount}=skySheetToMidi(raw);
    return {bytes:midi,ext:'mid',mime:'audio/midi',fileName:title+'.mid',title,meta:{bpm,noteCount,source:'builtin'}};
  }
  if(source==='sky'){
    const path=String(id||'');
    if(!/^Songs\/[^\\]+?\.(?:txt|json)$/i.test(path)||path.includes('..'))throw Error('无效的曲库路径');
    const url='https://raw.githubusercontent.com/Ai-Vonie/Sky1984-Sheets-Collection/master/'+path.split('/').map(encodeURIComponent).join('/');
    const res=await fetchWithTimeout(url,8000);
    if(!res.ok)throw Error('远程曲库读取失败（'+res.status+'）');
    const raw=await readBoundedBytes(res);
    const {midi,title,bpm,noteCount}=skySheetToMidi(raw);
    const fallbackTitle=cleanSkyTitle(path).title;
    const cleanName=(title&&title!=='Unnamed'?title:fallbackTitle).replace(/[^\p{L}\p{N}\s·\-_()（）]/gu,'').trim()||'在线曲目';
    return {bytes:midi,ext:'mid',mime:'audio/midi',fileName:cleanName+'.mid',title:cleanName,meta:{bpm,noteCount,source:'sky'}};
  }
  if(source==='bitmidi'){
    const numId=String(id||'').trim();
    if(!/^\d{1,10}$/.test(numId))throw Error('无效的 MIDI 编号');
    const res=await fetchWithTimeout('https://bitmidi.com/uploads/'+numId+'.mid',8000);
    if(!res.ok)throw Error('MIDI 下载失败（'+res.status+'）');
    const bytes=await readBoundedBytes(res);
    if(bytes.length<18||String.fromCharCode(bytes[0],bytes[1],bytes[2],bytes[3])!=='MThd')throw Error('远程文件不是有效 MIDI');
    return {bytes,ext:'mid',mime:'audio/midi',fileName:'bitmidi-'+numId+'.mid',title:'MIDI #'+numId,meta:{source:'bitmidi'}};
  }
  if(source==='musetrainer'){
    const file=String(id||'').trim();
    if(!/^[\w.\-()]+\.mxl$/i.test(file)||file.includes('..'))throw Error('无效的钢琴谱文件名');
    const res=await fetchWithTimeout('https://musetrainer.github.io/library/scores/'+encodeURIComponent(file),8000);
    if(!res.ok)throw Error('钢琴谱下载失败（'+res.status+'）');
    const bytes=await readBoundedBytes(res);
    if(bytes.length<16||bytes[0]!==0x50||bytes[1]!==0x4b)throw Error('远程文件不是有效 MXL 压缩谱');
    const title=file.replace(/\.mxl$/i,'').replace(/_/g,' ');
    return {bytes,ext:'mxl',mime:'application/vnd.recordare.musicxml',fileName:file,title,meta:{source:'musetrainer'}};
  }
  if(source==='url'){
    let parsed;
    try{parsed=new URL(String(id||'').trim())}catch{throw Error('请输入完整的 https:// 曲谱链接')}
    if(parsed.protocol!=='https:'||isBlockedHost(parsed.hostname))throw Error('仅支持公开 HTTPS 曲谱直链');
    const res=await fetchWithTimeout(parsed.href,8000,{redirect:'error'});
    if(!res.ok)throw Error('直链下载失败（'+res.status+'）');
    const bytes=await readBoundedBytes(res);
    const head4=String.fromCharCode(bytes[0]||0,bytes[1]||0,bytes[2]||0,bytes[3]||0);
    const baseName=decodeURIComponent(parsed.pathname.split('/').pop()||'imported').replace(/[^\p{L}\p{N}.\-_()]/gu,'')||'imported';
    if(head4==='MThd')return {bytes,ext:'mid',mime:'audio/midi',fileName:baseName.replace(/\.\w+$/,'')+'.mid',title:baseName.replace(/\.\w+$/,''),meta:{source:'url'}};
    if(bytes[0]===0x50&&bytes[1]===0x4b)return {bytes,ext:'mxl',mime:'application/vnd.recordare.musicxml',fileName:baseName.replace(/\.\w+$/,'')+'.mxl',title:baseName.replace(/\.\w+$/,''),meta:{source:'url'}};
    const headTxt=new TextDecoder('utf-8').decode(bytes.subarray(0,512));
    if(headTxt.includes('<score-partwise')||headTxt.includes('<?xml'))return {bytes,ext:'musicxml',mime:'application/xml',fileName:baseName.replace(/\.\w+$/,'')+'.musicxml',title:baseName.replace(/\.\w+$/,''),meta:{source:'url'}};
    // Also support raw SkyStudio JSON links!
    if(headTxt.trimStart().startsWith('[')||headTxt.trimStart().startsWith('{')||bytes[0]===0xff){
      const {midi,title,bpm,noteCount}=skySheetToMidi(bytes);
      return {bytes:midi,ext:'mid',mime:'audio/midi',fileName:(title||baseName)+'.mid',title:title||baseName,meta:{bpm,noteCount,source:'url'}};
    }
    throw Error('直链文件需为 .mid / .mxl / .musicxml 曲谱');
  }
  throw Error('未知曲库来源');
}
