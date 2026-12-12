import {pianoRepertoire} from './library-scores.js';
import {recordingTiles,recordingPath,relativeTimes} from './recording.js';
import {P,RUN_SPEED,WALK_SPEED,SIZE,parseScore} from './model.js';
import {readTilePackage} from './sheetsage.js';
import huahai from './huahai-yue2.js';
import eight from './huahai-eight.js';
import {programVersion} from './eight-audition.js';

// Complete musical examples shown in the user-facing Example Repertoire.
const completeSongExamples=[
 {id:'twinkle',name:'小星星 · 完整变奏母题',category:'classic',tag:'整曲 · 12 小节',description:'C 大调完整三段体 12 小节旋律，首尾再现段自动折返复用同组实体星砖。',bpm:97,compact:true,hand:true,completeExample:true,
  text:['1 1 5 5 | 6 6 5 - | 4 4 3 3 | 2 2 1 -',
        '5 5 4 4 | 3 3 2 - | 5 5 4 4 | 3 3 2 -',
        '1 1 5 5 | 6 6 5 - | 4 4 3 3 | 2 2 1 -'].join(' |\n')},
 {id:'dango-daikazoku',name:'团子大家族 · CLANNAD',category:'anime',aliases:['CLANNAD','だんご大家族','Dango Daikazoku','团子大家族','漫步循环'],tag:'整曲 · 28 小节 · 走路循环',
  description:'按实测走速 1.43 砖/秒编排，副歌、主歌与再现段各自绕方环两圈复用，也可切换跑步方案对比占地。',bpm:85.8,speed:WALK_SPEED,compact:true,hand:true,completeExample:true,
  text:[
    '3/2 2/2 | 5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 3/2 2/2',
    '5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 - - -',
    '2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 2 - | 2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 5 -',
    '2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 2 - | 2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 5 - | 0 0 0 0',
    '3/2 2/2 | 5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 3/2 2/2',
    '5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 -'
  ].join(' |\n')},
 {id:'haruhikage',full:true,name:'春日影',category:'anime',aliases:['MyGO','Haruhikage','BanG Dream'],tag:'整曲 · 136 小节',description:'MyGO!!!!! 版全曲 136 小节编配，支持小节分段试听、双轨和音与二维方形折叠复用。',text:'',completeExample:true},
 {id:'brahms-lullaby',name:'勃拉姆斯摇篮曲',category:'classic',aliases:['Wiegenlied','Brahms Lullaby','摇篮曲','8 note music box'],tag:'整曲 · 16 小节 · 八音盒',
  description:'经典八音盒母曲，全曲 16 小节完整落在 C4–C5 八音内零折叠，默认开启错位拨音与分解和弦。',bpm:82,compact:true,musicBox:true,completeExample:true,
  text:[
    "3/2 3/2 | 5 - 3/2 3/2 | 5 - 3/2 5/2 | 1' 7 -/2 6/2 | 6 5 2/2 3/2",
    "4 2 2/2 3/2 | 4 - 2/2 4/2 | 7/2 6/2 5 7 | 1' - 1/2 1/2",
    "1' - 6/2 4/2 | 5 - 3/2 1/2 | 4 5 6 | 5 - 1/2 1/2",
    "1' - 6/2 4/2 | 5 - 3/2 1/2 | 4 3 2 | 1 - -"
  ].join(' |\n'),
  accompaniment:'0 | C | C | F | C | G7 | G7 | G7 | C | F | C | G7 | C | F | C | G7 | C'},
 {id:'ode-to-joy',name:'欢乐颂 · 贝多芬第九交响曲',category:'classic',aliases:['Ode to Joy','贝多芬欢乐颂','8 note handbell','8 key kalimba'],tag:'整曲 · 16 小节 · 双轨和声',
  description:'完整 16 小节主题与再现段，旋律处于 C4–G4 五度内零改音，配合双轨分解低音。',bpm:108,compact:true,musicBox:true,completeExample:true,
  text:[
    '3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 3 -/2 2/2 2 -',
    '3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 2 -/2 1/2 1 -',
    '2 2 3 1 | 2 3/2 4/2 3 1 | 2 3/2 4/2 3 2 | 1 2 5 -',
    '3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 2 -/2 1/2 1 -'
  ].join(' |\n'),
  accompaniment:'C | G | C | G | C | G | C G | C | G | C | G | C G | C | G | C G | C'},
 {id:'mozart-k545',name:'莫扎特 C 大调奏鸣曲 K.545',category:'classic',aliases:['Mozart K.545','Sonata facile','K545'],tag:'整曲 · 73 小节 · 双手钢琴谱',description:'第一乐章完整双谱表钢琴版，支持上下谱表分轨试听与八音自动适配。',pianoExample:true,compact:true,bpm:132,practiceBpm:72.8,text:'',completeExample:true}
];

// Non-musical geometry / physics regression fixtures kept strictly out of the UI catalog,
// resolvable only via explicit ID / URL query in automated test suites.
const calibrationFixtures=[
 ...[['walk','走路',WALK_SPEED],['run','跑步',RUN_SPEED]].map(([id,label,speed])=>({
   id:'octave-'+id,name:'八音试砖 · '+label,tag:'实录音阶',description:'从粉色 do 到珊瑚红 do，连续八块砖。',
   speed,bpm:speed*60/SIZE,text:"1 2 3 4 | 5 6 7 1' 0"
 })),
 {id:'valley',name:'山谷练习曲',tag:'折线校准',description:'八音直角折线校准。',text:'1 2 3 5 | 6 5 3 2',path:[P(5,6),P(36,6),P(36,18),P(1,18)]},
 {id:'offset-t',name:'错位 T 字 · 半砖连音',tag:'几何验算',description:'半砖错位起音校准。',bpm:291,text:'1 2/2 3 -',path:[P(0,7),P(0,-7)]},
 {id:'pressure-duet',name:'压力板双轨问答',tag:'压板校准',description:'压力板占住与离开校准。',bpm:97,text:'1 0/2 1 0/2 1',accompaniment:'5/2 3 5/2 3 5/2 3/2',
  path:[1,13,4,13,4,12].map(x=>P(x,2)),tiles:[{id:1,pitch:0,x:2,y:2},{id:2,pitch:4,x:2,y:-2},{id:3,pitch:2,x:8,y:0}]},
 {id:'harmony-reuse',name:'双声部折返练习',tag:'折返校准',description:'双声部往返复用校准。',text:'1 2 3 2 | 1 2 3 2',accompaniment:'3 4 5 4 | 3 4 5 4',compact:true},
 {id:'loop-reuse',name:'三音绕圈',tag:'绕圈校准',description:'三音循环复用校准。',text:'1 2 3 | 1 2 3 | 1 2 3',compact:true},
 {id:'two-laps-exit',name:'两圈后向上退出',tag:'出口校准',description:'两圈后直道出口校准。',bpm:97,text:'0*5/12 1 2 3 4 | 1 2 3 4 | 5',
  path:[P(0,0),P(12,0),P(12,12),P(0,12),P(0,0),P(12,0),P(12,12),P(0,12),P(0,0),P(0,-10)],
  tiles:[[6,-2],[10,6],[2,10],[-2,2],[-2,-10]].map(([x,y],i)=>({id:i+1,pitch:i,x,y}))},
 {id:'straight',name:'三音直线',tag:'间距验算',description:'一拍十格间距校准。',text:'1 2 3'},
 {id:'rest',name:'延音与休止',tag:'节奏校准',description:'延音与休止校准。',text:'1 - 0 2'},
 {id:'return',name:'原路折返',tag:'折返校准',description:'单砖折返重响校准。',text:'1 0 1',path:[P(1,2),P(14,2),P(0,2)]},
 {id:'seam',name:'沿接缝双音',tag:'双音校准',description:'接缝同时触发校准。',text:'0 1+3',path:[P(1,4),P(21,4)],tiles:[{id:1,pitch:0,x:12,y:0},{id:2,pitch:2,x:12,y:4}]}
];

export const titleKey=text=>String(text??'').normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'');
export function uniqueWorks(rows){
 const index=new Map(),ids=new Map(),list=[];
 for(const row of rows){
   const keys=[row.workKey,row.id,row.name,...(row.aliases||[])].filter(Boolean).map(titleKey);
   const existing=keys.map(k=>index.get(k)).find(Boolean);
   const kept=existing||{...row,aliases:[...(row.aliases||[])]};
   if(!existing)list.push(kept);else kept.aliases=[...new Set([...kept.aliases,row.name,row.id,...(row.aliases||[])])];
   for(const k of keys)index.set(k,kept);ids.set(row.id,kept);
 }
 return {list,index,ids};
}
const animeIds=new Set(['tori-no-uta','tooi-sora','kioku','laputa','summer','wind','haruhikage','dango-daikazoku']);
const classicIds=new Set(['canon','elise','minuet','mozart-k545','twinkle','brahms-lullaby','ode-to-joy']);
const categorizedRepertoire=pianoRepertoire.map(item=>({
  ...item,
  completeExample:true,
  category:animeIds.has(item.id)?'anime':classicIds.has(item.id)?'classic':'modern'
}));
const library=uniqueWorks([...completeSongExamples,...categorizedRepertoire]);
const fixtureMap=new Map(calibrationFixtures.map(f=>[f.id,f]));
export const examples=library.list;

// An excerpt for comparing the run with the written melody. Keep it out of
// the full-song catalog. The turn adds F4 under the second high C in bar 3.
const flowerSeaRun={
 id:'huahai-run',name:'花海 · 游戏跑砖参考',tag:'副歌选段 · 8 小节',
 description:'按游戏录屏整理。两次起句都保留连续的两个 sol，转弯时在高音 do 下加一次 fa。按谱试听可听到句尾停步的延音。',
 speed:RUN_SPEED,bpm:70,compact:true,
 text:[
   '1/2 2/2 3/2 5*3/8 5*3/2 0*5/8',
   '3/2 2/2 1/2 2*3/8 3*3/2 0*5/8',
   "1/2 2/2 3/2 7/4 1'/4 1'*5/4 0/4 1'/2",
   '7/2 6/2 5/2 6/4 6/2 5*3/2 0/4',
   '1/2 2/2 3/2 5*3/8 5*7/4 0*3/8',
   '3/2 2/2 1/2 2*3/8 1*5/4 0*7/8',
   '1/2 2/2 3/2 5/2 5/2 4/2 4/2 3/2',
   "1' 3/2 2*9/4 0/4"
 ].join(' |\n'),
 accompaniment:'0*4 | 0*4 | 0*2 4*5/4 0*3/4 | 0*4 | 0*4 | 0*4 | 0*4 | 0*4'
};

// The takes are calibration data opened from 原片. Old preset URLs still
// resolve to the same score and settings without adding non-music library cards.
export const recordingTakes=relativeTimes.map((times,i)=>({
 id:'take'+i,take:i,name:'春日影 · 原片第'+['一','二'][i]+'遍',
 text:'3 2 1 2 | 3 4 3 2',times,tiles:recordingTiles,path:recordingPath
}));
export function resolveExample(id){
 if(id==='huahai-program'){
   const pianoDocument=programVersion(readTilePackage(eight),'花海 · 程序版');
   return {id,name:pianoDocument.title,bpm:pianoDocument.bpm,pianoDocument,completeFile:true,compact:true,text:''};
 }
 if(id==='huahai-eight')return {id,name:eight.title,bpm:eight.bpm,pianoDocument:readTilePackage(eight),completeFile:true,compact:true,text:''};
 if(id==='huahai-yue2')return {id,name:huahai.title,bpm:huahai.bpm,pianoDocument:readTilePackage(huahai),completeFile:true,compact:true,text:''};
 if(id===flowerSeaRun.id)return flowerSeaRun;
 const take=recordingTakes.find(e=>e.id===id);if(take)return take;
 if(id==='haruhikage-hand'||id==='haruhikage-duet'){
   const song=examples.find(e=>e.id==='haruhikage');
   return {...song,id,hand:id==='haruhikage-hand',compact:true,thirds:true,substitute:true,bpm:72};
 }
 return library.ids.get(id)||fixtureMap.get(id)||library.index.get(titleKey(id))||examples[0];
}
export function exampleScore(ex,text,bpm){
 const s=parseScore(text);
 if(ex?.times){
   s.notes.forEach((n,i)=>{n.beat=ex.times[i]*bpm/60;n.length=((ex.times[i+1]??(ex.times[i]+.5))-ex.times[i])*bpm/60});
   s.beats=(ex.times.at(-1)+.5)*bpm/60;
 }
 return s;
}
