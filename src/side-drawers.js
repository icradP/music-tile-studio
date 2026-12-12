import {isLocalStudio} from './studio-access.js';
import {examples,titleKey} from './examples.js';
import {icon} from './icons.js';
import {listProjects,getProject,saveProject,deleteProject,formatProjectTime} from './project-store.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const initSearch=isLocalStudio?(await import('./desktop-search.js')).initSearch:null;

export function initSideDrawers(ctx){
  const $=id=>document.getElementById(id);
  let leftOpen=false;
  const search=initSearch?.(ctx,handleSaveProject,()=>setLeftOpen(false));
  let leftTab='recent'; // 'recent' | 'examples'
  let exCat='all';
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
      if(window.innerWidth<1100)search?.close();
      if(leftTab==='recent')refreshProjectsList();
      else renderExamplesList();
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
      listBox.innerHTML=noticeHtml+'<p class="library-empty">没有匹配的示例，试试其他关键词或导入乐谱。</p>';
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

  // Initial state populate
  refreshProjectsList();
  renderExamplesList();


  return {
    openExamples:()=>setLeftOpen(true,'examples'),
    openProjects:()=>setLeftOpen(true,'recent'),
    openNetSearch:()=>search?.openNetSearch(),
    openAudio:()=>search?.openAudio(),
    closeAll:()=>{setLeftOpen(false);search?.close()},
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
