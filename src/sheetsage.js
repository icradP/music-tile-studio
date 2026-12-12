import {tileMidi,RUN_SPEED,WALK_SPEED} from './model-core.js';
import {chooseTileKey,projectNoteSequence} from './score-fit.js';
import {isLocalStudio,studioURL} from './studio-access.js';
import {readNumberedFile, writeNumberedFile} from './track-conversion.js';

const invalid = msg => {throw Error('星砖包' + msg)};
const positive = v => Number.isFinite(v) && v > 0;

// Unprojected studio scores and game-ready tile packages are separate formats.
// In particular, measure positions come from the score, not the first/last note.
export function readStudioScore(data){
  const fail=msg=>{throw Error('原谱'+msg)};
  if(data?.schema!=='studio-score/v1')fail('格式不匹配，请选择 .score.json。');
  const {bpm}=data;
  if(!positive(bpm)||bpm<20||bpm>400)fail('速度应为 20–400 BPM。');
  if(!Array.isArray(data.measures)||!data.measures.length||data.measures.length>2048||
    !Array.isArray(data.notes)||!data.notes.length||data.notes.length>30000)fail('需要 1–2048 个小节和 1–30000 个音符。');
  const caption=(v,fallback)=>typeof v==='string'&&v.trim()?v.trim().replace(/[\r\n]/g,' ').slice(0,150):fallback;
  const title=caption(data.title,'原谱');
  const labels=['主旋律','伴奏'].map((s,i)=>caption(data.labels?.[i],s));
  let beats=0;
  const measures=data.measures.map((m,i)=>{
    if(m?.bar!==i+1||!Number.isFinite(m.beat)||Math.abs(m.beat-beats)>1e-7||
       !positive(m.end)||m.end<=m.beat||m.end-m.beat>64)fail('第 '+(i+1)+' 小节时间或编号不连续。');
    beats=m.end;
    return {bar:m.bar,label:caption(m.label,String(m.bar)),beat:m.beat,end:m.end};
  });
  const notes=data.notes.map(n=>{
    if(!Number.isInteger(n?.midi)||n.midi<0||n.midi>127||![0,1].includes(n.hand))fail('音高应为 MIDI 0–127，声部应为 0 或 1。');
    const {midi,hand,beat,length}=n;
    if(!Number.isFinite(beat)||beat<0||beat>=beats||!positive(length)||beat+length>beats+1e-7)fail('音符时间越界。');
    return {midi,hand,beat,length};
  }).sort((a,b)=>a.beat-b.beat||a.hand-b.hand);
  let bar=0;
  for(const n of notes){
    while(bar+1<measures.length&&n.beat>=measures[bar+1].beat)bar++;
    Object.assign(n,{bar,label:measures[bar].label,offset:n.beat-measures[bar].beat,voice:String(n.hand+1)});
  }
  return {format:'studio-score',title,bpm,beats,labels,measures,notes,warnings:[]};
}

export function writeStudioScore({title,bpm,labels,measures,notes}){
  return {schema:'studio-score/v1',title,bpm,labels:[...labels],
    measures:measures.map(({bar,label,beat,end})=>({bar,label,beat,end})),
    notes:notes.map(({midi,beat,length,hand})=>({midi,beat,length,hand}))};
}

export function readTilePackage(data) {
  if(data?.schema !== 'star-tile-bridge/v1') invalid('格式不匹配，请选择抄谱屋导出的 .tile.json。');
  const {start_bar:first,end_bar:last,bpm}=data;
  const count=last-first+1;
  if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||count<1||count>2048||
     !positive(bpm)||bpm<20||bpm>400) invalid('速度或小节范围无效。');
  const title=String(data.title||'抄谱屋').replace(/[\r\n]/g,' ').slice(0,150);
  let measures,notes;
  if(Array.isArray(data.bars)&&Array.isArray(data.notes)){
    if(data.bars.length!==count||data.notes.length>30000) invalid('小节数量不符或乐谱过大。');
    let cursor=0;
    measures=data.bars.map(({start_beat:beat,end_beat:end},i)=>{
      if(!Number.isFinite(beat)||Math.abs(beat-cursor)>1e-4||!positive(end-beat)||end-beat>64) invalid('小节时间不连续。');
      cursor=end;
      return {bar:i+1,label:String(first+i),beat,end};
    });
    notes=data.notes.map(({beat,length,hand,midi})=>({beat,length,hand,midi}));
  }else{
    // Older exports omit bar lines at each four-measure line break.
    const track=raw=>String(raw||'').trim().replace(/\s*\|?\r?\n\s*/g,' | ');
    const text=writeNumberedFile(title,bpm,track(data.jianpu_melody),track(data.accompaniment_jianpu));
    const old=readNumberedFile(text);
    if(old.measures.length!==count) invalid('旧版简谱可能被截断，请在抄谱屋重新导出。');
    measures=old.measures.map((m,i)=>({...m,label:String(first+i)}));
    notes=old.notes;
  }
  if(!notes.length) invalid('没有音符，请更换选段。');
  const beats=measures.at(-1).end;
  for(const n of notes){
    if(!tileMidi.includes(n.midi)||![0,1].includes(n.hand)) invalid('仅支持两轨 C4 至 C5 的八个自然音。');
    if(!Number.isFinite(n.beat)||n.beat<0||n.beat>=beats||!positive(n.length)||n.beat+n.length>beats+1e-4)
      invalid('音符时间越界。');
  }
  notes.sort((a,b)=>a.beat-b.beat||a.hand-b.hand||a.midi-b.midi);
  let bar=0;
  for(const n of notes){
    while(bar+1<count&&n.beat>=measures[bar].end-1e-7)bar++;
    Object.assign(n,{bar,label:measures[bar].label,offset:n.beat-measures[bar].beat,voice:String(n.hand+1)});
  }
  const labels=['主旋律','伴奏'];
  const provenance={derivedFrom:title,first,last,style:String(data.style||''),meter:String(data.meter||'')};
  if(data.source?.mode==='constrained-abc'&&data.source?.model==='YuE2ForCausalLM'){
    const {originalMidi,choicePoints}=data.source;
    if(!Array.isArray(originalMidi)||originalMidi.length!==notes.length||
       !originalMidi.every(n=>Number.isInteger(n)&&n>=0&&n<=127)||
       !Number.isInteger(choicePoints)||choicePoints<0||choicePoints>notes.length||
       notes.some((n,i)=>n.hand!==0||i>0&&n.beat<=notes[i-1].beat))invalid('原谱与八音选音记录不一致。');
    provenance.yue2={originalMidi,choicePoints};
  }
  const gait=data.tile_info?.gait;
  const info=data.tile_info;
  if(Number.isInteger(info?.shift)){
    const review=info.protection;
    if(info.mode==='browser'){
      provenance.transposeMode='browser';
      provenance.transposeSummary='浏览器八音 · '+notes.length+' 音 · '+
        (info.sections>1?'分段选调 '+info.sections+' 段':'整体 '+(info.shift>0?'+':'')+info.shift+' 半音');
    }else if(review?.status==='interval'){
      provenance.transposeMode='interval';
      provenance.transposeSummary='整体 '+(info.shift>0?'+':'')+info.shift+' 半音 · 原音程 '+review.intervals+'/'+review.edges+
        (info.motifs?' · 重复动机一致 '+info.consistent+'/'+info.motifs:'')+
        ' · 直接保留 '+review.literal+' 句，整句移八度 '+review.moved+' 句 · '+
        (review.reviewed?'YuE2 处理 '+review.reviewed+' 个候选音，实际调整 '+review.changes.length+' 音':'无需调用 YuE2')+
        ' · '+info.after.reversed+' 处反向，'+info.after.flattened+' 处转同音';
    }else if(review?.status==='down'&&Array.isArray(review.flattened)){
      const bars=[...new Set(review.flattened.map(n=>n.bar+first-1))];
      provenance.transposeSummary='YuE2 比较 '+review.alternatives.length+' 版 · 降 '+Math.abs(info.shift)+' 半音 · '+
        '保轮廓版 '+(review.reviewed-review.strict_outside)+'/'+review.reviewed+' 音在 C4–C5 · '+
        '八音砖版 '+info.after.reversed+' 处反向，'+review.flattened.length+' 处转同音'+
        (bars.length?'（第 '+bars.join('、')+' 小节）':'');
    }else provenance.transposeSummary='整体 '+(info.shift>0?'+':'')+info.shift+' 半音 · '+
      (review?.status==='exact'?'主旋律未逐音改写':review?.status==='reviewed'?
        'YuE2 复核 '+review.reviewed+' 处，采纳 '+(review.changes?.length||0)+' 处':
        review?.status==='no_conflicts'?'无需调用 YuE2':'程序编配');
  }
  const tileSpeed=gait==='walk'?WALK_SPEED:gait==='run'?RUN_SPEED:null;
  return {title,bpm,beats,notes,measures,labels,warnings:[],format:'star-tile',provenance,tileSpeed,
    autoStops:data.tile_info?.auto_stops===true};
}

// Use pre-projection pitches: neither the visible eight-key preview nor
// the time-adjusted brick route is an authoritative source for transposition.
export function tileSelection({part,clip,trimStart,trimEnd,bpm,leadHand='auto'}){
  const from=trimStart*bpm/60,to=trimEnd*bpm/60;
  if(!Number.isFinite(to-from)||to<=from)throw Error('请先选一段有效的音乐。');
  const raw=part?part.source:clip.notes.map(n=>({
    midi:n.midi,hand:n.hand,beat:n.startSec*bpm/60,length:n.durSec*bpm/60
  }));
  const notes=[];
  for(const n of raw){
    const beat=Math.max(n.beat,from),end=Math.min(n.beat+n.length,to);
    if(end-beat>1e-5)notes.push({midi:n.midi,hand:n.hand===1?1:0,beat:beat-from,length:end-beat});
  }
  if(!notes.length)throw Error('选段没有音符，请先导入乐谱或完成音频识别。');
  if(leadHand!=='auto'){
    if(!notes.some(n=>n.hand===Number(leadHand)))throw Error('所选主轨没有音符，请切换「旋律来源」。');
    if(leadHand==='1')for(const n of notes)n.hand=1-n.hand;
  }
  const measures=[];
  if(part){
    for(const m of part.measures){
      const beat=Math.max(m.beat,from),end=Math.min(m.end,to);
      if(end-beat>1e-6)measures.push({beat:beat-from,end:end-from});
    }
  }else{
    for(let beat=0;beat<to-from-1e-6&&measures.length<=2048;beat+=4)
      measures.push({beat,end:Math.min(beat+4,to-from)});
  }
  if(notes.length>30000||measures.length>2048)throw Error('乐谱过长，请分段移调。');
  return {bpm,notes,measures};
}

// Keep the original beat positions and both hands, including rests and ties. Going
// through the short numbered-text editor here would truncate longer recordings.
function browserTilePackage({notes,measures,title,bpm,gait}){
  if(!notes?.length||!measures?.length)throw Error('请先选取包含旋律的片段。');
  const ordered=notes.map(n=>({...n})).sort((a,b)=>a.beat-b.beat);
  let bar=0;
  for(const n of ordered){
    while(bar+1<measures.length&&n.beat>=measures[bar].end-1e-7)bar++;
    n.bar=bar;
  }
  const exact=ordered.every(n=>tileMidi.includes(n.midi));
  const key=exact?{shift:0}:chooseTileKey(ordered,0,null,{measures,mode:'playable'});
  if(!exact){
    const {items}=projectNoteSequence(ordered,key,true);
    for(const [i,n] of ordered.entries())n.midi=tileMidi[items[i].pitch];
  }
  return {
    schema:'star-tile-bridge/v1',style:'star_tile',title,bpm,start_bar:1,end_bar:measures.length,
    bars:measures.map(m=>({start_beat:m.beat,end_beat:m.end})),
    notes:ordered.map(({beat,length,hand,midi})=>({beat,length,hand,midi})),
    tile_info:{mode:'browser',shift:key.shift,sections:key.sections?.length||1,gait,auto_stops:true}
  };
}

export async function transposeSelection(payload){
  if(payload.tile_mode==='browser'){
    const data=browserTilePackage(payload),doc=readTilePackage(data);
    const file=new File([JSON.stringify(data)],doc.title+' · 浏览器八音.tile.json',{type:'application/json'});
    return {doc,file};
  }
  if(!isLocalStudio)throw Error('请使用浏览器自动选调。');
  const res=await fetch(studioURL('/api/tiles/transpose'),{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
    signal:AbortSignal.timeout(330000)
  });
  const data=await res.json();
  if(!res.ok)throw Error(typeof data.detail==='string'?data.detail:'移调失败，请检查音符和小节范围。');
  const doc=readTilePackage(data);
  const name=doc.title+' · '+(payload.tile_mode==='interval'?'音程优先':payload.tile_mode==='yue2_down'?'YuE2 降调':payload.tile_mode==='yue2'?'YuE2 复核':payload.tile_mode==='classic'?'原程序':'通用八音')+'.tile.json';
  return {doc,midi:data.melody_midi,file:new File([JSON.stringify(data)],name,{type:'application/json'})};
}

export async function fetchSheet(query) {
  if(!isLocalStudio)throw Error('请直接导入本地 .tile.json 文件。');
  const job=query.get('sheet');
  if(!/^[0-9a-f]{12}$/.test(job)) throw Error('抄谱任务编号无效。');
  const url=new URL(studioURL('/api/jobs/'+job+'/tile-payload'));
  for(const key of ['style','start_bar','end_bar','melody_source','transpose','bpm','gait','tile_mode']){
    if(query.has(key))url.searchParams.set(key,query.get(key));
  }
  const res=await fetch(url,{signal:AbortSignal.timeout(15000),cache:'no-store'});
  if(!res.ok)throw Error('请确认抄谱任务存在，或重新选择小节。');
  const data=await res.json();
  const doc=readTilePackage(data);
  const gait=doc.tileSpeed===WALK_SPEED?' · 走路':doc.tileSpeed===RUN_SPEED?' · 跑步':'';
  const name=doc.title+' · 第'+data.start_bar+'–'+data.end_bar+'小节'+gait+'.tile.json';
  return {doc,file:new File([JSON.stringify(data)],name,{type:'application/json'})};
}
