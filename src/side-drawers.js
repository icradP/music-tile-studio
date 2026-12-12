// Left & Right Collapsible Page Drawer Cards:
// - Left card (#left-project-drawer): Project saving, Recent Projects (近期工程), and Complete Examples (完整示例).
// - Right card (#right-search-drawer): Online hot song search & One-click import + 2D route generation.

import {examples,titleKey} from './examples.js';
import {icon} from './icons.js';
import {listProjects,getProject,saveProject,deleteProject,formatProjectTime} from './project-store.js';
import {parseMidiBuffer} from './song-import.js';
import {readPianoFile} from './piano-score.js';
import {initAudioSearch} from './audio-search.js';
import {readTilePackage} from './sheetsage.js';
import {quantizeDocument} from './rhythm-grid.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const HOT_TAGS=['','周杰伦','花海','原神','塞尔达','肖邦'];

export function initSideDrawers(ctx){
  const $=id=>document.getElementById(id);
  let leftOpen=false,rightOpen=false;
  let leftTab='recent'; // 'recent' | 'examples'
  let exCat='all';
  let netCat='all',netQuery='',netResults=[],netLoading=false,importingKey=null;
  let searchMode='score',netPage=1,netSource='all',netData={},searchRequest=null;
  let activeProjectId=null,projectsCache=[];

  function setLeftOpen(open,tab=null){
    leftOpen=!!open;
    if(tab)setLeftTab(tab,false);
    const drawer=$('left-project-drawer'),toggle=$('left-drawer-toggle'),topBtn=$('examples');
    if(drawer){
      drawer.dataset.open=String(leftOpen);
      drawer.setAttribute('aria-hidden',String(!leftOpen));
    }
    if(toggle)toggle.hidden=leftOpen;
    if(topBtn){
      topBtn.classList.toggle('active',leftOpen);
      topBtn.setAttribute('aria-expanded',String(leftOpen));
    }
    if(leftOpen){
      // On narrow viewports (< 1100px), close opposite drawer so cards don't overlap
      if(window.innerWidth<1100&&rightOpen)setRightOpen(false);
      if(leftTab==='recent')refreshProjectsList();
      else renderExamplesList();
    }
  }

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
      if(window.innerWidth<1100&&leftOpen)setLeftOpen(false);
      if(searchMode==='score'&&!netResults.length&&!netLoading)runNetSearch(netQuery,netCat);
    }else{
      audio.pause();
    }
  }

  function setLeftTab(tab,renderNow=true){
    leftTab=tab==='examples'?'examples':'recent';
    const isRec=leftTab==='recent';
    if($('left-tab-recent')){
      $('left-tab-recent').classList.toggle('active',isRec);
      $('left-tab-recent').setAttribute('aria-selected',String(isRec));
    }
    if($('left-tab-examples')){
      $('left-tab-examples').classList.toggle('active',!isRec);
      $('left-tab-examples').setAttribute('aria-selected',String(!isRec));
    }
    if($('left-pane-recent'))$('left-pane-recent').hidden=!isRec;
    if($('left-pane-examples'))$('left-pane-examples').hidden=isRec;
    if(renderNow){
      if(isRec)refreshProjectsList();
      else renderExamplesList();
    }
  }

  async function refreshProjectsList(){
    try{projectsCache=await listProjects()}catch{projectsCache=[]}
    if($('recent-proj-count'))$('recent-proj-count').textContent=String(projectsCache.length);
    if($('left-toggle-badge'))$('left-toggle-badge').textContent=String(projectsCache.length||examples.length);
    const box=$('recent-projects-list');
    if(!box)return;
    if(!projectsCache.length){
      box.innerHTML='<div class="drawer-empty">'+
        '<p>暂无已保存的近期工程</p>'+
        '<small>点击上方「保存工程」记录当前简谱、步态和星砖路线；也可切换到「完整示例」挑选完整曲目。</small>'+
        '<div class="empty-actions">'+
          '<button type="button" class="chip-action active" id="empty-save-first">保存当前工程</button>'+
          '<button type="button" class="chip-action" id="empty-go-examples">浏览完整示例 ('+examples.length+')</button>'+
        '</div>'+
      '</div>';
      if($('empty-save-first'))$('empty-save-first').onclick=()=>handleSaveProject(false);
      if($('empty-go-examples'))$('empty-go-examples').onclick=()=>setLeftTab('examples');
      return;
    }
    box.innerHTML=projectsCache.map(p=>{
      const s=p.summary||{};
      const isCur=p.id===activeProjectId;
      const badges=[
        s.measures?s.measures+' 小节':'',
        s.noteCount?s.noteCount+' 音':'',
        s.tileCount?s.tileCount+' 砖':'',
        s.sizeBricks&&s.sizeBricks!=='—'?s.sizeBricks:'',
        s.gait||''
      ].filter(Boolean);
      return '<div class="proj-card'+(isCur?' current':'')+'" data-proj-card="'+esc(p.id)+'">'+
        '<button type="button" class="proj-main" data-open-proj="'+esc(p.id)+'">'+
          '<span class="proj-head"><b>'+esc(p.name)+'</b><em>'+(isCur?'当前 · ':'')+esc(formatProjectTime(p.updatedAt))+'</em></span>'+
          '<span class="proj-tags">'+badges.map(b=>'<i>'+esc(b)+'</i>').join('')+'</span>'+
        '</button>'+
        '<div class="proj-ops">'+
          '<button type="button" class="chip-action subtle mini-op" data-export-proj="'+esc(p.id)+'" title="导出工程 JSON">导出</button>'+
          '<button type="button" class="icon-btn mini-del" data-del-proj="'+esc(p.id)+'" aria-label="删除工程" title="删除此工程">'+icon('trash',14)+'</button>'+
        '</div>'+
      '</div>';
    }).join('');

    box.querySelectorAll('[data-open-proj]').forEach(btn=>{
      btn.onclick=async()=>{
        const rec=await getProject(btn.dataset.openProj);
        if(!rec)return;
        activeProjectId=rec.id;
        setLeftOpen(false);
        await ctx.restoreProject(rec);
        if($('project-save-meta'))$('project-save-meta').textContent='已打开工程 · '+rec.name;
        refreshProjectsList();
      };
    });
    box.querySelectorAll('[data-export-proj]').forEach(btn=>{
      btn.onclick=async()=>{
        const rec=await getProject(btn.dataset.exportProj);
        if(!rec)return;
        const blob=new Blob([JSON.stringify({starTileProjectVersion:1,project:rec},null,2)],{type:'application/json'});
        const url=URL.createObjectURL(blob),a=document.createElement('a');
        a.href=url;a.download=(rec.name||'星砖工程')+'.starproj.json';a.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
    });
    box.querySelectorAll('[data-del-proj]').forEach(btn=>{
      btn.onclick=async()=>{
        const id=btn.dataset.delProj;
        await deleteProject(id);
        if(activeProjectId===id)activeProjectId=null;
        refreshProjectsList();
      };
    });
  }

  async function handleSaveProject(asNew=false,silent=false){
    const snap=ctx.getSnapshot();
    const inputEl=$('project-name-input');
    const chosenName=(inputEl?.value||'').trim()||snap.sourceName||'星砖工程';
    const existing=(!asNew&&activeProjectId)?await getProject(activeProjectId):null;
    const saved=await saveProject({
      id:existing?existing.id:undefined,
      createdAt:existing?existing.createdAt:undefined,
      name:chosenName,
      payload:snap.payload,
      summary:snap.summary
    });
    activeProjectId=saved.id;
    if(inputEl)inputEl.value=saved.name;
    if($('project-save-meta')){
      $('project-save-meta').textContent='已保存 · '+formatProjectTime(saved.updatedAt)+(snap.summary.tileCount?' · '+snap.summary.tileCount+' 砖':'');
    }
    if(!silent)ctx.hint?.('工程「'+saved.name+'」已保存到近期工程');
    await refreshProjectsList();
    return saved;
  }

  function renderExamplesList(){
    const {ex,wholeManifest,wholeLibraryNotice,savedSongs}=ctx.getExamplesContext();
    if($('example-song-count'))$('example-song-count').textContent=String(examples.length);
    const listBox=$('library-results');
    if(!listBox)return;
    const wholeInfo=e=>wholeManifest[e.id]||(e.completeBuiltin?{measures:e.pianoDocument.measures.length,edition:e.edition,staffInfo:'两个记录声部 · '+e.pianoDocument.notes.length+' 音'}:null);
    const filter=titleKey($('library-query')?.value||'');
    const localExtra=savedSongs.filter(e=>!e.workId&&!Object.values(wholeManifest).some(a=>a.sha256===e.fileHash))
      .map(e=>({...e,category:'local'}));
    const catalog=examples.map(e=>{
      const info=wholeInfo(e);
      if(info){
        return {...e,tag:'整曲 · '+info.measures+' 小节',description:(e.credit?e.credit+' · ':'')+info.edition+' · '+info.staffInfo};
      }
      const savedMatch=savedSongs.find(v=>v.workId===e.id);
      return savedMatch?{...savedMatch,category:e.category||'modern'}:e;
    });
    const allRows=[...localExtra,...catalog].filter(e=>{
      if(exCat!=='all'&&e.category!==exCat)return false;
      if(!filter)return true;
      return [e.name,e.id,e.credit,e.edition,e.tag,...(e.aliases||[])].some(n=>n&&titleKey(n).includes(filter));
    });

    document.querySelectorAll('[data-ex-cat]').forEach(b=>{
      const on=b.dataset.exCat===exCat;
      b.classList.toggle('active',on);
      b.setAttribute('aria-pressed',String(on));
    });
    const localCatBtn=document.querySelector('[data-ex-cat="local"]');
    if(localCatBtn)localCatBtn.hidden=!localExtra.length;

    const card=e=>'<button class="example '+(ex?.id===e.id||(ex?.full&&e.full)?'current':'')+'" type="button" data-ex="'+esc(e.id)+'">'+
      '<span class="ex-title"><b>'+esc(e.name)+'</b><em>'+esc(e.tag)+'</em></span>'+
      '<small>'+esc(e.description)+'</small>'+
    '</button>';

    const groups=[
      [allRows.filter(e=>e.category==='local'),'本机导入整曲'],
      [allRows.filter(e=>e.category==='anime'),'动漫与游戏原声（完整曲）'],
      [allRows.filter(e=>e.category==='modern'),'现代钢琴与流行（完整曲）'],
      [allRows.filter(e=>e.category==='classic'||(!e.category)),'古典与八音盒经典（完整曲）']
    ].filter(([rows])=>rows.length);

    const noticeHtml=wholeLibraryNotice?'<p class="library-notice">'+esc(wholeLibraryNotice)+'</p>':'';
    if(!allRows.length){
      listBox.innerHTML=noticeHtml+'<p class="library-empty">没有匹配的完整示例，试试右侧「网络搜歌」搜索在线热门曲库。</p>';
      return;
    }
    listBox.innerHTML=noticeHtml+groups.map(([rows,label])=>
      '<h3 class="library-sec-head"><span>'+label+'</span><em>'+rows.length+'</em></h3>'+
      '<div class="example-list">'+rows.map(card).join('')+'</div>'
    ).join('')+'<div class="library-end"></div>';

    listBox.querySelectorAll('[data-ex]').forEach(btn=>{
      btn.onclick=async()=>{
        const id=btn.dataset.ex;
        activeProjectId=null;
        setLeftOpen(false);
        await ctx.onChooseExample(id);
        renderExamplesList();
      };
    });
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

  // ==================== Wire DOM Events ====================
  if($('left-drawer-toggle'))$('left-drawer-toggle').onclick=()=>setLeftOpen(true);
  if($('left-drawer-close'))$('left-drawer-close').onclick=()=>setLeftOpen(false);
  if($('examples'))$('examples').onclick=()=>{
    if(leftOpen&&leftTab==='examples')setLeftOpen(false);
    else setLeftOpen(true,'examples');
  };
  if($('open-projects'))$('open-projects').onclick=()=>{
    if(leftOpen&&leftTab==='recent')setLeftOpen(false);
    else setLeftOpen(true,'recent');
  };

  if($('left-tab-recent'))$('left-tab-recent').onclick=()=>setLeftTab('recent');
  if($('left-tab-examples'))$('left-tab-examples').onclick=()=>setLeftTab('examples');

  if($('save-project'))$('save-project').onclick=()=>handleSaveProject(false);
  if($('save-as-project'))$('save-as-project').onclick=()=>handleSaveProject(true);
  if($('import-project-btn'))$('import-project-btn').onclick=()=>$('import-project-file')?.click();
  if($('import-project-file'))$('import-project-file').onchange=async e=>{
    const f=e.target.files?.[0];
    if(!f)return;
    try{
      const parsed=JSON.parse(await f.text());
      const rec=parsed?.project||parsed;
      if(!rec?.payload)throw Error('不是有效的星砖工程文件');
      const saved=await saveProject({name:rec.name||f.name.replace(/\.json$/i,''),payload:rec.payload,summary:rec.summary||{}});
      activeProjectId=saved.id;
      await ctx.restoreProject(saved);
      setLeftTab('recent');
      ctx.hint?.('已导入并恢复工程「'+saved.name+'」');
    }catch(err){
      ctx.hint?.('工程导入失败：'+(err?.message||'文件格式不符'));
    }finally{e.target.value=''}
  };

  if($('library-query'))$('library-query').oninput=()=>renderExamplesList();
  document.querySelectorAll('[data-ex-cat]').forEach(btn=>{
    btn.onclick=()=>{exCat=btn.dataset.exCat||'all';renderExamplesList()};
  });

  $('right-drawer-toggle').onclick=()=>selectMode(searchMode);
  if($('right-drawer-close'))$('right-drawer-close').onclick=()=>setRightOpen(false);
  const audio=initAudioSearch(async data=>{
    const doc=readTilePackage(data);
    const file=new File([JSON.stringify(data)],doc.title+'.tile.json',{type:'application/json'});
    await ctx.onImportNetworkSong({file,doc,title:doc.title,autoGoto2:true});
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

  // Initial state populate
  refreshProjectsList();
  renderExamplesList();
  renderHotTags();

  return {
    openExamples:()=>setLeftOpen(true,'examples'),
    openProjects:()=>setLeftOpen(true,'recent'),
    openNetSearch:()=>selectMode('score'),
    openAudio:()=>selectMode('file'),
    closeAll:()=>{setLeftOpen(false);setRightOpen(false)},
    syncSourceTitle(name){
      const el=$('project-name-input');
      if(el&&!activeProjectId)el.value=name||'';
    },
    clearActiveProject(){
      activeProjectId=null;
      if($('project-save-meta'))$('project-save-meta').textContent='当前未保存快照';
    },
    refreshExamples:renderExamplesList,
    refreshProjects:refreshProjectsList,
    saveCurrentProject:(asNew=false,silent=false)=>handleSaveProject(asNew,silent)
  };
}
