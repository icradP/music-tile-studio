// Online hot song catalog search & SSRF-safe score fetch/conversion service.
// Local title snapshots keep browsing independent of external GitHub API quotas.
// Scores stay upstream until selected. See scripts/score-catalogs.mjs for refresh and provenance.

import {readFileSync} from 'node:fs';
import {catalogs} from './score-catalogs.mjs';
import {parseMidiBuffer} from '../src/song-import.js';

// Offline title indexes (scripts/build-net-indexes.mjs): POP909 (MIT, 909 Chinese pop piano
// arrangements with melody track + beat annotations) and the Nottingham folk set (melody + chords).
const loadIndex=name=>{try{return JSON.parse(readFileSync(new URL('./data/'+name,import.meta.url),'utf8'))}catch{return []}};
const POP909=loadIndex('pop909-index.json').map(x=>({source:'pop909',id:x.id,title:x.title+(x.artist?' · '+x.artist:''),category:'pop',
  badge:'华语流行钢琴编配 · 主旋律+伴奏 · 节拍校准',meter:x.meter}));
const FOLK=loadIndex('nottingham-index.json').map(x=>({source:'folk',id:x.id,title:x.title,category:'folk',
  badge:'英伦民谣 · 旋律+和弦'+(x.meter?' · '+x.meter:'')}));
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

const LABELS={
  pop909:'POP909',...Object.fromEntries(Object.entries(catalogs).map(([k,v])=>[k,v.label])),
  folk:'Nottingham',bitmidi:'BitMidi',builtin:'内置精选'
};
const snapshot=loadIndex('score-catalogs.json');
const unavailable=Object.keys(catalogs).filter(k=>!snapshot[k]?.files?.length);
if(!POP909.length)unavailable.push('pop909');
if(!FOLK.length)unavailable.push('folk');
const norm=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const ALIASES=[
  ['周杰伦','周杰倫','Jay Chou'],['林俊杰','林俊傑','JJ Lin'],['陈奕迅','陳奕迅','Eason Chan'],
  ['肖邦','Chopin'],['巴赫','Bach'],['贝多芬','Beethoven'],['莫扎特','Mozart'],
  ['德彪西','Debussy'],['舒伯特','Schubert'],['舒曼','Schumann'],['勃拉姆斯','Brahms'],
  ['门德尔松','Mendelssohn'],['李斯特','Liszt'],['海顿','Haydn'],['柴可夫斯基','Tchaikovsky'],
  ['夜曲','Nocturne'],['月光奏鸣曲','Moonlight Sonata'],['小星星','Twinkle Twinkle'],
  ['龙猫','Totoro'],['千与千寻','Spirited Away'],['久石让','Joe Hisaishi'],['花海','Floral Sea'],
  ['原神','Genshin'],['塞尔达','Zelda'],['星露谷','Stardew'],['马里奥','Mario'],
  ['宝可梦','神奇宝贝','Pokemon'],['我的世界','Minecraft'],['传说之下','Undertale'],
  ['最终幻想','Final Fantasy'],['空洞骑士','Hollow Knight'],['崩坏','Honkai']
];
const keywords=ALIASES.map(group=>group.map(norm));
const gameNames=/原神|光遇|游戏原声|星露谷|塞尔达|马里奥|宝可梦|崩坏|星穹铁道|传说之下|我的世界|最终幻想|空洞骑士|明日方舟|英雄联盟|王者荣耀|绝区零|东方project|genshin|honkai|zelda|mario|pokemon|stardew|minecraft|undertale|finalfantasy|hollowknight|touhou|deltarune|kirby|animalcrossing|kingdomhearts|omori|arknights|leagueoflegends|skycotl/;
const byId=new Map();
const indexed=[];
function add(item){
  const identity=item.source+':'+item.id;
  const existing=byId.get(identity);
  if(existing)Object.assign(existing,item);
  else byId.set(identity,{...item,sourceLabel:LABELS[item.source]});
}

function cleanSkyTitle(path){
  const raw=path.split('/').at(-1).replace(/\.(txt|json)$/i,'');
  const pattern=/_~\{\[#v(\d+)\]}~_/i;
  const version=raw.match(pattern)?.[1],duration=path.match(/^Songs\/!(\d+-\d+)s\//)?.[1];
  const title=raw.replace(pattern,'').replace(/\s+/g,' ').trim()||raw;
  const badge=[duration?duration+' 秒短谱':'SkyStudio 转 MIDI',version?'v'+version:''].filter(Boolean).join(' · ');
  return {title,badge};
}

function catalogEntry(source,[id,size]){
  const base={source,id,size};
  if(catalogs[source].sky){
    const {title,badge}=cleanSkyTitle(id);
    const category=id.includes('/Chinese/')||/\p{Script=Han}/u.test(title)?'cn':'global';
    return {...base,title,badge,category};
  }
  const parts=id.replace(/\.(mxl|xml|musicxml)$/i,'').replaceAll('_',' ').split('/');
  if(source==='musetrainer')return {...base,title:parts[0],badge:'钢琴谱 · MXL',category:'piano'};
  // OpenScore path: composer/collection/song/catalogue number. music21: composer/work[/movement].
  const title=source==='openscore'?[parts.at(-2),parts[0],...parts.slice(1,-2)].filter(s=>s.trim()).join(' · '):parts.join(' · ');
  return {...base,title,badge:source==='openscore'?'艺术歌曲 · 第一声部':'古典乐 · 第一声部',category:'classical',melodyOnly:true};
}

for(const row of [...POP909,...FOLK])add(row);
for(const source of Object.keys(catalogs)){
  for(const entry of snapshot[source]?.files||[])add(catalogEntry(source,entry));
}
for(const row of CURATED_HOT)add(row);
for(const item of byId.values()){
  // Only index the filename, never generic path segments such as Songs/Chinese/.
  const title=norm(item.title),key=norm(item.id.split('/').at(-1).replace(/\.(txt|json|mxl|musicxml|xml)$/i,''));
  const aliases=keywords.filter(group=>group.some(name=>title.includes(name))).flat();
  indexed.push({item,title,key,aliases,game:gameNames.test(title),shortTitle:norm(item.title.split(' · ')[0])});
}

function fetchWithTimeout(url,ms=4800,headers={}){
  // Keep the deadline active while reading the body, not just up to response headers.
  return fetch(url,{signal:AbortSignal.timeout(ms),redirect:'error',headers:{'User-Agent':UA,...headers}});
}

const bitCache=new Map();
const BIT_SIZE=15;
function bitQuery(q){
  // BitMidi treats whitespace as OR. Quoting a phrase switches to an exact phrase
  // search, e.g. "Floral Sea" must not bring in every song containing "Sea".
  const alias=ALIASES.find(group=>group.some(s=>norm(s)===norm(q)))?.at(-1);
  const words=(/\p{Script=Han}/u.test(q)?alias||'':q).replaceAll('"','').trim().split(/\s+/);
  return words.length>1?'"'+words.join(' ')+'"':words[0];
}
async function bitPage(query,page){
  const key=JSON.stringify([query.toLowerCase(),page]);
  const cached=bitCache.get(key);
  if(cached&&cached.expires>Date.now())return cached.promise;
  const promise=(async()=>{
    const url='https://bitmidi.com/api/midi/search?q='+encodeURIComponent(query)+'&page='+page;
    const response=await fetchWithTimeout(url,3200,{Accept:'application/json'});
    if(!response.ok)throw Error('BitMidi '+response.status);
    const {result}=JSON.parse(new TextDecoder().decode(await readBoundedBytes(response)));
    if(!Array.isArray(result?.results))throw Error('BitMidi 数据格式异常');
    const raw=result.results.filter(x=>/^\d{1,10}$/.test(x?.id)).map(x=>({
      source:'bitmidi',sourceLabel:LABELS.bitmidi,id:String(x.id),category:'global',
      title:String(x.name||x.slug||'MIDI').replace(/\.mid$/i,'').replaceAll('_',' ').trim(),
      badge:'多轨 MIDI · 自动提取主旋律',plays:Number(x.plays)||0
    }));
    // The public search API exposes only pageTotal pages, even if total is larger.
    const total=Math.min(Number(result.total)||raw.length,(Number(result.pageTotal)||1)*BIT_SIZE,150);
    const words=query.replaceAll('"','').split(/\s+/).map(norm);
    const unique=new Map(raw.filter(item=>words.every(t=>norm(item.title).includes(t))).map(item=>[item.id,item]));
    const items=[...unique.values()];
    return {items,total,filtered:items.length!==result.results.length};
  })();
  if(bitCache.size>=100)bitCache.delete(bitCache.keys().next().value);
  bitCache.set(key,{promise,expires:Date.now()+300_000});
  try{return await promise}catch(err){bitCache.delete(key);throw err}
}

function matchesCategory({item,game},cat){
  if(cat==='all'||cat===item.category)return true;
  if(cat==='cn')return item.category==='pop';
  if(cat==='game')return game;
  return false;
}
function searchRank({item,title,key,aliases,shortTitle},tokens,needle){
  if(!tokens.every(t=>title.includes(t)||key.includes(t)||aliases.some(a=>a.includes(t))))return -1;
  let score=item.hot||0;
  if(item.badge.includes('秒短谱'))score-=150;
  if(needle){
    if(title===needle||shortTitle===needle)score+=1000;
    else if(title.startsWith(needle))score+=700;
    else if(title.includes(needle))score+=450;
    else if(tokens.every(t=>title.includes(t)))score+=300;
    score+=Math.min(60,Math.round((item.size||0)/2500))-Math.min(60,title.length);
    if(item.source==='pop909')score+=70;
  }
  return 500+score;
}

export async function searchNetSongs(query='',category='all',options={}){
  const q=String(query||'').trim().slice(0,150);
  const cat=['all','cn','pop','global','piano','folk','classical','game'].includes(category)?category:'all';
  const source=Object.hasOwn(LABELS,options.source)?options.source:'all';
  const page=Math.min(100000,Math.max(1,Math.trunc(Number(options.page))||1));
  const pageSize=Math.min(60,Math.max(1,Math.trunc(Number(options.pageSize))||24));
  const offset=(page-1)*pageSize;
  const needle=norm(q),tokens=q.split(/\s+/).map(norm).filter(Boolean);
  const warnings=unavailable.map(k=>LABELS[k]+' 题名索引不可用');
  const counts=Object.fromEntries(Object.keys(LABELS).map(k=>[k,0]));
  // English aliases make game and classical repertoire searchable by Chinese name.
  // Do not send arbitrary Chinese phrases to BitMidi, which has no Chinese index.
  const remoteQuery=bitQuery(q);
  const live=needle&&remoteQuery&&['all','global','game'].includes(cat)&&
    (cat!=='game'||gameNames.test(needle))&&(source==='all'||source==='bitmidi');
  const ranked=[];
  for(const row of indexed){
    if(!matchesCategory(row,cat))continue;
    const score=searchRank(row,tokens,needle);
    if(score<0)continue;
    counts[row.item.source]++;
    if(source==='all'||source===row.item.source)ranked.push({item:row.item,score});
  }
  ranked.sort((a,b)=>b.score-a.score);
  const matches=ranked.map(x=>x.item);
  let total=matches.length,results=matches.slice(offset,offset+pageSize);
  if(live){
    try{
      const first=await bitPage(remoteQuery,0);
      if(first.total){
        // Keep local results in a stable order. Only fetch remote pages visible on this page.
        const local=matches.filter(x=>x.source!=='bitmidi');
        const start=Math.max(0,offset-local.length),end=Math.min(first.total,offset+pageSize-local.length);
        const requests=[];
        for(let i=Math.floor(start/BIT_SIZE);i*BIT_SIZE<end;i++)requests.push(bitPage(remoteQuery,i));
        const pages=await Promise.all(requests);
        const remote=pages.flatMap(p=>p.items).slice(start%BIT_SIZE,start%BIT_SIZE+Math.max(0,end-start));
        if(first.filtered||pages.some(p=>p.filtered)||new Set(remote.map(x=>x.id)).size<remote.length){
          // A provider can return fuzzy matches/duplicates. Inspect the remaining
          // accessible pages only in this case to keep filtered counts accurate.
          const all=await Promise.all(Array.from({length:Math.ceil(first.total/BIT_SIZE)},(_,i)=>bitPage(remoteQuery,i)));
          first.filtered=true;
          const valid=[...new Map(all.flatMap(p=>p.items).map(item=>[item.id,item])).values()];
          counts.bitmidi=valid.length;
          total=local.length+valid.length;
          results=local.concat(valid).slice(offset,offset+pageSize);
        }else{
          counts.bitmidi=first.total;
          total=local.length+first.total;
          results=[...local.slice(offset,offset+pageSize),...remote];
        }
      }
    }catch{
      warnings.push('BitMidi 暂不可用，已保留本地索引结果');
    }
  }
  const sources=Object.entries(LABELS).map(([id,label])=>({id,label,count:counts[id]}));
  return {query:q,category:cat,source,page,pageSize,total,hasMore:offset+pageSize<total,sources,warnings,results,curated:!q};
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
  if(Object.hasOwn(catalogs,source)){
    const entry=byId.get(source+':'+id);
    const {prefix,repo,sky}=catalogs[source];
    if(!entry||entry.source!==source)throw Error('未收录的曲谱编号');
    const revision=snapshot[source]?.sha||'HEAD';
    const path=(prefix+entry.id).split('/').map(encodeURIComponent).join('/');
    const url='https://raw.githubusercontent.com/'+repo+'/'+revision+'/'+path;
    const res=await fetchWithTimeout(url,10000);
    if(!res.ok)throw Error(LABELS[source]+' 曲谱读取失败（'+res.status+'）');
    const bytes=await readBoundedBytes(res);
    const title=entry.title;
    if(sky){
      const {midi,bpm,noteCount}=skySheetToMidi(bytes);
      return {bytes:midi,ext:'mid',mime:'audio/midi',fileName:title+'.mid',title,meta:{bpm,noteCount,source}};
    }
    const zipped=/\.mxl$/i.test(entry.id);
    if(zipped){
      if(bytes.length<16||bytes[0]!==0x50||bytes[1]!==0x4b)throw Error('远程文件不是有效 MXL 压缩谱');
    }else if(!new TextDecoder().decode(bytes.subarray(0,2048)).includes('<score-partwise')){
      throw Error('远程文件不是有效 MusicXML 曲谱');
    }
    const ext=zipped?'mxl':'musicxml',mime=zipped?'application/vnd.recordare.musicxml':'application/xml';
    return {bytes,ext,mime,fileName:title+'.'+ext,title,meta:{source,melodyOnly:!!entry.melodyOnly}};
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
  if(source==='url'){
    let parsed;
    try{parsed=new URL(String(id||'').trim())}catch{throw Error('请输入完整的 https:// 曲谱链接')}
    if(parsed.protocol!=='https:'||isBlockedHost(parsed.hostname))throw Error('仅支持公开 HTTPS 曲谱直链');
    const res=await fetchWithTimeout(parsed.href,8000);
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
