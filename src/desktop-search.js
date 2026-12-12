import {parseMidiBuffer} from './song-import.js';
import {readPianoFile} from './piano-score.js';
import {initAudioSearch} from './audio-search.js';
import {readTilePackage,readStudioScore} from './sheetsage.js';
import {quantizeDocument} from './rhythm-grid.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const HOT_TAGS=['','周杰伦','花海','原神','塞尔达','肖邦'];

export function initSearch(ctx,handleSaveProject,closeLeft){
  const $=id=>document.getElementById(id);
  let rightOpen=false;
  let netCat='all',netQuery='',netResults=[],netLoading=false,importingKey=null;
  let searchMode='score',netPage=1,netSource='all',netData={},searchRequest=null;
  function setRightOpen(open){
    rightOpen=!!open;
    const drawer=$('right-search-drawer'),toggle=$('right-drawer-toggle'),topBtn=$('open-net-search');
    if(drawer){
      drawer.dataset.open=String(rightOpen);
      drawer.setAttribute('aria-hidden',String(!rightOpen));
    }
    if(toggle)toggle.hidden=rightOpen;
    $('open-sheetsage').classList.toggle('active',rightOpen&&searchMode!=='score');
    if(topBtn){
      topBtn.classList.toggle('active',rightOpen&&searchMode==='score');
      topBtn.setAttribute('aria-expanded',String(rightOpen));
    }
    if(rightOpen){
      if(window.innerWidth<1100)closeLeft();
      if(searchMode==='score'&&!netResults.length&&!netLoading)runNetSearch(netQuery,netCat);
    }else{
      audio.pause();
    }
  }

  // ==================== Right Drawer: Online Hot Song Search & One-Click Import ====================
  function renderHotTags(){
    const bar=$('net-hot-tags');
    if(!bar)return;
    bar.innerHTML=HOT_TAGS.map(tag=>{
      const label=tag||'浏览全部';
      const on=netQuery===tag&&netCat==='all'&&netSource==='all';
      return '<button type="button" class="chip-action'+(on?' active':'')+'" data-hot-tag="'+esc(tag)+'">'+esc(label)+'</button>';
    }).join('');
    bar.querySelectorAll('[data-hot-tag]').forEach(btn=>{
      btn.onclick=()=>{
        const q=btn.dataset.hotTag||'';
        if($('net-search-input'))$('net-search-input').value=q;
        netSource='all';
        $('net-cat-bar').value='all';
        runNetSearch(q,'all');
      };
    });
  }

  function renderNetResults(errorMsg=''){
    const box=$('net-search-results'),statusEl=$('net-search-status');
    renderHotTags();
    if(!box)return;
    $('net-pages').hidden=netLoading||!!errorMsg||(!netData.hasMore&&netPage===1);
    $('net-warnings').hidden=netLoading||!netData.warnings?.length;
    $('net-warnings').querySelector('small').textContent=(netData.warnings||[]).join(' · ');
    $('net-prev').disabled=netPage<=1;
    $('net-next').disabled=!netData.hasMore;
    $('net-page').textContent='第 '+netPage+' / '+Math.max(1,Math.ceil(netData.total/(netData.pageSize||24)))+' 页';
    if(!netLoading&&!errorMsg){
      const platforms=netData.sources||[];
      const options=[new Option('全部来源','all'),...platforms.filter(s=>s.id!=='all').map(s=>new Option(s.label+' · '+s.count,s.id))];
      if(!options.some(o=>o.value===netSource))options.push(new Option($('net-source').selectedOptions[0].textContent,netSource));
      $('net-source').replaceChildren(...options);
      $('net-source').value=netSource;
    }
    if(netLoading){
      if(statusEl)statusEl.textContent='正在检索在线曲库…';
      box.innerHTML='<div class="drawer-loading"><b>正在搜索完整曲谱…</b><small>正在合并各曲源的匹配结果</small></div>';
      return;
    }
    if(errorMsg){
      if(statusEl)statusEl.textContent='搜索暂未响应';
      box.innerHTML='<div class="drawer-empty"><p>'+esc(errorMsg)+'</p><small>请检查网络连接，或使用下方曲谱直链导入。</small></div>';
      return;
    }
    if(!netResults.length){
      statusEl.textContent='未找到匹配的曲谱';
      box.innerHTML='<div class="drawer-empty"><p>试试其他来源、原文歌名或歌手名</p><button id="net-to-song" class="chip-action active" type="button">用这个歌名搜原曲</button></div>';
      $('net-to-song').onclick=()=>selectMode('song');
      return;
    }
    statusEl.textContent='共 '+(netData.total??netResults.length).toLocaleString('zh-CN')+' 份曲谱';
    box.innerHTML=netResults.map((item,idx)=>{
      const key=item.source+':'+item.id;
      const busy=importingKey===key;
      return '<div class="net-song-card'+(busy?' is-busy':'')+'">'+
        '<div class="net-song-info">'+
          '<b>'+esc(item.title)+'</b>'+
          '<em>'+esc([...new Set([item.sourceLabel,item.badge].filter(Boolean))].join(' · '))+'</em>'+
        '</div>'+
        '<button type="button" class="primary mini-import" data-net-idx="'+idx+'" '+(importingKey?'disabled':'')+'>'+
          (busy?'导入生成中…':'一键导入生成')+
        '</button>'+
      '</div>';
    }).join('');

    box.querySelectorAll('[data-net-idx]').forEach(btn=>{
      btn.onclick=()=>importNetItem(netResults[Number(btn.dataset.netIdx)]);
    });
  }

  async function runNetSearch(query='',cat=netCat,page=1){
    searchRequest?.abort();
    const request=searchRequest=new AbortController();
    netQuery=String(query||'').trim();
    netCat=cat;
    netLoading=true;
    renderNetResults();
    try{
      const url=new URL('../api/net-songs/search',import.meta.url);
      url.search=new URLSearchParams({q:netQuery,cat:netCat,page,pageSize:24,source:netSource});
      const res=await fetch(url,{signal:request.signal});
      if(!res.ok)throw Error('搜索服务响应异常（'+res.status+'），请确认已运行本地 Node 服务。');
      const data=await res.json();
      if(searchRequest!==request)return;
      netData=data;
      netPage=Number(data.page)||page;
      netResults=Array.isArray(data.results)?data.results:[];
      netLoading=false;
      renderNetResults();
      $('net-search-results').scrollTop=0;
    }catch(err){
      if(searchRequest!==request)return;
      netLoading=false;
      netResults=[];
      netData={};
      renderNetResults(err?.message||'搜索请求未完成');
    }
  }

  async function importNetItem(item){
    if(!item||importingKey)return;
    const key=item.source+':'+item.id;
    importingKey=key;
    renderNetResults();
    const statusEl=$('net-search-status');
    if(statusEl)statusEl.textContent='正在下载并编排「'+item.title+'」…';
    try{
      const url=new URL('../api/net-songs/fetch',import.meta.url);
      url.searchParams.set('source',item.source);
      url.searchParams.set('id',item.id);
      if(item.title)url.searchParams.set('title',item.title);
      const res=await fetch(url);
      if(!res.ok){
        let msg='下载失败（'+res.status+'）';
        try{const errJson=await res.json();if(errJson?.error)msg=errJson.error}catch{}
        throw Error(msg);
      }
      const ext=(res.headers.get('X-Song-Ext')||'mid').toLowerCase();
      const title=decodeURIComponent(res.headers.get('X-Song-Title')||encodeURIComponent(item.title||'在线曲目'));
      const bytes=await res.arrayBuffer();
      const file=new File([bytes],title+'.'+ext,{type:res.headers.get('Content-Type')||'application/octet-stream'});

      let doc=null;
      if(ext==='mxl'||ext==='musicxml'||ext==='xml'){
        doc=await readPianoFile(file,{melodyOnly:!!item.melodyOnly});
      }else{
        const parsed=parseMidiBuffer(bytes,{whole:true});
        doc=parsed.pianoDocument;
      }
      if(!doc?.notes?.length)throw Error('该曲谱未解析出有效音符，请换选同曲其他版本');
      // Performed MIDI (human timing) is snapped to its grid; notated scores are left untouched.
      const q=quantizeDocument(doc);doc=q.doc;
      if(item.source==='pop909')doc.labels=['主旋律','钢琴伴奏'];
      else if(item.source==='folk')doc.labels=['旋律','和弦伴奏'];
      const qualityText='节奏规整度 '+Math.round(q.quality.regular*100)+'%'+(q.quantized?'，已自动量化':'');
      doc.title=title;

      const autoGoto2=$('net-auto-goto2')?$('net-auto-goto2').checked:true;
      await ctx.onImportNetworkSong({file,doc,title,autoGoto2});
      setRightOpen(false);
      await handleSaveProject(true,true);
      if(statusEl)statusEl.textContent='已导入「'+title+'」（'+doc.measures.length+' 小节 / '+doc.notes.length+' 音 · '+qualityText+'）';
      ctx.hint?.('已导入「'+title+'」'+(autoGoto2?'并自动生成二维星砖路线':''));
    }catch(err){
      const msg=err?.message||'在线导入未完成';
      if(statusEl)statusEl.textContent='导入未成功：'+msg;
      ctx.hint?.('导入提示：'+msg);
    }finally{
      importingKey=null;
      const message=statusEl.textContent;
      renderNetResults();
      statusEl.textContent=message;
    }
  }

  $('right-drawer-toggle').onclick=()=>selectMode(searchMode);
  if($('right-drawer-close'))$('right-drawer-close').onclick=()=>setRightOpen(false);
  const audio=initAudioSearch(async data=>{
    const raw=data.schema==='studio-score/v1';
    const doc=raw?readStudioScore(data):readTilePackage(data);
    const file=new File([JSON.stringify(data)],doc.title+(raw?'.score.json':'.tile.json'),{type:'application/json'});
    await ctx.onImportNetworkSong({file,doc,title:doc.title,autoGoto2:!raw});
    await handleSaveProject(true,true);
    setRightOpen(false);
  },()=>{setRightOpen(false);$('import').click()});
  function selectMode(mode){
    const wasScore=searchMode==='score';
    searchMode=mode;
    for(const button of document.querySelectorAll('[data-search-mode]')){
      button.setAttribute('aria-pressed',String(button.dataset.searchMode===mode));
    }
    $('score-panel').hidden=mode!=='score';
    $('audio-panel').hidden=mode==='score';
    if(mode!=='score')audio.open(mode,wasScore?$('net-search-input').value.trim():'');
    else audio.pause();
    setRightOpen(true);
  }
  for(const button of document.querySelectorAll('[data-search-mode]')){
    button.onclick=()=>selectMode(button.dataset.searchMode);
  }
  $('open-sheetsage').onclick=()=>selectMode('song');
  $('import-audio').onclick=()=>selectMode('file');
  $('open-net-search').onclick=()=>rightOpen&&searchMode==='score'?setRightOpen(false):selectMode('score');
  $('net-search-form').onsubmit=e=>{
    e.preventDefault();
    runNetSearch($('net-search-input').value);
  };
  $('net-cat-bar').onchange=e=>{
    netSource='all';
    runNetSearch($('net-search-input').value,e.target.value);
  };
  $('net-source').onchange=e=>{
    netSource=e.target.value;
    runNetSearch($('net-search-input').value);
  };
  $('net-prev').onclick=()=>runNetSearch(netQuery,netCat,netPage-1);
  $('net-next').onclick=()=>runNetSearch(netQuery,netCat,netPage+1);
  if($('net-url-import'))$('net-url-import').onclick=()=>{
    const u=($('net-url-input')?.value||'').trim();
    if(!u){if($('net-search-status'))$('net-search-status').textContent='请先粘贴 https:// 曲谱链接';return}
    try{
      const url=new URL(u);
      if(url.protocol!=='https:')throw Error();
      const title=decodeURIComponent(url.pathname.split('/').pop()||'直链曲目').replace(/\.\w+$/,'');
      importNetItem({source:'url',id:u,title});
    }catch{$('net-search-status').textContent='请检查 HTTPS 曲谱链接是否完整'}
  };

  renderHotTags();
  return {
    openNetSearch:()=>selectMode('score'),
    openAudio:()=>selectMode('file'),
    close:()=>setRightOpen(false)
  };
}
