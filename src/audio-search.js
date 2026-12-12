// Only the local studio handles user audio. Do not proxy arbitrary origins through the editor.
import {studioURL} from './studio-access.js';
const jobs='/api/pipeline/tiles';
const lastTask='music-tile.audio-job.v1';
export const presets={
  musicbox:'instrumental, solo mechanical music box, delicate plucked steel comb, clear single-note lead, original melodic contour and phrasing, even pulse, short ringing tails, no drums, no vocals',
  eight:'instrumental, eight-note toy glockenspiel, one octave C major, C4 D4 E4 F4 G4 A4 B4 C5, single-note melody, preserve the melodic contour and rhythm, natural pauses, no accompaniment, no vocals',
  bells:'instrumental, eight tuned handbells, gentle wind chime timbre, one clear pitched bell at a time, familiar melodic phrasing, soft attacks, short decay, sparse texture, no drums, no vocals',
  chip:'instrumental, retro 8-bit chiptune, monophonic square wave lead, clean short notes, preserve the main melody and rhythm, steady pulse, minimal arrangement, no arpeggios, no vocals',
  piano:'instrumental, intimate lyrical piano, warm acoustic bass, delicate strings, clear lead melody',
  strings:'instrumental, cinematic string ensemble, expressive solo violin, orchestral swells, clear lead melody',
  electro:'instrumental, energetic electronic dance, punchy four-on-the-floor drums, bright synth lead, driving bass',
  folk:'instrumental, Chinese traditional music, bamboo flute lead, guzheng, pipa, subtle percussion',
  custom:''
};

export function pipelineForm({file,material,title,mode,gait,prompt}){
  if(!!file===!!material)throw Error('请选一份本地音频或已下载的素材。');
  if(!['instrumental','direct'].includes(mode)||(mode==='direct'&&!['walk','run'].includes(gait)))throw Error('编配设置无效。');
  const form=new FormData();
  if(file&&(!file.size||file.size>64*1024*1024))throw Error('请选择非空且不超过 64 MB 的音频文件。');
  if(file)form.set('file',file);
  else form.set('material_key',material);
  form.set('title',title.trim().slice(0,100));
  form.set('mode',mode);
  if(mode==='instrumental'){
    if(!prompt?.trim())throw Error('请先填写器乐提示词。');
    form.set('output','original');
    form.set('style_prompt',prompt.trim());
  }else form.set('gait',gait);
  return form;
}

export function taskPath(task,action=''){
  if(!/^[a-f0-9]{12}$/.test(task.id)||!['','result','original','audio','fallback'].includes(action))throw Error('本机任务编号无效。');
  if(action==='fallback'){
    if(!/^[a-f0-9]{12}$/.test(task.source_job_id))throw Error('未找到原谱。');
    return '/api/jobs/'+task.source_job_id+'/tile-payload?style=star_tile&tile_mode=protect&gait='+(task.gait==='walk'?'walk':'run');
  }
  return jobs+'/'+task.id+(action?'/'+action:'');
}

// Older instrumental jobs saved an adapted /result. Retrieve their final transcription instead.
export function importAction(task){
  if(task.status==='done'){
    if(task.output==='original')return 'result';
    return task.mode==='instrumental'?'original':'result';
  }
  return task.status==='error'&&task.mode==='direct'&&task.source_job_id?'fallback':null;
}

async function api(path,options={},timeout=15000){
  let res;
  try{
    res=await fetch(studioURL(path),{cache:'no-store',signal:AbortSignal.timeout(timeout),...options});
  }catch(err){
    throw Error(err.name==='TimeoutError'?'本机服务响应超时，请稍后再试。':'音频服务未连接，可从模型管理安装或启动。');
  }
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data){
    const detail=data?.detail||data?.error;
    const msg=Array.isArray(detail)?detail[0]?.msg:detail;
    throw Object.assign(Error(msg||'本机服务异常（'+res.status+'）'),{status:res.status});
  }
  return data;
}
const materialPost=(path,body)=>api('/api/materials/'+path,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
},180000);
const songName=s=>[s.title,s.artist].filter(Boolean).join(' · ');

export function initAudioSearch(onImport,onBasic){
  const $=id=>document.getElementById(id);
  const library=$('audio-library'),source=$('song-source'),file=$('audio-file'),player=$('audio-player');
  const mode=$('audio-mode'),prompt=$('audio-prompt'),start=$('audio-start'),submit=$('song-submit');
  const msg=$('task-message'),apply=$('task-import'),retry=$('task-retry'),preview=$('task-audio');
  const downloads=$('task-downloads'),scoreLink=$('task-score-link'),audioLink=$('task-audio-link');
  const query=$('song-query'),matches=$('song-results'),notice=$('song-message');
  let health={},materials=[],blob='',task=null,visible=false,working=false,searching=false,timer,checking=0;
  const running=()=>task&&['queued','running'].includes(task.status);
  const chosen=()=>materials.find(s=>s.key===library.value);
  function sync(){
    const render=mode.value==='instrumental';
    $('audio-style').hidden=!render;
    $('audio-gait-label').hidden=render;
    $('audio-chain').textContent=render?'原曲 → SheetSage2 扒谱 → YuE2 器乐编曲 → SheetSage2 回扒':'原曲 → SheetSage2 扒谱 → 程序化八音适配';
    $('audio-help').textContent=render?'回扒后保留原谱。导入第 1 页试听，再决定是否移调到八音。':'跳过器乐生成，按所选步速直接生成八音谱。';
    const outdated=health.ready&&!health.original_score;
    $('audio-update').hidden=!render||!outdated;
    start.disabled=working||!!running()||!!health.busy||!(render?health.ready&&!outdated:health.sheetsage_ready)||!(file.files[0]||chosen());
    start.textContent=working?'处理中…':running()?'编配进行中':render?'开始器乐编配':'开始扒谱';
    submit.disabled=searching||!source.value;
    source.disabled=searching||!source.value;
    for(const b of matches.querySelectorAll('button'))b.disabled=searching;
    apply.disabled=working;
  }

  function selectAudio(){
    if(blob)URL.revokeObjectURL(blob);
    blob='';
    player.pause();
    player.removeAttribute('src');
    const upload=file.files[0],item=chosen();
    $('audio-preview').hidden=!upload&&!item;
    if(upload||item){
      $('audio-title').textContent=upload?upload.name:songName(item);
      player.src=upload?(blob=URL.createObjectURL(upload)):studioURL('/api/materials/'+encodeURIComponent(item.key)+'/audio');
    }
    player.load();
    sync();
  }
  library.onchange=()=>{file.value='';selectAudio()};
  file.onchange=()=>{library.value='';selectAudio()};
  mode.onchange=sync;
  const preset=$('audio-preset');
  let custom='';
  preset.onchange=()=>{
    prompt.value=preset.value==='custom'?custom:presets[preset.value];
    if(!prompt.value)prompt.focus();
  };
  prompt.oninput=()=>{custom=prompt.value;preset.value='custom'};
  prompt.value=presets[preset.value];
  sync();
  $('audio-basic').onclick=onBasic;
  async function refresh(selectKey=''){
    const seq=++checking;
    const status=$('audio-status');
    status.textContent='正在连接本机抄谱屋…';
    const [h,list]=await Promise.allSettled([api(jobs),api('/api/materials')]);
    if(seq!==checking)return;
    health=h.value||{};
    status.textContent=h.status==='rejected'?(h.reason.status===404?'请更新本机抄谱屋以启用音频编配。':h.reason.message):
      health.busy?(running()?'本机编配中，收起面板后仍会继续。':'本机正在处理其他音频，请稍后刷新。'):health.ready?'SheetSage2 和 YuE2 已就绪':
      health.sheetsage_ready?'YuE2 未就绪，可选「原曲直接扒谱」。':health.detail||'请在模型管理中安装 SheetSage2。';
    const provider=source.value,key=selectKey||library.value;
    materials=list.value?.items||[];
    const sources=Object.entries(list.value?.sources||{});
    source.replaceChildren(...sources.map(([id,label])=>new Option(label,id)));
    if(sources.some(([id])=>id===provider))source.value=provider;
    if(!sources.length)source.add(new Option('未连接',''));
    if(!searching&&!matches.childElementCount)notice.textContent=sources.length?'可切换 '+sources.length+' 个平台。请选择有权使用的音频。':'在线素材服务未就绪，可使用本地音频。';
    library.replaceChildren(new Option(materials.length?'从 '+materials.length+' 份已下载素材中选择':'暂无已下载素材',''),...materials.map(m=>new Option(songName(m),m.key)));
    if(materials.some(m=>m.key===key))library.value=key;
    if(selectKey){file.value='';selectAudio()}
    else if(key&&!chosen())selectAudio();
    sync();
  }
  $('audio-refresh').onclick=()=>refresh();
  document.addEventListener('studio-ready',()=>{if(visible)refresh()});
  async function searchAction(message,action){
    if(searching)return;
    searching=true;
    notice.textContent=message;
    const began=Date.now();
    const tick=setInterval(()=>{notice.textContent=message+' '+Math.floor((Date.now()-began)/1000)+' 秒'},1000);
    sync();
    try{notice.textContent=await action()}
    catch(err){notice.textContent=err.message}
    finally{clearInterval(tick);searching=false;sync()}
  }
  source.onchange=()=>{
    matches.replaceChildren();
    notice.textContent='点击搜索以查询所选平台。';
  };
  $('song-search').onsubmit=e=>{
    e.preventDefault();
    const keyword=query.value.trim();
    if(!keyword||!source.value||searching)return;
    matches.replaceChildren();
    searchAction('正在搜索原曲…',async()=>{
      const {catalog,rows}=await materialPost('search',{keyword,source:source.value});
      for(const row of rows){
        const card=document.createElement('div'),desc=document.createElement('div');
        const title=document.createElement('b'),detail=document.createElement('em'),btn=document.createElement('button');
        card.className='net-song-card';
        desc.className='net-song-info';
        title.textContent=row.title;
        detail.textContent=[row.artist,row.duration,row.album].filter(Boolean).join(' · ');
        btn.type='button';
        btn.className='chip-action';
        btn.textContent='下载选用';
        btn.onclick=()=>searchAction('正在下载到本机素材库…',async()=>{
          const item=await materialPost('download',{catalog,id:row.id});
          await refresh(item.key);
          if(!chosen())throw Error('下载已完成，请刷新素材库。');
          matches.replaceChildren();
          return '已选用「'+item.title+'」';
        });
        desc.append(title,detail);
        card.append(desc,btn);
        matches.append(card);
      }
      return rows.length?'找到 '+rows.length+' 首，请选择有权使用的音频。':'暂无结果，请切换平台或修改歌名。';
    });
  };

  function showTask(){
    $('audio-task').hidden=false;
    $('task-title').textContent=task.title||'最近的编配';
    const progress=Math.round(task.progress||0);
    $('task-progress').value=progress;
    msg.textContent=task.error||[task.message,progress+'%'].filter(Boolean).join(' · ');
    const action=importAction(task),original=task.mode==='instrumental'||task.output==='original';
    apply.hidden=!action;
    apply.textContent=original?'导入原谱试听':action==='fallback'?'使用原曲扒谱规划路线':'导入八音谱并规划路线';
    if(original&&action)msg.textContent=task.mode==='instrumental'?'已保留回扒原谱 · 未移调':'已保留原曲乐谱 · 未移调';
    preview.hidden=!task.audio_url;
    $('task-audio-label').hidden=preview.hidden;
    $('task-audio-label').textContent=task.mode==='instrumental'?'YuE2 器乐录音':'原曲录音';
    downloads.hidden=!original||(!action&&!task.audio_url);
    scoreLink.hidden=!action;
    audioLink.hidden=!task.audio_url||task.mode!=='instrumental';
    const filename=(task.title||'器乐版').replace(/[\\/:*?"<>|]/g,'_');
    if(original&&action){
      scoreLink.href=studioURL(taskPath(task,action));
      scoreLink.download=filename+'.score.json';
    }
    if(task.audio_url){
      const src=studioURL(taskPath(task,'audio'));
      if(preview.src!==src)preview.src=src;
      audioLink.href=src;
      audioLink.download=filename+'.flac';
    }
    else preview.removeAttribute('src');
    retry.hidden=true;
    sync();
  }
  async function poll(){
    clearTimeout(timer);
    const id=task.id;
    try{
      const update=await api(taskPath(task));
      if(task.id!==id)return;
      task={...task,...update};
      showTask();
      if(running()&&visible)timer=setTimeout(poll,2500);
      else if(!running()&&health.busy)refresh();
    }catch(err){
      if(task.id!==id)return;
      msg.textContent=err.message;
      retry.hidden=false;
      if(err.status===404){
        task.status='error';
        try{localStorage.removeItem(lastTask)}catch{}
      }
      sync();
    }
  }
  retry.onclick=poll;
  start.onclick=async()=>{
    if(start.disabled)return;
    const upload=file.files[0],item=chosen();
    const title=upload?upload.name.replace(/\.[^.]+$/,''):item.title;
    const gait=$('audio-gait').value;
    working=true;
    sync();
    $('audio-task').hidden=false;
    $('task-title').textContent=title;
    $('task-progress').value=0;
    msg.textContent='正在提交音频…';
    apply.hidden=retry.hidden=preview.hidden=downloads.hidden=$('task-audio-label').hidden=true;
    preview.pause();
    player.pause();
    $('audio-task').scrollIntoView({block:'nearest'});
    try{
      const body=pipelineForm({file:upload,material:item?.key,title,mode:mode.value,gait,prompt:prompt.value});
      const submitted=await api(jobs,{method:'POST',body},180000);
      task={...submitted,title,gait};
      try{localStorage.setItem(lastTask,JSON.stringify({id:task.id,title,gait}))}catch{}
      showTask();
      if(visible)poll();
    }catch(err){
      if(task)showTask();
      msg.textContent='提交失败 · '+err.message;
    }finally{working=false;sync()}
  };
  apply.onclick=async()=>{
    working=true;
    sync();
    try{
      const action=importAction(task);
      if(!action)throw Error('原谱尚未就绪。');
      const result=await api(taskPath(task,action),{},90000);
      if((task.mode==='instrumental'||task.output==='original')&&result.schema!=='studio-score/v1')
        throw Error('未收到原谱，请更新并重启本机抄谱屋。');
      await onImport(result);
    }catch(err){msg.textContent='导入失败 · '+err.message}
    finally{working=false;sync()}
  };
  return {
    open(tab,keyword){
      $('song-picker').hidden=tab!=='song';
      $('audio-picker').hidden=tab!=='file';
      if(keyword&&query.value!==keyword&&!searching){
        query.value=keyword;
        matches.replaceChildren();
      }
      if(visible){$('audio-panel').querySelector('.audio-scroll').scrollTop=0;return}
      visible=true;
      refresh();
      if(!task){
        try{
          const saved=JSON.parse(localStorage.getItem(lastTask));
          if(saved){taskPath(saved);task={...saved,status:'queued',message:'正在恢复上次任务'};showTask()}
        }catch{}
      }
      if(task&&!working){
        if(running())$('audio-task').scrollIntoView({block:'nearest'});
        else $('audio-panel').querySelector('.audio-scroll').scrollTop=0;
        clearTimeout(timer);poll();
      }
    },
    pause(){
      visible=false;
      clearTimeout(timer);
      player.pause();
      preview.pause();
    }
  };
}
