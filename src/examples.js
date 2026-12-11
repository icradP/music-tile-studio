import {pianoRepertoire} from './library-scores.js';
import {recordingTiles,recordingPath,relativeTimes} from './recording.js';
import {P,WALK_SPEED,parseScore} from './model.js';
const existingExamples=[
 {id:'valley',name:'山谷练习曲',tag:'折线示例',description:'沿两处直角转弯跑完八个音，观察同一旋律如何展开。',text:'1 2 3 5 | 6 5 3 2',path:[P(4,6),P(36,6),P(36,18),P(2,18)]},
 {id:'twinkle',name:'小星星',tag:'童谣 · 12 小节',description:'C 大调单旋律。开头四小节在结尾重现，可以对照两段的踩砖顺序。',bpm:97,compact:true,hand:true,
  text:['1 1 5 5 | 6 6 5 - | 4 4 3 3 | 2 2 1 -',
        '5 5 4 4 | 3 3 2 - | 5 5 4 4 | 3 3 2 -',
        '1 1 5 5 | 6 6 5 - | 4 4 3 3 | 2 2 1 -'].join(' |\n')},
 {id:'dango-daikazoku',name:'团子大家族 · CLANNAD',aliases:['CLANNAD','だんご大家族','Dango Daikazoku','团子大家族','漫步循环'],tag:'走路循环 · 多环复用',
  description:'按实测走速 1.43 砖/秒编排，副歌与主歌各自绕方环两圈复用，也可切回跑步方案对比占地。',bpm:85.8,speed:WALK_SPEED,compact:true,hand:true,
  text:[
    '3/2 2/2 | 5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 3/2 2/2',
    '5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 - - -',
    '2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 2 - | 2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 5 -',
    '2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 2 - | 2/2 3/2 5/2 6/2 6 6 | 5/2 6/2 5/2 3/2 5 - | 0 0 0 0',
    '3/2 2/2 | 5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 3/2 2/2',
    '5 5 6 6 | 7 5 2 3/2 2/2 | 5 5 6 6 | 7 6 5 -'
  ].join(' |\n')},
 {id:'brahms-lullaby',name:'勃拉姆斯摇篮曲 · 八音盒原域',aliases:['Wiegenlied','Brahms Lullaby','摇篮曲','8 note music box'],tag:'八音盒原域 · C4–C5',
  description:'经典八音盒母曲，全曲 16 小节恰好完整落在 C4–C5 八音内零折叠，默认开启八音盒错位拨音与分解和弦。',bpm:82,compact:true,musicBox:true,
  text:[
    "3/2 3/2 | 5 - 3/2 3/2 | 5 - 3/2 5/2 | 1' 7 -/2 6/2 | 6 5 2/2 3/2",
    "4 2 2/2 3/2 | 4 - 2/2 4/2 | 7/2 6/2 5 7 | 1' - 1/2 1/2",
    "1' - 6/2 4/2 | 5 - 3/2 1/2 | 4 5 6 | 5 - 1/2 1/2",
    "1' - 6/2 4/2 | 5 - 3/2 1/2 | 4 3 2 | 1 - -"
  ].join(' |\n'),
  accompaniment:'0 | C | C | F | C | G7 | G7 | G7 | C | F | C | G7 | C | F | C | G7 | C'},
 {id:'ode-to-joy',name:'欢乐颂 · 八音手铃原域',aliases:['Ode to Joy','贝多芬欢乐颂','8 note handbell','8 key kalimba'],tag:'八音手铃 · C4–G4',
  description:'8 音手铃与 8 键卡林巴标准曲目，16 小节旋律天然处于 C4–G4 五度内零改音，配合八音盒分解低音。',bpm:108,compact:true,musicBox:true,
  text:[
    '3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 3 -/2 2/2 2 -',
    '3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 2 -/2 1/2 1 -',
    '2 2 3 1 | 2 3/2 4/2 3 1 | 2 3/2 4/2 3 2 | 1 2 5 -',
    '3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 2 -/2 1/2 1 -'
  ].join(' |\n'),
  accompaniment:'C | G | C | G | C | G | C G | C | G | C | G | C G | C | G | C G | C'},
 {id:'offset-t',name:'错位 T 字 · 半砖连音',tag:'几何验算 · 直跑 W',description:'根据同一条向上直道自动求三个砖位。先走 1 砖，再按半砖（2 小格）对半错位起音，可同时压住三块。',bpm:291,
  text:'1 2/2 3 -',path:[P(0,8),P(0,-6)]},
 {id:'pressure-duet',name:'压力板双轨问答',tag:'压住 · 离开 · 再踩',description:'沿一条短直道来回跑。Do 与 Sol 同响，Mi 错开半拍进入。转身时仍压住的砖不会再响。',bpm:97,
  text:'1 0/2 1 0/2 1',accompaniment:'5/2 3 5/2 3 5/2 3/2',
  path:[0,13,4,13,4,12].map(x=>P(x,2)),
  tiles:[{id:1,pitch:0,x:2,y:2},{id:2,pitch:4,x:2,y:-2},{id:3,pitch:2,x:8,y:0}]},
 {id:'mozart-k545',name:'莫扎特 K.545 · 双手钢琴谱',tag:'原谱双轨 · 分解和弦',description:'第一乐章开头五小节，可分听上下谱表。默认试听第 1–2 小节。',pianoExample:true,compact:true,bpm:132,practiceBpm:72.8,text:''},
 {id:'harmony-reuse',name:'双声部折返练习',tag:'和音 · 省砖',description:'两条声部同时起音。沿接缝往返，让相同的六块砖再次发声。',text:'1 2 3 2 | 1 2 3 2',accompaniment:'3 4 5 4 | 3 4 5 4',compact:true},
 {id:'loop-reuse',name:'三音绕圈',tag:'路段复用',description:'重复三遍同一乐句，对比绕圈与直线的砖数和占地。',text:'1 2 3 | 1 2 3 | 1 2 3',compact:true},
 {id:'two-laps-exit',name:'两圈后向上退出',tag:'路口复用',description:'查看两次返回同一路口的跑法。第二次保持 W，最后一段连续跑 22 格。',bpm:97,text:'0/3 1 2 3 4 | 1 2 3 4 | 5',
  path:[P(0,0),P(12,0),P(12,12),P(0,12),P(0,0),P(12,0),P(12,12),P(0,12),P(0,0),P(0,-10)],
  tiles:[[6,-2],[10,6],[2,10],[-2,2],[-2,-10]].map(([x,y],i)=>({id:i+1,pitch:i,x,y}))},
 {id:'straight',name:'三音直线',tag:'间距验算',description:'一拍 10 格，两块砖之间正好空出 6 格。',text:'1 2 3'},
 {id:'rest',name:'延音与休止',tag:'节奏练习',description:'第二次起音在第 3 拍之后，中间不放新砖。',text:'1 - 0 2'},
 {id:'return',name:'原路折返',tag:'复用测试',description:'离开第一块砖后折返，预计同一块砖触发两次。',text:'1 0 1',path:[P(0,2),P(12,2),P(0,2)]},
 {id:'seam',name:'沿接缝双音',tag:'同时触发',description:'中心沿接缝跑，4×4 身体各压入两格，两块砖同时发声。',text:'0 1+3',path:[P(0,4),P(20,4)],tiles:[{id:1,pitch:0,x:12,y:0},{id:2,pitch:2,x:12,y:4}]},
 {id:'haruhikage',full:true,name:'春日影',tag:'全曲 · 136 小节',description:'MyGO!!!!! 版全曲主旋律，可分段试听、调整和音和路线。',text:''}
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
const library=uniqueWorks([...existingExamples,...pianoRepertoire]);
export const examples=library.list;

// The takes are calibration data opened from 原片. Old preset URLs still
// resolve to the same score and settings without adding more library cards.
export const recordingTakes=relativeTimes.map((times,i)=>({
 id:'take'+i,take:i,name:'春日影 · 原片第'+['一','二'][i]+'遍',
 text:'3 2 1 2 | 3 4 3 2',times,tiles:recordingTiles,path:recordingPath
}));
export function resolveExample(id){
 const take=recordingTakes.find(e=>e.id===id);if(take)return take;
 if(id==='haruhikage-hand'||id==='haruhikage-duet'){
   const song=examples.find(e=>e.id==='haruhikage');
   return {...song,id,hand:id==='haruhikage-hand',compact:true,thirds:true,substitute:true,bpm:72};
 }
 return library.ids.get(id)||library.index.get(titleKey(id))||examples[0];
}
export function exampleScore(ex,text,bpm){
 const s=parseScore(text);
 if(ex?.times){
   s.notes.forEach((n,i)=>{n.beat=ex.times[i]*bpm/60;n.length=((ex.times[i+1]??(ex.times[i]+.5))-ex.times[i])*bpm/60});
   s.beats=(ex.times.at(-1)+.5)*bpm/60;
 }
 return s;
}
