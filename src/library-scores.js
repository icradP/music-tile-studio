// Short practice quotations. Each row is a source staff's own onset and length
// in quarter-note beats. A tie is one note and may cross a measure boundary.
import {longPassages} from './long-passages.js';
import {classicalBars} from './classical-bars.js';
import {featuredPassages} from './featured-passages.js';
const seq=(pitches,durations,start=0)=>{let at=start;return pitches.map((p,i)=>{const d=Array.isArray(durations)?durations[i]:durations,o=[at,p,d];at+=d;return o}).filter(n=>n[1]!==null)};
const short={
 // Everyone Piano, numbered and staff previews, source edition ids below.
 laputa:[
   ['弱起',1,seq([69,71],.5),[]],
   ['1',4,seq([72,71,72,76],[1.5,.5,1,1]),seq([57,60,64],[.5,.5,3])],
   ['2',4,seq([71,64],[3,1]),seq([52,55,59],[.5,.5,3])]
 ],
 summer:[
   ['5',4,seq([76,74,74,null,69,74,76,78],[.5,.25,1.25,1,.25,.25,.25,.25]),seq([47,54,59,54,43,50,55,50],.5)]
 ],
 childhood:[
   ['1',5,seq([74,71,67,74,71,67,74,71,67,74],.5),seq([55,62,59,55,59,62,59],[.5,.5,2,.5,.5,.5,.5])]
 ],
 wind:[
   ['2',4,seq([84,82,79,82],1),seq([67,74,79,74,74,79,74],[.5,.5,.5,1,.5,.5,.5])],
   ['3',4,[[0,82,1],[0,86,1],[1,82,1],[1,89,1],[2,84,1],[3,82,.5],[3.5,84,.5]],seq([63,70,75,65,72,77],[.5,.5,1,.5,.5,1])]
 ],
 river:[
   ['1',4,seq([81,80,81,80,81,76,81,74],[.5,.5,.5,.5,.5,.5,.5,3]),seq([54,61,66,50,57,64],[.5,.5,1,.5,.5,4])],
   ['2',3,seq([69,73],.25,2.5),[]]
 ],
 kiss:[
   ['2',4,seq([74,76,76,null,72,74,76],[.5,.5,2,.25,.25,.25,.25]),seq([48,55,60,62,64],.5)]
 ]
};
const bars={...longPassages(short,seq),...classicalBars,...featuredPassages()};
const muse='https://musetrainer.github.io/library/scores/';
const preview=id=>'https://www.everyonepiano.cn/Number-'+id+'-1.html';
// Id, title, credits, edition, public reference, default excerpt, tile-only
// transposition, notated quarter-note tempo (null = not specified), practice BPM, aliases.
const specs=[
 ['canon','卡农','约翰·帕赫贝尔','D 大调卡农 · 钢琴双谱表',muse+'Canon_in_D.mxl',[10,29],-2,100,97,['Canon in D','D大调卡农','帕赫贝尔卡农']],
 ['elise','致爱丽丝','路德维希·范·贝多芬','WoO 59 · 含弱起至第 32 小节',muse+'Fur_Elise.mxl',[1,33],0,72,97,['Für Elise','Fur Elise','献给爱丽丝']],
 ['minuet','小步舞曲','克里斯蒂安·佩措尔德','G 大调 · BWV Anh. 114',muse+'Bach_Minuet_in_G_Major_BWV_Anh._114.mxl',[1,16],-7,126,97,['Minuet in G','G大调小步舞曲','BWV Anh. 114']],
 ['laputa','天空之城','久石让','《君をのせて》· Lingkon 简易双手谱',preview(1596),[1,13],0,96,96,['Castle in the Sky','君をのせて','伴随着你']],
 ['summer','菊次郎的夏天','久石让','《Summer》· EOP 双手谱',preview(6),[1,10],-2,90,72.8,['Summer','Kikujiro Summer','菊次郎之夏']],
 ['mariage','梦中的婚礼','保罗·德·塞内维尔','《Mariage d’amour》· MuseTrainer 双手钢琴版',muse+'Mariage_dAmour.mxl',[1,8],2,90,72.8,["Mariage d’amour","Mariage d'amour",'Dream Wedding']],
 ['childhood','童年的回忆','理查德·克莱德曼演奏版','《Souvenirs d’enfance》· EOP 10/8 教学谱',preview(1498),[1,8],-7,100,97,["Souvenirs d'enfance",'Childhood Memory','爱的纪念','爱的克里斯汀']],
 ['wind','风居住的街道','矶村由纪子','《風の住む街》· 双手钢琴编配',preview(8664),[1,8],2,96,96,['風の住む街','Kaze no Sumu Machi']],
 ['river','River Flows in You','李闰珉 Yiruma','《你的心河》· EOP A 调双手谱',preview(75),[1,8],3,66,66,['你的心河','River Flows In You']],
 ['kiss','Kiss the Rain','李闰珉 Yiruma','《雨的印记》· EOP C 调双手谱',preview(2),[1,8],0,75,72.8,['雨的印记','雨的印迹','Kiss The Rain']],
 ['tori-no-uta','鸟之诗','折户伸治','《鳥の詩》· AIR 主题曲完整双谱表钢琴版',preview(17609),[10,21],-2,120,96,['鳥の詩','Tori no Uta','AIR','折戸伸治','Lia']],
 ['tooi-sora','遠い空へ','三轮学 · Bruno Wen-li','《缘之空》OST · 完整双谱表钢琴版',preview(1784),[1,16],-2,92,92,['飞向遥远的天空','远空','远い空へ','Tooi Sora e','Toui Sora He','缘之空 遠い空へ']],
 ['kioku','記憶','三轮学','《Old Memory》· EOP 双页完整双手谱',preview(2110),[10,17],-2,86,86,['Old Memory','记忆','ヨスガノソラ 記憶','Yosuga no Sora Old Memory','Manabu Miwa','Manack']],
 ['juebieshu','诀别书','邓垚','《诀别书》· 乐音音 EOP F 调完整双手谱',preview(16458),[23,30],-5,68,68,['邓垚 诀别书','Farewell Book','Farewell Letter']],
 ['luvsic','Luv(sic) pt2','Nujabes · Shing02','《Luv(sic) Part 2》· Haruka Nakamura Acoustica 完整双声部编配','https://flat.io/score/61c4f0027b636a0013e0cb03-luv-sic-pt2-acoustica',[9,21],-2,93,72.8,['Luv(sic)','Luv(sic) Part 2','Luv sic','Luvsic','lusic','Nujabes Luv(sic)']]
];

function documentFor(id,title,tempo,transpose){
 let beat=0;const measures=[],notes=[];
 for(const [i,[label,len,upper,lower]] of bars[id].entries()){
   measures.push({bar:i+1,label,beat,end:beat+len});
   for(const [hand,part] of [upper,lower].entries())for(const [offset,midi,length] of part){
     notes.push({hand,bar:i,label,voice:String(hand+1),midi,offset,beat:beat+offset,length});
   }
   beat+=len;
 }
 notes.sort((a,b)=>a.beat-b.beat||a.hand-b.hand||a.midi-b.midi);
 return {title,bpm:tempo,notes,measures,beats:beat,tileTranspose:transpose,warnings:[]};
}
export const pianoRepertoire=specs.map(([id,name,credit,edition,source,window,shift,tempo,bpm,aliases])=>{
 const pianoDocument=documentFor(id,name,tempo,shift),labels=window.map(n=>pianoDocument.measures[n-1].label);
 const passage=(labels[0]==='弱起'||labels[0]==='0')?'弱起至第 '+labels[1]+' 小节':labels[0]===labels[1]?'第 '+labels[0]+' 小节':'第 '+labels[0]+'–'+labels[1]+' 小节';
 pianoDocument.provenance={work:id,title:name,credit,edition,url:source};
 const seconds=(pianoDocument.measures[window[1]-1].end-pianoDocument.measures[window[0]-1].beat)*60/(tempo||bpm);
 const practiceWindow={canon:[5,8],elise:[10,14],minuet:[1,4],laputa:[1,7],summer:[1,4],mariage:[1,2],childhood:[1,4],wind:[4,8],river:[1,4],kiss:[1,3],'tori-no-uta':[11,14],'tooi-sora':[11,14],kioku:[1,4],juebieshu:[23,26],luvsic:[1,4]}[id];
 const completeBuiltin=['tori-no-uta','tooi-sora','kioku','juebieshu','luvsic'].includes(id);
 return {id,name,credit,edition,source,window,practiceWindow,completeBuiltin,passage,compact:true,bpm:tempo||bpm,practiceBpm:bpm,aliases,pianoDocument,workKey:id,text:'',tag:'双手谱 · '+passage+' · '+Math.round(seconds)+' 秒',
   description:credit+' · '+edition+(id==='elise'?'。长段保留原谱半音，跑砖练习从第 9 小节起。':'')};
});
