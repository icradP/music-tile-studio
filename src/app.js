import {chooseTileKey,projectNoteSequence,fitTileTiming,referenceClock} from './score-fit.js';
import {TEXTURE_MODES,applyPianoTexture,applyJianpuTexture} from './melody-guard.js';
import {createMusicBoxStrip} from './music-box-strip.js';
import {leadForConversion,numberedLine,readNumberedFile,writeNumberedFile} from './track-conversion.js';
import {tileMidi} from './model-core.js';
import {readStudioScore,writeStudioScore,readTilePackage,fetchSheet,tileSelection,transposeSelection} from './sheetsage.js';
import {performedDocument} from './performed-score.js';
import {readSavedScores,saveScoreFile} from './full-library.js';
import {timingAudit,tempoOrder,runningCornerAudit} from './timing.js';
import {arrangeDuet,DUET_MODES,beatValue} from './duet.js';
import {pressedAt} from './model-core.js';
import {complete as completeScore,cleanPath} from './route-improve.js';
import {mozartXML} from './mozart-opening.js';
import {parsePianoXml,readPianoFile,pianoSlice,midiName,referenceEvents,describeStaff,describeAdaptedStaff} from './piano-score.js';
import {cellKey,paintedRegion} from './area-grid.js';
import {emptyAreaPlan} from './area-plan.js';
import {compileLand} from './land.js';
import {handDefaults,handFields,handConstraints,handAudit,violations} from './hand-plan.js';
import {constructionData} from './plan-export.js';
import {planStops,distanceAt} from './stop-plan.js';
import {controlSheet} from './controls.js';
import {compareEight} from './eight-audition.js';
import {inspectionBars,sliceRoute} from './route-view.js';
import {usage} from './compact.js';
import {autoPlanRoute} from './auto-route.js';
import {createReview} from './review.js';
import {prepareFull} from './full-score.js';
import {SIZE,TILE_STEP,RUN_SPEED,WALK_SPEED,isAlignedTile,pitches,defaults,targets,straightLength,straightPath,segments,routeLength,locate,simulate,compare,arrange,overlaps,metrics,groupOnsets} from './model.js';
import {buildDualTrack,autoChordsForScore} from './chord-track.js';
import {parseMidiBuffer,clipFromScore,cutMiddleRange,silenceMiddleRange,cropClipRange,shiftRangePitch,editPianoDocByTime,convertClipToJianpu} from './song-import.js';
import {browserMelody} from './audio-pitch-worker.js';
import {isLocalStudio} from './studio-access.js';
import {createTimeline} from './timeline.js';
import {examples,exampleScore,resolveExample,titleKey} from './examples.js';
import {icon} from './icons.js';
import {enhanceAllMenus,closeMenus} from './select-menu.js';
import {createMap} from './map.js';
import {tileFace,tileFaces} from './tile-face.js';
import {ensureSkeleton,seedSerpentineSkeleton,fitSkeletonLength,appendSkeletonPoint,removeSkeletonNode} from './route-skeleton.js';
import {initSideDrawers} from './side-drawers.js';
import {chooseGridTempo,snapScoreToGrid} from './rhythm-grid.js';
import * as audio from './sound.js';

const $=id=>document.getElementById(id);
document.querySelectorAll('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i));

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,n=2)=>Number(v.toFixed(n)).toString(),tid=id=>'T'+String(id).padStart(2,'0');
const bFmt=v=>fmt(v/SIZE,2);
const note=p=>'<i class="swatch" style="background:'+pitches[p][2]+'"></i>'+pitches[p][0]+' · '+pitches[p][1];

let wholeManifest={},wholeLibraryNotice='',savedSongs=[],editionRequest=0,conversion='source',converted=null,convertedLower=[];
const wholeDocs=new Map();
let currentPage=1,pianoDoc=null,pianoPart=null,pianoFrom=1,pianoTo=2,suggestedChords=false;
const isStudioOriginal=()=>pianoDoc?.format==='studio-score';
const pianoLabels={'hear-upper':'听上谱表','hear-lower':'听下谱表','hear-both':'听原谱合奏','hear-tiles':'听双轨跑砖'};
let cfg={...defaults},ex,mode='compact',customPath=[],path=[],baseScore,score,plan,lockedTiles=null;
let restricted=false,painted=new Map(),brush='paint',areaShape='rect',stroke=null;
let chordVoicing='arpeggio',useCustomLimits=false;
let edit=false,selected=null,tab='tiles',history=[],originalBpm=defaults.bpm,defaultSpeed=defaults.speed,sourceName='',playing=null,recRows=null,invalid=false,playVersion=0;
let userTradeoff=null,compactCache,compactJob,tempoJob,visitCounts=new Map(),staffMarks=new Map();
let autoStops=false,stopResult=null;
let comparisonDoc=null,eightComparison=null;
let rawClip=null,activeClip=null,clipModified=false,importedAudio=null,timeline=null,musicBoxStrip=null,pendingConvert=false,milpRouteJob=null;
let clipEditStack=[],originalSongSnapshot=null;
// Half-brick rhythm lock: at walking speed one lattice step is 350 ms, so pick a tempo
// whose rhythm lands on even cells (eighth = half brick -> 85.8 BPM). On by default for walking.
const gridLock={walk:true,run:false};
// Preserve the timing of an already optimized score unless the user opts
// into snapping. Keep that choice separate from other projects.
let tileGridLock={walk:false,run:false};
const currentLock=()=>pianoDoc?.tileSpeed?tileGridLock:gridLock;
let bpmBeforeLock=null,lockInfo=null;

function syncConvertBtnLabel(){
  if(!$('convert-btn'))return;
  $('convert-btn').textContent=pendingConvert||activeClip?.kind==='audio'||activeClip?.kind==='midi'?'转为简谱':'应用裁剪重排';
}

function setPendingConvert(pending){
  useWrittenMelody=false;
  pendingConvert=!!pending;
  syncTransposition();
  if($('jianpu-stage'))$('jianpu-stage').hidden=pendingConvert;
  if($('pending-convert-banner'))$('pending-convert-banner').hidden=!pendingConvert;
  if($('direct-jianpu'))$('direct-jianpu').hidden=!pendingConvert;
  if($('step-badge-1'))$('step-badge-1').className='step-pill '+(pendingConvert?'active':'done');
  if($('step-badge-2'))$('step-badge-2').className='step-pill '+(pendingConvert?'':'active');
  syncConvertBtnLabel();
}
if($('direct-jianpu'))$('direct-jianpu').onclick=()=>{setPendingConvert(false);$('score').focus()};

let duetMode='source',duet=null,savedSourceLayout=null;
for(const id of ['duet-mode','preview-duet-mode'])$(id).replaceChildren(...Object.entries(DUET_MODES).map(([k,[name]])=>new Option(name,k)));

const entryQuery=new URL(location.href).searchParams;
let jumpToBar=Number(entryQuery.get('bar')),jumpExample=entryQuery.get('example');
let inspectedBars=[],barIndex=0,viewSegs=null,viewPath=null,visibleField=null;
let map,review,sideDrawers=null,fullData,fullFrom=1,fullTo=136,loadVersion=0;

function goPage(p,refit=true){
  closeMenus();
  const nextPage=Math.max(1,Math.min(3,Number(p)||1));
  if(nextPage>1&&isStudioOriginal()){
    const open=$('transpose-open');
    if(open.hidden){
      $('transpose-status').textContent='当前是原调原谱。请先移调并另存八音谱，再打开八音版规划路线。';
      $('transpose-selection').focus();
    }else open.focus();
    $('transpose-panel').scrollIntoView({block:'center'});
    return;
  }
  if(nextPage>1&&pendingConvert&&activeClip&&!pianoDoc){
    convertActiveClip();
    if(pendingConvert)return;
  }
  currentPage=nextPage;
  if(playing==='clip'||playing==='p1'||playing==='converted'||playing==='duet-solo'||playing==='held'||$('stand').getAttribute('aria-pressed')==='true'||pianoLabels[playing])stop();
  document.body.dataset.page=String(currentPage);
  document.querySelectorAll('[data-goto]').forEach(b=>{
    const on=Number(b.dataset.goto)===currentPage;
    b.classList.toggle('active',on);
    b.setAttribute('aria-current',on?'step':'false');
  });
  if(currentPage===1){
    requestAnimationFrame(()=>{timeline?.draw();musicBoxStrip?.draw()});
  }else{
    if(currentPage===3&&edit)finishArea();
    requestAnimationFrame(()=>refit?map?.fit():map?.draw());
  }
}
document.querySelectorAll('[data-goto]').forEach(b=>b.onclick=()=>goPage(b.dataset.goto));
$('to-page-2').onclick=()=>goPage(2);
$('back-page-1').onclick=()=>goPage(1);
$('to-page-3').onclick=()=>goPage(3);
$('back-page-2').onclick=()=>goPage(2);

const handPresets={balanced:handDefaults,tiles:{...handDefaults,priority:'tiles'},roomy:{...handDefaults,minRun:12,maxTurns:75,maxArea:85000,priority:'turns'}};
let handLimits={...(handPresets[entryQuery.get('handPreset')]??handDefaults)};
const renderLimits=fields=>fields.map(([key,label,unit,min,max])=>'<label><span>'+label+'<em>'+unit+'</em></span><input id="limit-'+key+'" name="'+key+'" type="number" min="'+min+'" max="'+max+'" step="1" required value="'+handLimits[key]+'"></label>').join('');
$('hand-fields').innerHTML=renderLimits(handFields.slice(0,4));
$('hand-extra-fields').innerHTML=renderLimits(handFields.slice(4));

function toggleHandDrawer(force){
  const drawer=$('hand-drawer'),btn=$('toggle-hand-drawer');
  const next=force??!drawer.classList.contains('open');
  drawer.classList.toggle('open',next);
  btn.setAttribute('aria-expanded',String(next));
  btn.classList.toggle('active',next);
  btn.querySelector('span').textContent=next?'收起限制':'场地限制';
}
$('toggle-hand-drawer').onclick=()=>toggleHandDrawer();

function applyPreset(limits,useLim=true){
  for(const [k] of handFields)$('limit-'+k).value=limits[k];
  $('hand-priority').value=limits.priority;
  useCustomLimits=useLim;
  $('hand-controls').requestSubmit();
}
$('reset-hand').onclick=()=>{useCustomLimits=false;for(const [k] of handFields)$('limit-'+k).value=handDefaults[k];$('hand-priority').value='balanced';$('hand-draft').textContent='';compactCache=null;lockedTiles=null;history=[];rebuild(true)};
$('slower-turns').onclick=()=>applyPreset(handPresets.roomy,true);
$('hand-priority').value=handLimits.priority;
function handHint(){
  const v=$('limit-minRun').valueAsNumber;
  $('hand-seconds').textContent=Number.isFinite(v)?'最短直跑 '+bFmt(v)+' 砖（约 '+fmt(v/cfg.speed,2)+' 秒）':'';
}
$('hand-controls').oninput=()=>{
  toggleHandDrawer(true);
  $('hand-draft').textContent='点「应用限制」按新条件生成';
  handHint();
};
$('hand-controls').onsubmit=e=>{
  e.preventDefault();
  if(!$('hand-controls').reportValidity())return;
  try{handLimits=handConstraints({...Object.fromEntries(handFields.map(([key])=>[key,$('limit-'+key).valueAsNumber])),priority:$('hand-priority').value});useCustomLimits=true}
  catch(err){$('hand-draft').textContent=err.message;return}
  $('hand-draft').textContent='';compactCache=null;lockedTiles=null;history=[];rebuild(true);
};

$('regen-auto').onclick=()=>{
  mode='compact';edit=false;compactCache=null;lockedTiles=null;selected=null;
  rebuild(true);
  if(!restricted)hint('按当前策略规划路径');
};

function policyArgs(){
  const strategy=$('field-policy').value||'balanced';
  return {strategy,preference:$('plan-tradeoff').value,useLimits:useCustomLimits,limits:handLimits};
}
$('plan-tradeoff').onchange=()=>{userTradeoff=$('plan-tradeoff').value;compactCache=null;lockedTiles=null;rebuild(true)};
function syncPolicyPills(){
  const val=$('field-policy').value;
  document.querySelectorAll('[data-policy]').forEach(b=>{
    const on=b.dataset.policy===val;
    b.classList.toggle('active',on);
    b.setAttribute('aria-pressed',String(on));
  });
}
document.querySelectorAll('[data-policy]').forEach(b=>b.onclick=()=>{
  mode='compact';edit=false;
  $('field-policy').value=b.dataset.policy;
  $('field-policy').dispatchEvent(new Event('change'));
});

function modal(title,body,cls=''){
  closeMenus();
  $('dialog').className=cls;
  $('dialog-title').textContent=title;
  $('dialog-body').innerHTML=body;
  if(!$('dialog').open)$('dialog').showModal();
}
$('close').onclick=()=>$('dialog').close();
$('dialog').onclick=e=>{if(e.target===$('dialog'))$('dialog').close()};
$('close-review').onclick=()=>{review?.pause();$('review').hidden=true};
function hint(text){$('hint').textContent=text}

function syncSliders(){
  if($('bpm-slider'))$('bpm-slider').value=Math.max(40,Math.min(220,cfg.bpm));
  if($('speed-slider'))$('speed-slider').value=Math.max(3,Math.min(40,cfg.speed));
  const gaitLabel=Math.abs(cfg.speed-WALK_SPEED)<0.08?'走路 · ':Math.abs(cfg.speed-RUN_SPEED)<0.08?'跑步 · ':'';
  if($('speed-bricks'))$('speed-bricks').textContent='（'+gaitLabel+bFmt(cfg.speed)+' 砖/秒）';
  document.querySelectorAll('[data-speed]').forEach(b=>{
    const on=Math.abs(Number(b.dataset.speed)-cfg.speed)<0.05;
    b.classList.toggle('active',on);
    b.setAttribute('aria-pressed',String(on));
  });
}
function syncCfg(){
  for(const key of Object.keys(defaults)){
    if($(key))$(key).value=cfg[key];
  }
  $('conv-bpm').value=cfg.bpm;
  timeline?.setBpm(cfg.bpm);
  syncSliders();
}

const gridLockActive=()=>!ex?.times&&currentLock()[cfg.speed<=8.5?'walk':'run'];
// Called at the top of rebuild(): pick the lattice-exact tempo from the written onsets.
function applyGridLockTempo(){
  lockInfo=null;
  const notes=baseScore?.notes;
  if(gridLockActive()&&notes?.length){
    const prefer=bpmBeforeLock??cfg.bpm;
    const pick=chooseGridTempo(notes,cfg.speed,prefer);
    if(pick){
      if(bpmBeforeLock===null)bpmBeforeLock=cfg.bpm;
      if(Math.abs(cfg.bpm-pick.bpm)>1e-6){cfg.bpm=pick.bpm;syncCfg()}
      lockInfo={...pick,from:bpmBeforeLock};
      return;
    }
  }
  if(bpmBeforeLock!==null){cfg.bpm=bpmBeforeLock;bpmBeforeLock=null;syncCfg()}
}
function syncGridLockNote(){
  const el=$('grid-lock-note'),box=$('grid-lock');if(!el)return;
  const walking=cfg.speed<=8.5,stepMs=Math.round(TILE_STEP*1000/cfg.speed);
  if(box){box.checked=currentLock()[walking?'walk':'run'];box.disabled=!!ex?.times}
  if(lockInfo){
    const unit=TILE_STEP/lockInfo.cpb;
    const name=Math.abs(unit-.5)<1e-9?'八分音符':Math.abs(unit-.25)<1e-9?'十六分音符':Math.abs(unit-1)<1e-9?'四分音符':Math.abs(unit-1/3)<1e-9?'三连音八分':'每 '+fmt(unit,3)+' 拍';
    const r=lockInfo.report||{};
    const changes=[r.moved?'挪位 '+r.moved+' 处':'',r.merged?'并拍 '+r.merged+' 处':'',r.thinned?'减伴奏 '+r.thinned+' 音':'',r.dropped?'舍弃 '+r.dropped+' 音':''].filter(Boolean).join('，');
    el.textContent='锁拍 '+fmt(lockInfo.bpm,2)+' BPM：'+name+' = 半砖（'+stepMs+' ms）'+(Math.abs(lockInfo.from-lockInfo.bpm)>.05?'，原 '+fmt(lockInfo.from,1)+' BPM':'')+(changes?' · '+changes:' · 节奏零偏差');
  }else el.textContent=walking?'未锁拍：步行时半砖 = '+stepMs+' ms，起音最多偏 '+Math.round(stepMs/2)+' ms':'半砖 = '+stepMs+' ms，按谱速编排';
}

// Timeline integration (DAW Zoom / Scrub / Fine Trim + OpenNBS Piano-Roll Note Editor)
function syncTimelineControls(st){
  if(!st||!activeClip)return;
  if(document.activeElement!==$('trim-start'))$('trim-start').value=fmt(st.trimStart,2);
  if(document.activeElement!==$('trim-end'))$('trim-end').value=fmt(st.trimEnd,2);
  $('trim-end').max=fmt(activeClip.duration,2);
  if($('tl-zoom')&&document.activeElement!==$('tl-zoom'))$('tl-zoom').value=st.zoom;
  if($('tl-zoom-val'))$('tl-zoom-val').textContent=fmt(st.zoom,1)+'×';
  if($('tl-del-note'))$('tl-del-note').disabled=!st.selectedNote||activeClip.kind==='piano';
  if($('tl-undo-note'))$('tl-undo-note').disabled=!st.canUndo;
  if($('set-in-playhead'))$('set-in-playhead').disabled=st.playhead===null||st.playhead>=st.trimEnd-0.05;
  if($('set-out-playhead'))$('set-out-playhead').disabled=st.playhead===null||st.playhead<=st.trimStart+0.05;
  if($('tl-note-info')){
    $('tl-note-info').textContent=st.selectedNote
      ?'已选音符 '+midiName(st.selectedNote.midi)+' · 起音 '+fmt(st.selectedNote.startSec,2)+'s · 时长 '+fmt(st.selectedNote.durSec,2)+'s（上下拖改音高，左右拖改起音，右键删除）'
      :'双击轨道空白新增音符 · 上下拖音块改音高 · 左右拖改起音 · 拖右边缘改音长 · 右键删除';
  }
  const hasSel=!!(st.sel&&st.sel[1]-st.sel[0]>=0.04);
  for(const id of ['trim-to-sel','cut-sel','silence-sel','sel-up','sel-down'])if($(id))$(id).disabled=!hasSel;
  if($('undo-clip'))$('undo-clip').disabled=!clipEditStack.length&&!st.canUndo;
  $('reset-clip').disabled=!clipModified&&!clipEditStack.length&&!st.canUndo&&(st.trimStart<=0.01&&st.trimEnd>=activeClip.duration-0.02);
  $('sel-info').textContent=hasSel
    ?'已选 '+fmt(st.sel[0],2)+'s – '+fmt(st.sel[1],2)+'s（共 '+fmt(st.sel[1]-st.sel[0],2)+'s · 按 Delete 切除）'
    :st.playhead!==null?'播放头 '+fmt(st.playhead,2)+'s'
    :'拖动轨道框选要裁掉的段落';
}

function captureTimelineSnapshot(){
  return {
    activeClip:activeClip?structuredClone(activeClip):null,
    pianoDoc:pianoDoc?structuredClone(pianoDoc):null,
    pianoFrom,
    pianoTo,
    ex:ex?{...ex}:null,
    sourceName,
    scoreText:$('score').value,
    accText:$('accompaniment').value,
    thirds:$('thirds').checked,
    bpm:cfg.bpm,
    pendingConvert,
    clipModified
  };
}
function pushTimelineHistory(){
  const snap=captureTimelineSnapshot();
  if(!originalSongSnapshot)originalSongSnapshot=structuredClone(snap);
  clipEditStack.push(snap);
  if(clipEditStack.length>40)clipEditStack.shift();
}
function restoreTimelineSnapshot(snap){
  if(!snap)return;
  stop();
  ex=snap.ex;
  sourceName=snap.sourceName;
  cfg.bpm=snap.bpm;syncCfg();
  pianoDoc=snap.pianoDoc?structuredClone(snap.pianoDoc):null;
  keyMemo=null;
  if(pianoDoc){
    setPianoRange(snap.pianoFrom,snap.pianoTo);
  }else{
    pianoPart=null;
    $('score').value=snap.scoreText;
    $('accompaniment').value=snap.accText;
    $('thirds').checked=snap.thirds;
  }
  activeClip=snap.activeClip?structuredClone(snap.activeClip):null;
  clipModified=snap.clipModified;
  setPendingConvert(snap.pendingConvert);
  compactCache=null;lockedTiles=null;history=[];
  rebuild(true);
  if(activeClip)timeline.setClip(activeClip,false);
  else setClipFromCurrentScore(false);
}
function undoTimelineEdit(){
  if(timeline.getState().canUndo){
    timeline.undo();
    return;
  }
  const snap=clipEditStack.pop();
  if(snap)restoreTimelineSnapshot(snap);
}

function updatePianoDocument(nextDoc){
  if(!isStudioOriginal()){
    const keyMode=fitMode==='phrase'?'phrase':'playable',effManual=fitMode==='phrase'?null:manualKey;
    const prevKey=keyMemo?.key||chooseTileKey(pianoDoc.notes,pianoDoc.tileTranspose||0,effManual,{measures:pianoDoc.measures,mode:keyMode});
    keyMemo={doc:nextDoc,manual:effManual,mode:keyMode,key:prevKey};
  }
  pianoDoc=nextDoc;
  if(ex)ex={...ex,pianoDocument:pianoDoc,completeFile:false,window:[1,pianoDoc.measures.length],practiceWindow:null};
  setPianoRange(1,pianoDoc.measures.length);
}
function applyEditedPianoDoc(nextDoc,actionLabel){
  if(!nextDoc||nextDoc===pianoDoc)return;
  updatePianoDocument(nextDoc);
  clipModified=true;
  compactCache=null;lockedTiles=null;history=[];
  rebuild(true);
  const c={kind:'piano',bpm:cfg.bpm,duration:pianoPart.beats*60/cfg.bpm,notes:referenceEvents(pianoPart,cfg.bpm).map(e=>({...e,startSec:e.time,durSec:e.duration})),peaks:[]};
  activeClip=c;
  $('clip-meta').textContent=(sourceName||'当前乐谱')+' · '+actionLabel+' · '+fmt(c.duration,1)+'s（'+pianoPart.source.length+' 音）';
  timeline.setClip(activeClip,false);
}

function executeSelectionAction(action,explicitRange=null){
  const range=explicitRange||timeline.getState().sel;
  if(!range||!activeClip||range[1]-range[0]<0.03)return;
  const [a,b]=range;
  stop();
  pushTimelineHistory();

  if(pianoDoc){
    const opMap={cut:['cut','已切除拼接'],silence:['silence','已清空选区'],crop:['crop','已裁剪保留选区']};
    const [op,label]=opMap[action]||opMap.cut;
    const nextDoc=editPianoDocByTime(pianoDoc,pianoFrom,pianoTo,cfg.bpm,op,a,b);
    applyEditedPianoDoc(nextDoc,label);
    return;
  }

  // Ensure both melody and any active accompaniment/chord track are cut synchronously
  const hasAccText=!!$('accompaniment').value.trim();
  if(!pendingConvert&&(activeClip.kind==='score'||hasAccText)){
    if(activeClip.kind==='score'&&!clipModified){
      activeClip=clipFromScore(score,cfg.bpm);
    }else if(hasAccText&&!activeClip.notes.some(n=>n.hand===1)){
      const backing=clipFromScore(score,cfg.bpm).notes.filter(n=>n.hand===1);
      activeClip={...activeClip,notes:[...activeClip.notes.map(n=>({...n,hand:0})),...backing].sort((x,y)=>x.startSec-y.startSec||x.hand-y.hand)};
    }
  }
  if(action==='cut'){
    activeClip=cutMiddleRange(activeClip,a,b);
  }else if(action==='silence'){
    activeClip=silenceMiddleRange(activeClip,a,b);
  }else if(action==='crop'){
    activeClip=cropClipRange(activeClip,a,b);
  }
  clipModified=true;
  timeline.setClip(activeClip,false);
  if(!pendingConvert){
    const dual=activeClip.kind==='score'||hasAccText||activeClip.notes.some(n=>n.hand===1);
    convertActiveClip({preservePolyphony:dual});
    timeline.setClip(activeClip,false);
  }else{
    $('clip-meta').textContent=(sourceName||'当前片段')+' · '+fmt(activeClip.duration,1)+'s · '+activeClip.notes.length+' 音 · 点击「转为简谱」生效';
  }
}

musicBoxStrip=createMusicBoxStrip($('music-box-strip'));
timeline=createTimeline($('timeline'),syncTimelineControls,{
  onNoteAudition(midi){
    if(!playing)audio.play([{midi,time:0,duration:0.24,hand:0}],0.28,null,null,true).catch(()=>{});
  },
  onNotesEdited(){
    clipModified=true;
    if(pianoDoc&&activeClip){
      const nextDoc=editPianoDocByTime(pianoDoc,pianoFrom,pianoTo,cfg.bpm,'syncNotes',0,0,activeClip.notes);
      updatePianoDocument(nextDoc);
      compactCache=null;lockedTiles=null;history=[];
      rebuild(true);
      $('clip-meta').textContent=(sourceName||'当前乐谱')+' · '+activeClip.notes.length+' 音（已修音重排）';
      return;
    }
    if(activeClip)$('clip-meta').textContent=(sourceName||'当前片段')+' · '+activeClip.notes.length+' 音（已修音）'+(pendingConvert?' · 点击「转为简谱」生效':'');
    if(!pendingConvert&&!pianoDoc&&activeClip)convertActiveClip({preservePolyphony:activeClip.kind==='score'});
  },
  onSelectionAction(action,range){
    executeSelectionAction(action,range);
  },
  onUndoRequest(){
    undoTimelineEdit();
  }
});

document.querySelectorAll('[data-tl-tool]').forEach(btn=>{
  btn.onclick=()=>{
    const nextTool=btn.dataset.tlTool;
    document.querySelectorAll('[data-tl-tool]').forEach(b=>b.classList.toggle('active',b===btn));
    $('tl-note-bar').hidden=nextTool!=='note';
    $('timeline-stage').classList.toggle('is-piano-roll',nextTool==='note');
    timeline.setTool(nextTool);
  };
});
$('tl-snap').onchange=()=>timeline.setSnap(Number($('tl-snap').value)||0);
$('tl-zoom').oninput=()=>timeline.setZoom(Number($('tl-zoom').value)||1);
$('tl-zoom-in').onclick=()=>timeline.zoomIn();
$('tl-zoom-out').onclick=()=>timeline.zoomOut();
$('tl-focus-start').onclick=()=>timeline.focusStart();
$('tl-zoom-fit').onclick=()=>timeline.resetZoom();
$('tl-del-note').onclick=()=>timeline.deleteSelectedNote();
$('tl-undo-note').onclick=()=>timeline.undo();
$('nudge-start-back').onclick=()=>{
  if(!activeClip)return;
  const st=timeline.getState(),next=Math.max(0,st.trimStart-0.05);
  timeline.setPlayhead(next);timeline.setTrim(next,st.trimEnd);
};
$('nudge-start-fwd').onclick=()=>{
  if(!activeClip)return;
  const st=timeline.getState(),next=Math.min(st.trimEnd-0.05,st.trimStart+0.05);
  timeline.setPlayhead(next);timeline.setTrim(next,st.trimEnd);
};
$('set-in-playhead').onclick=()=>{
  if(!activeClip)return;
  const st=timeline.getState();
  if(st.playhead!==null&&st.playhead<st.trimEnd-0.05)timeline.setTrim(st.playhead,st.trimEnd);
};
$('set-out-playhead').onclick=()=>{
  if(!activeClip)return;
  const st=timeline.getState();
  if(st.playhead!==null&&st.playhead>st.trimStart+0.05)timeline.setTrim(st.trimStart,st.playhead);
};
$('conv-bpm').oninput=()=>timeline.setBpm(Number($('conv-bpm').value)||cfg.bpm);

function setClipFromCurrentScore(keepImported=false,resetHistory=true){
  if(keepImported&&(activeClip?.kind==='audio'||activeClip?.kind==='midi'))return;
  importedAudio=null;
  const c=pianoDoc?{kind:'piano',bpm:cfg.bpm,duration:pianoPart.beats*60/cfg.bpm,notes:referenceEvents(pianoPart,cfg.bpm).map(e=>({...e,startSec:e.time,durSec:e.duration})),peaks:[]}:clipFromScore(score||baseScore,cfg.bpm);
  rawClip=structuredClone(c);
  activeClip=c;
  clipModified=false;
  if(resetHistory){clipEditStack=[];originalSongSnapshot=null}
  syncTransposition();
  syncConvertBtnLabel();
  $('clip-meta').textContent=(sourceName||'当前简谱')+' · '+fmt(c.duration,1)+'s'+(pianoDoc?' · 绿：'+(pianoDoc.labels?.[0]||'上谱表')+' / 黄：'+(pianoDoc.labels?.[1]||(pianoDoc.labels?'第二轨':'下谱表')):'');
  timeline.setClip(activeClip,false);
}

$('trim-start').onchange=()=>{
  if(!activeClip)return;
  const st=timeline.getState();
  timeline.setTrim(Number($('trim-start').value)||0,st.trimEnd);
};
$('trim-end').onchange=()=>{
  if(!activeClip)return;
  const st=timeline.getState();
  timeline.setTrim(st.trimStart,Number($('trim-end').value)||activeClip.duration);
};

const transposeModes=isLocalStudio?[
  ['interval','音程优先 · 整句移八度 + YuE2 局部改编'],
  ['protect','程序 · 保主旋律'],
  ['yue2_down','YuE2 整段降调 · 锁定走向'],
  ['yue2','程序 + YuE2 局部复核'],
  ['classic','原程序 · 轮廓优先']
]:[];
transposeModes.push(['browser','浏览器 · 自动选调']);
$('transpose-mode').replaceChildren(...transposeModes.map(([id,title])=>new Option(title,id)));
let transposing=false,transposeSource,transposeUrl,useWrittenMelody=false;
function currentSelection(bpm){
  const cut=timeline.getState();
  const leadHand=pendingConvert?'auto':$('melody-source').value;
  let part=pianoDoc?pianoPart:null;
  if(!pianoDoc&&(activeClip.kind==='score'&&!clipModified||useWrittenMelody)&&!ex?.times){
    if(baseScore.originalNotes){
      part={source:baseScore.originalNotes,measures:baseScore.measures};
    }else{
      const lead=$('score').value,backing=$('accompaniment').value;
      // Read accidentals and octave markers before the eight-key editor
      // drops unplayable notes. Chord symbols are not a numbered staff.
      let doc;
      try{doc=readNumberedFile(writeNumberedFile('选段',bpm,lead,backing))}
      catch{doc=readNumberedFile(writeNumberedFile('选段',bpm,lead))}
      part={source:doc.notes,measures:doc.measures};
      if(useWrittenMelody&&activeClip.kind!=='score'){
        cut.trimStart=0;
        cut.trimEnd=doc.beats*60/bpm;
      }else if(!cut.trimEnd||cut.trimEnd>=activeClip.duration-1e-5)cut.trimEnd=doc.beats*60/bpm;
    }
  }
  return tileSelection({...cut,part,clip:activeClip,bpm,leadHand});
}

function transposeHint(){
  if($('transpose-mode').value==='browser')return '浏览器内适配 C4–C5，保留选段起音和时值。音频留在这台设备上。';
  if($('transpose-mode').value==='interval')return '先等距移调，再整句移八度。只让 YuE2 改编放不下的乐句，原谱保留。';
  if($('transpose-mode').value==='yue2_down')return 'YuE2 对比整段降调。保轮廓 MIDI 可用黑键，八音砖版只用白键。';
  return '按当前选段自动选调，主旋律优先，重新编配伴奏。';
}

function syncTransposition(){
  const isTile=pianoDoc?.format==='star-tile';
  const source=isStudioOriginal()?pianoPart:pianoDoc||activeClip;
  $('download-studio-score').hidden=!isStudioOriginal();
  $('transpose-selection').hidden=isTile;
  $('transpose-mode').closest('label').hidden=isTile||!isLocalStudio;
  if(source===transposeSource)return;
  transposeSource=source;
  hideTransposeLinks();
  if(transposeUrl)URL.revokeObjectURL(transposeUrl);
  const origin=pianoDoc?.provenance;
  const summary=isLocalStudio||origin?.transposeMode==='browser'?origin?.transposeSummary:null;
  $('transpose-status').textContent=isTile
    ? (summary||'已是八音谱')+' · 跳过自动移调'
    : transposeHint();
}

$('download-studio-score').onclick=()=>{
  if(!isStudioOriginal())return;
  const data=writeStudioScore(pianoDoc);
  const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  const a=document.createElement('a');
  a.download=data.title+'.score.json';a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};

function hideTransposeLinks(){
  for(const item of ['open','download','strict','uniform'])$('transpose-'+item).hidden=true;
}

$('transpose-mode').addEventListener('change',()=>{
  hideTransposeLinks();
  $('transpose-status').textContent=transposeHint();
});

$('transpose-selection').onclick=async()=>{
  if(transposing||pianoDoc?.format==='star-tile')return;
  const status=$('transpose-status'),btn=$('transpose-selection'),mode=$('transpose-mode');
  if(!activeClip)return void(status.textContent='请先导入音频、MIDI 或乐谱。');
  const source=pianoDoc||activeClip,started=Date.now();
  hideTransposeLinks();
  transposing=btn.disabled=mode.disabled=true;
  const label=mode.value==='interval'?'正在检查整句八度并为超出音域的乐句选音':mode.value==='yue2_down'?'本机 YuE2 正在比较整段降调候选':mode.value==='yue2'?'筛选短音并调用本机 YuE2 复核':'自动选调与编配';
  status.textContent=label+'…';
  const timer=setInterval(()=>{
    if(source===(pianoDoc||activeClip))status.textContent=label+' · 已等待 '+Math.floor((Date.now()-started)/1000)+' 秒';
  },1000);
  try{
    const bpm=pianoDoc||activeClip.kind==='score'||useWrittenMelody?cfg.bpm:Math.max(20,Math.min(400,Number($('conv-bpm').value)||cfg.bpm));
    const selection=currentSelection(bpm);
    const {doc,file,midi}=await transposeSelection({...selection,tile_mode:mode.value,
      title:(pianoDoc?.title||sourceName||'当前选段').slice(0,150),gait:cfg.speed<=8.5?'walk':'run'});
    if(source!==(pianoDoc||activeClip))return;
    if(JSON.stringify(selection)!==JSON.stringify(currentSelection(bpm))){
      status.textContent='移调期间选段已变化，请重新移调。';
      return;
    }
    const down=$('transpose-download'),open=$('transpose-open');
    if(transposeUrl)URL.revokeObjectURL(transposeUrl);
    down.href=transposeUrl=URL.createObjectURL(file);
    down.download=file.name;
    down.hidden=false;
    for(const kind of ['strict','uniform']){
      if(!midi?.[kind])continue;
      const a=$('transpose-'+kind);
      a.href='data:audio/midi;base64,'+midi[kind];
      a.download=doc.title+' · '+(kind==='strict'?'保轮廓':'等距移调')+'.mid';
      a.hidden=false;
    }
    open.hidden=true;
    const saved=await saveScoreFile(file,doc,ex?.workId||ex?.id||null).catch(()=>null);
    if(!saved){status.textContent=doc.provenance.transposeSummary+' · 无法保存到浏览器，请下载星砖包。';return}
    savedSongs=[saved,...savedSongs.filter(e=>e.id!==saved.id)];
    sideDrawers?.refreshExamples();
    if(source!==(pianoDoc||activeClip))return;
    open.href=new URL('./?example='+encodeURIComponent(saved.id)+'&page=1&key=0',document.baseURI).href;
    open.hidden=false;
    if(isStudioOriginal())syncPiano();
    status.textContent=doc.provenance.transposeSummary+' · 已另存，原谱不变';
  }catch(e){
    if(source===(pianoDoc||activeClip))status.textContent=e instanceof TypeError&&mode.value!=='browser'?'无法连接抄谱屋。也可切换到「浏览器 · 自动选调」。':e.message;
  }finally{
    clearInterval(timer);
    transposing=btn.disabled=mode.disabled=false;
  }
};

function convertActiveClip(opts={}){
  if(!activeClip)return;
  const {trimStart,trimEnd}=timeline.getState();
  if(pianoDoc){
    if(trimStart<=0.01&&trimEnd>=activeClip.duration-0.02)return;
    pushTimelineHistory();
    const nextDoc=editPianoDocByTime(pianoDoc,pianoFrom,pianoTo,cfg.bpm,'crop',trimStart,trimEnd);
    applyEditedPianoDoc(nextDoc,'已应用首尾裁剪');
    return;
  }
  const preservePolyphony=!!opts.preservePolyphony||activeClip.kind==='score';
  const targetBpm=Math.max(20,Math.min(400,Number($('conv-bpm').value)||activeClip.bpm||108));
  const res=convertClipToJianpu(activeClip,{
    trimStart,trimEnd,
    bpm:targetBpm,
    grid:preservePolyphony?'source':$('conv-grid').value,
    transpose:preservePolyphony?'0':$('conv-transpose').value,
    preservePolyphony
  });
  if(!res.text){
    $('clip-meta').textContent='选定区间内未检测到有效音符';
    return;
  }
  ex=null;
  cfg.bpm=targetBpm;originalBpm=targetBpm;syncCfg();
  $('score').readOnly=false;$('bpm').disabled=false;
  $('score').value=res.text;
  if(res.hasAccompaniment){
    $('accompaniment').readOnly=false;
    $('accompaniment').value=res.accompanimentText||'';
    $('thirds').checked=false;
  }
  mode='compact';customPath=[];edit=false;compactCache=null;
  lockedTiles=null;selected=null;history=[];
  setPendingConvert(false);
  const trText=res.keySections?.length>1?'（分段换挡 '+res.keySections.length+' 段）':res.shift?'（移调 '+(res.shift>0?'+':'')+res.shift+' 半音）':'';
  $('clip-meta').textContent='已转换 '+res.noteCount+' 音'+trText+(res.truncated?' · 简谱已截断，要保留整段请点「移调并另存八音谱」':'');
  rebuild(true);
}

$('convert-btn').onclick=()=>{
  if(!activeClip)return;
  if(!pendingConvert&&activeClip.kind==='score'){
    const {trimStart,trimEnd}=timeline.getState();
    if(trimStart>0.01||trimEnd<activeClip.duration-0.02){
      pushTimelineHistory();
      activeClip=cropClipRange(clipFromScore(score,cfg.bpm),trimStart,trimEnd);
      clipModified=true;
      convertActiveClip({preservePolyphony:true});
      timeline.setClip(activeClip,false);
      return;
    }
  }
  convertActiveClip();
};
$('trim-to-sel').onclick=()=>executeSelectionAction('crop');
$('cut-sel').onclick=()=>executeSelectionAction('cut');
if($('silence-sel'))$('silence-sel').onclick=()=>executeSelectionAction('silence');
if($('undo-clip'))$('undo-clip').onclick=undoTimelineEdit;
for(const [id,semi] of [['sel-up',12],['sel-down',-12]]){
  $(id).onclick=()=>{
    const {sel}=timeline.getState();
    if(!sel||!activeClip)return;
    pushTimelineHistory();
    if(pianoDoc){
      const nextDoc=editPianoDocByTime(pianoDoc,pianoFrom,pianoTo,cfg.bpm,'shiftPitch',sel[0],sel[1],semi);
      applyEditedPianoDoc(nextDoc,semi>0?'选区已升八度':'选区已降八度');
      return;
    }
    if(activeClip.kind==='score'&&!clipModified)activeClip=clipFromScore(score,cfg.bpm);
    activeClip=shiftRangePitch(activeClip,sel[0],sel[1],semi);
    clipModified=true;
    timeline.draw();
    syncTimelineControls(timeline.getState());
    if(!pendingConvert)convertActiveClip({preservePolyphony:activeClip.kind==='score'});
  };
}
$('reset-clip').onclick=()=>{
  if(originalSongSnapshot){
    const snap=structuredClone(originalSongSnapshot);
    clipEditStack=[];originalSongSnapshot=null;
    restoreTimelineSnapshot(snap);
    return;
  }
  if(!rawClip)return;
  stop();
  activeClip=structuredClone(rawClip);
  clipModified=false;
  timeline.setClip(activeClip,false);
  if(!pendingConvert&&(activeClip.kind==='audio'||activeClip.kind==='midi'))convertActiveClip();
};

// Page 1 global Delete / Backspace & Undo keyboard shortcuts for timeline range cuts
window.addEventListener('keydown',e=>{
  if(currentPage!==1||$('dialog')?.open)return;
  const tag=document.activeElement?.tagName;
  if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||document.activeElement===timeline && false)return;
  if(document.activeElement===$('timeline'))return; // handled by canvas.onkeydown
  if((e.key==='Delete'||e.key==='Backspace')&&activeClip){
    const st=timeline.getState();
    if(st.sel&&st.sel[1]-st.sel[0]>=0.04){
      e.preventDefault();
      executeSelectionAction(e.shiftKey?'silence':'cut',st.sel);
    }
  }else if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
    if(clipEditStack.length||timeline.getState().canUndo){
      e.preventDefault();
      undoTimelineEdit();
    }
  }
});

$('play-clip').onclick=async()=>{
  if(!activeClip)return;
  if(playing==='clip'){stop();return}
  stop();playing='clip';const version=playVersion;
  $('play-clip').innerHTML=icon('stop')+'<span>停止选段</span>';
  const {trimStart,trimEnd}=timeline.getState();
  const len=Math.max(0.05,trimEnd-trimStart);
  const syncHeads=t=>{const at=trimStart+t;timeline.setPlayhead(at);musicBoxStrip?.setPlayhead(at)};
  try{
    if(importedAudio&&activeClip.kind==='audio'&&pendingConvert){
      await audio.playAudioSlices(importedAudio,activeClip.slices||[[0,activeClip.duration]],trimStart,trimEnd,
        syncHeads,
        ()=>{if(version===playVersion)stop()});
    }else if(isStudioOriginal()){
      const seq=referenceEvents(pianoPart,cfg.bpm).filter(n=>n.time+n.duration>trimStart&&n.time<trimEnd).map(n=>{
        const start=Math.max(n.time,trimStart);
        return {...n,time:start-trimStart,duration:Math.min(n.time+n.duration,trimEnd)-start};
      });
      await audio.play(seq,len,syncHeads,()=>{if(version===playVersion)stop()},true);
    }else if(!pendingConvert&&!invalid&&(rawRunScore||score)?.notes?.length){
      const playScore=rawRunScore||score;
      const seq=audio.tileWindow(targets(playScore,cfg),trimStart,trimEnd);
      await audio.play(seq,len,syncHeads,()=>{if(version===playVersion)stop()});
    }else if(pianoDoc&&activeClip.kind==='piano'){
      const seq=referenceEvents(pianoPart,cfg.bpm).filter(n=>n.time>=trimStart&&n.time<trimEnd).map(n=>({...n,time:n.time-trimStart,duration:Math.min(n.duration,trimEnd-n.time)}));
      await audio.play(seq,len,syncHeads,()=>{if(version===playVersion)stop()},true);
    }else{
      const bpm=Math.max(20,Number($('conv-bpm')?.value)||activeClip.bpm||108);
      const clipped=(activeClip.notes||[]).filter(n=>n.startSec+(n.durSec??.4)>trimStart&&n.startSec<trimEnd);
      const srcNotes=clipped.map(n=>({midi:n.midi,hand:n.hand??0,beat:n.startSec*bpm/60,bar:Math.floor((n.startSec*bpm/60)/4)}));
      const key=chooseTileKey(srcNotes,0,null,{mode:'playable'});
      const proj=projectNoteSequence(srcNotes,key,true);
      const seq=audio.tileWindow(clipped.map((n,i)=>({time:n.startSec,duration:n.durSec,pitch:proj.items[i]?.pitch??0})),trimStart,trimEnd);
      await audio.play(seq,len,syncHeads,()=>{if(version===playVersion)stop()});
    }
  }catch{if(version===playVersion)stop()}
};

function resetDuet(){
  conversion='source';converted=null;convertedLower=[];$('melody-source').value='auto';
  duetMode='source';savedSourceLayout=null;$('duet-mode').value='source';
  $('duet-delay').value='0.5';$('duet-step').value='0.5';
}
function leavePiano(){pianoDoc=null;pianoPart=null;suggestedChords=false;resetDuet()}
function printedBar(i){
  if(pianoDoc?.format==='star-tile')return Number(pianoDoc.measures[i-1].label);
  if(!ex?.source||ex.completeFile)return i;
  const label=pianoDoc.measures[i-1]?.label;
  return label==='弱起'?0:Number(label);
}
function barIndexFor(value){
  if(pianoDoc?.format==='star-tile')return pianoDoc.measures.findIndex(m=>+m.label===value)+1;
  if(!ex?.source||ex.completeFile)return value;
  return pianoDoc.measures.findIndex((_,i)=>printedBar(i+1)===value)+1;
}
let rawRunScore=null,fitMode='playable',manualKey=null,activeFit=null,keyMemo=null,tileTexture='melody-first';
const isPlayableFit=m=>m==='playable'||m==='phrase';
const defaultTexture=item=>item?.pianoDocument?.format==='star-tile'?'full':item?.musicBox?'music-box':(item?.pianoExample||item?.pianoDocument||item?.imported)?'melody-first':'full';
const effectiveTexture=()=>(pianoDoc&&!isPlayableFit(fitMode))?'full':tileTexture;
function syncTextureButtons(){
  const active=conversion==='solo'?'solo':effectiveTexture();
  document.querySelectorAll('[data-texture]').forEach(btn=>{
    const on=btn.dataset.texture===active;
    btn.classList.toggle('active',on);
    btn.setAttribute('aria-pressed',String(on));
  });
}
for(let i=-12;i<=12;i++)$('score-key').add(new Option((i>0?'+':'')+i+' 半音',String(i)));
enhanceAllMenus();
function setFitControls(){
  $('score-fit').value=fitMode;$('score-key').value=manualKey===null?'auto':String(manualKey);
  $('score-key-wrap').hidden=fitMode==='strict'||fitMode==='phrase';
  syncTextureButtons();
}
function fitParams(url){
  if(pianoDoc&&fitMode!=='playable')url.searchParams.set('fit',fitMode);else url.searchParams.delete('fit');
  if(pianoDoc&&fitMode!=='strict'&&fitMode!=='phrase'&&manualKey!==null)url.searchParams.set('key',String(manualKey));else url.searchParams.delete('key');
  const defTex=defaultTexture(ex);
  if(tileTexture!==defTex)url.searchParams.set('texture',tileTexture);else url.searchParams.delete('texture');
}
document.querySelectorAll('[data-texture]').forEach(btn=>{
  btn.onclick=()=>{
    const next=btn.dataset.texture;
    if(!Object.hasOwn(TEXTURE_MODES,next))return;
    tileTexture=next;
    if(next!=='full'&&ex?.completeFile&&mode==='straight'&&!restricted)mode='compact';
    if(conversion!=='source'){conversion='source';converted=null;convertedLower=[];$('duet-mode').value='source';duetMode='source'}
    if(pianoDoc&&!isPlayableFit(fitMode)&&next!=='full'){
      fitMode='playable';setFitControls();applyPianoRange(pianoFrom,pianoTo);
    }else{
      syncTextureButtons();compactCache=null;lockedTiles=null;history=[];rebuild(true);
    }
    const url=new URL(location.href);fitParams(url);historyReplace(url);
  };
});
for(const id of ['score-fit','score-key'])$(id).onchange=()=>{
  fitMode=$('score-fit').value;
  if(!isPlayableFit(fitMode)&&ex?.completeFile&&pianoDoc?.notes.length>800&&!restricted)mode='straight';
  if(fitMode==='phrase'){$('score-key').value='auto';manualKey=null}
  else manualKey=$('score-key').value==='auto'?null:Number($('score-key').value);
  setFitControls();
  applyPianoRange(pianoFrom,pianoTo);const url=new URL(location.href);fitParams(url);historyReplace(url);
};
function setPianoRange(first,last){
  const keyMode=fitMode==='phrase'?'phrase':'playable',effManual=fitMode==='phrase'?null:manualKey;
  if(isStudioOriginal()){
    keyMemo=null;
  }else if(!keyMemo||keyMemo.doc!==pianoDoc||keyMemo.manual!==effManual||keyMemo.mode!==keyMode){
    keyMemo={doc:pianoDoc,manual:effManual,mode:keyMode,key:chooseTileKey(pianoDoc.notes,pianoDoc.tileTranspose||0,effManual,{measures:pianoDoc.measures,mode:keyMode})};
  }
  activeFit=isStudioOriginal()||fitMode==='strict'?null:{key:keyMemo.key,mode:fitMode};setFitControls();
  pianoPart=pianoSlice(pianoDoc,first,last,activeFit);pianoFrom=first;pianoTo=last;
  $('piano-from').min=$('piano-to').min=printedBar(1);$('piano-from').max=$('piano-to').max=printedBar(pianoDoc.measures.length);
  $('piano-from').value=printedBar(first);$('piano-to').value=printedBar(last);
  $('score').value=describeStaff(pianoPart,0);$('accompaniment').value=describeStaff(pianoPart,1);
}
function applyPianoRange(first,last){
  try{setPianoRange(first,last)}
  catch(e){$('piano-detail').textContent=e.message;return}
  compactCache=null;lockedTiles=null;history=[];rebuild(true);setClipFromCurrentScore(false);
}
$('piano-range').onclick=()=>applyPianoRange(barIndexFor($('piano-from').valueAsNumber),barIndexFor($('piano-to').valueAsNumber));
$('piano-whole').onclick=()=>{if(ex?.completeFile)applyPianoRange(1,pianoDoc.measures.length);else if(wholeManifest[ex?.id]||ex?.completeBuiltin)choose(ex.id)};
$('score-versions').onchange=()=>{
  sideDrawers?.clearActiveProject();
  return choose($('score-versions').value);
};
$('piano-edition').onclick=()=>choose(ex.id,ex.completeFile?'excerpt':'whole');
$('piano-long').onclick=()=>{if(ex?.window)applyPianoRange(...ex.window)};
$('piano-practice').onclick=()=>{if(ex?.practiceWindow)applyPianoRange(...ex.practiceWindow)};
$('piano-tempo').onclick=()=>{
  if(!pianoDoc?.bpm)return;$('bpm').value=(Math.abs(cfg.bpm-pianoDoc.bpm)<.06&&ex?.practiceBpm?ex.practiceBpm:pianoDoc.bpm).toFixed(1);
  $('bpm').dispatchEvent(new Event('input',{bubbles:true}));
};
function syncPiano(){
  syncTransposition();
  const original=isStudioOriginal();
  for(const id of ['voice-conversion','duet-tools','hear-tiles','p1-stepper'])$(id).hidden=original;
  $('piano-texture').closest('.piano-fit-controls').hidden=original;
  $('to-page-2').querySelector('span').textContent=original?'选择八音版本':'下一步：路线策略';
  document.body.toggleAttribute('data-piano',!!pianoDoc);$('piano-source').hidden=!pianoDoc;
  $('score').readOnly=!!pianoDoc;$('accompaniment').readOnly=!!pianoDoc;
  const [upperName,lowerName]=pianoDoc?.labels||['上谱表','下谱表'];
  $('upper-heading').textContent=pianoDoc?upperName+' · 原谱音符':'主旋律轨';
  $('lower-heading').textContent=pianoDoc?(lowerName||'未提供第二轨')+(lowerName?' · 原谱音符':''):'伴奏轨';
  pianoLabels['hear-upper']='听'+upperName;pianoLabels['hear-lower']='听'+(lowerName||'第二轨');
  for(const id of ['hear-upper','hear-lower'])$(id).textContent=pianoLabels[id];
  $('chord-origin').textContent=pianoDoc?'按谱读取。括号内为时值，单位为四分音符拍。':suggestedChords?'当前伴奏由旋律试配，未读取钢琴谱。':'和弦代号指定和声。要保留原谱的起音和先后，请导入双谱表 MusicXML。';
  if(!pianoDoc)return;
  $('piano-heading').textContent=original?'原调原谱 · 分轨试听':pianoDoc.attackOnly?'按原文件的两条琴轨试听':'按钢琴谱分轨试听';
  pianoLabels['hear-both']=pianoDoc.attackOnly?'听双琴编配':'听原谱合奏';$('hear-both').textContent=pianoLabels['hear-both'];
  const work=ex.workId||ex.id,hasWhole=Boolean(wholeManifest[work]||ex?.completeBuiltin),versions=[...(hasWhole?[{id:work,name:'已核对的曲库版本'}]:[]),...savedSongs.filter(e=>e.id===work||e.workId===work)];
  $('score-versions-wrap').hidden=versions.length<2;
  if(versions.length>1){$('score-versions').replaceChildren(...versions.map(e=>new Option(e.name+(e.fileName?' · '+e.pianoDocument.measures.length+' 小节':''),e.id)));$('score-versions').value=ex.id}
  $('piano-whole').hidden=!ex?.completeFile;
  $('piano-whole').setAttribute('aria-pressed',String(pianoFrom===1&&pianoTo===pianoDoc.measures.length));
  $('piano-edition').hidden=!(wholeManifest[ex?.id]||ex?.completeBuiltin);
  $('piano-edition').textContent=ex.completeFile?'查看练习节选':'载入整首版本';
  $('piano-credit').replaceChildren();
  if(ex?.pianoExample||ex?.source){
    const a=document.createElement('a');a.href=ex.source||'https://pianosoloist.app/songs/mozart-sonata-k545-1st';a.target='_blank';a.rel='noopener';a.textContent=ex.source?'查看谱源 · '+ex.credit+' · '+ex.edition:'查看原谱 · Piano: Soloist / musetrainer';$('piano-credit').append(a);
  }else $('piano-credit').textContent=ex?.fileName||sourceName;
  $('piano-tempo').hidden=original||!pianoDoc.bpm||pianoDoc.bpm<20||pianoDoc.bpm>400;
  $('piano-tempo').textContent=ex?.practiceBpm&&ex.practiceBpm!==pianoDoc.bpm&&Math.abs(cfg.bpm-pianoDoc.bpm)<.06?'练习速度 '+ex.practiceBpm+' BPM':'按谱速 '+(pianoDoc.bpm||'')+' BPM';
  const upper=pianoPart.source.filter(n=>!n.hand).length,lower=pianoPart.source.length-upper;
  if(ex.completeFile&&wholeManifest[ex.id]?.referenceUrl){
    const a=document.createElement('a');a.href=wholeManifest[ex.id].referenceUrl;a.target='_blank';a.rel='noopener';a.textContent=' 对照钢琴五线谱';$('piano-credit').append(a);
  }
  if(pianoDoc.writtenMeasures)$('piano-credit').append(' · 书写 '+pianoDoc.writtenMeasures+' 小节，已展开反复。');
  const printed=pianoPart.measures.map(m=>m.label);
  const passage=ex?.completeFile?(pianoFrom===1&&pianoTo===pianoDoc.measures.length?'整份已载入':'当前选段 '+pianoFrom+'–'+pianoTo)+' · 共 '+pianoDoc.measures.length+' 小节 / '+pianoDoc.notes.length+' 个原谱音。':ex?.source?'选中谱面小节 '+printed[0]+(printed.length>1?' 至 '+printed.at(-1):'')+'（可选 '+printedBar(1)+'–'+printedBar(pianoDoc.measures.length)+(printedBar(1)===0?'，0 为弱起':'')+'）。':'第 '+pianoFrom+'–'+pianoTo+' 小节（可选 1–'+pianoDoc.measures.length+'）。';
  for(const [id,range,label] of [['piano-long',ex?.window,'长段'],['piano-practice',ex?.practiceWindow,'跑砖练习段']]){
    const btn=$(id);btn.hidden=!range;if(!range)continue;
    const [a,b]=range,on=a===pianoFrom&&b===pianoTo;
    const beats=pianoDoc.measures[b-1].end-pianoDoc.measures[a-1].beat;
    btn.textContent=label+' · '+fmt(beats*60/cfg.bpm,1)+' 秒';btn.setAttribute('aria-pressed',String(on));btn.classList.toggle('active',on);
  }
  const shift=pianoPart.tileTranspose,keySecs=pianoPart.adaptation?.keySections;
  const shiftNote=keySecs?.length>1?'跑砖分 '+keySecs.length+' 段移调，原谱试听保持原调。':(shift?'跑砖两轨一同移 '+(shift>0?'+':'')+shift+' 半音，原谱试听保持原调。':'');
  $('piano-detail').textContent=passage+'选段时长 '+fmt(pianoPart.beats*60/cfg.bpm,1)+' 秒。'+upperName+' '+upper+' 音，'+(lowerName||'第二轨')+' '+lower+' 音。'+(pianoDoc.attackOnly?'两条琴轨按文件起音播放，音长为试听设置。':'原谱试听保留音区和时值，使用合成钢琴。')+(original?'原速 '+cfg.bpm+' BPM。':(pianoDoc.bpm?'谱中速度 '+pianoDoc.bpm+' BPM，':'')+'当前原谱试听为 '+cfg.bpm+' BPM。'+shiftNote+'地砖限 C4–C5，'+pianoPart.folded+' 音移了八度，'+pianoPart.merged+' 个同拍同砖音合并。')+(pianoPart.errors.length?pianoPart.errors.join(' '):'')+pianoDoc.warnings.join('。');
  if(duetMode!=='source')$('piano-detail').append(' 分谱与合奏按钮仍播放原谱，跑砖按钮使用当前试编。');
  $('hear-upper').disabled=!upper;$('hear-lower').disabled=!lower;$('hear-both').disabled=!pianoPart.source.length;
}
for(const id of Object.keys(pianoLabels))$(id).onclick=async()=>{
  if(!pianoDoc||$(id).disabled)return;
  if(playing===id){stop();return}stop();playing=id;$(id).textContent='停止';const version=playVersion;
  const tiles=id==='hear-tiles',seq=tiles?audio.tileWindow(plan.events,0,duration('sim')):referenceEvents(pianoPart,cfg.bpm,id==='hear-upper'?0:id==='hear-lower'?1:null);
  try{await audio.play(seq,tiles?duration('sim'):pianoPart.beats*60/cfg.bpm,t=>{const refT=tiles?referenceClock(t,score.adaptation):t;timeline.setPlayhead(refT);musicBoxStrip?.setPlayhead(refT);if(tiles)animateRun(playDistance(t))},()=>{if(version===playVersion)stop()},!tiles)}
  catch(e){if(version===playVersion){stop();$('piano-detail').textContent='试听未启动：'+e.message}}
};

async function choose(id,edition='whole',opts){
  const request=++editionRequest,saved=savedSongs.find(e=>e.id===id);
  if(saved)return load(saved,opts);
  if(String(id).startsWith('local-')){if(!ex)await load(examples[0],opts);modal('本机曲目未找到','<p>此文件保存在导入时的浏览器中。请在原浏览器打开，或重新导入文件。</p>');return}
  const entry=resolveExample(id),asset=wholeManifest[entry.id];
  if(edition==='excerpt')return load(entry,opts);
  if(!asset&&entry.completeBuiltin){
    return load({...entry,completeFile:true,pianoExample:false,window:null,practiceWindow:null,
      bpm:Math.round(Math.max(20,Math.min(400,entry.pianoDocument.bpm||entry.bpm))*10)/10},opts);
  }
  if(!asset)return load(entry,opts);
  try{
    let doc=wholeDocs.get(entry.id);
    if(!doc){
      const res=await fetch(new URL('../scores/whole/'+asset.file,import.meta.url));if(!res.ok)throw Error('本机全谱文件读取失败');
      const bytes=await res.arrayBuffer();
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
      if(digest!==asset.sha256)throw Error('全谱文件的校验值不匹配');
      const file=new File([bytes],asset.file);
      doc=asset.file.endsWith('.mid')?parseMidiBuffer(await file.arrayBuffer(),{whole:true}).pianoDocument:await readPianoFile(file);
      if(!doc?.notes.length||doc.measures.length!==asset.measures||doc.notes.length!==asset.notes||asset.handCounts.some((v,i)=>v!==doc.notes.filter(n=>n.hand===i).length))throw Error('整谱小节校验不符');
      doc={...doc,tileTranspose:asset.shift??0,provenance:{work:entry.id,title:entry.name,edition:asset.edition,url:asset.url}};
      if(asset.labels)doc.labels=asset.labels;
      if(asset.warning)doc.warnings=[...doc.warnings,asset.warning];
      if(asset.attackOnly)doc.attackOnly=true;
      wholeDocs.set(entry.id,doc);
    }
    if(request!==editionRequest)return;
    return load({...entry,pianoDocument:doc,completeFile:true,pianoExample:false,source:asset.url,credit:asset.credit||entry.credit||entry.name,
      edition:asset.edition,window:null,practiceWindow:null,bpm:Math.round(Math.max(20,Math.min(400,doc.bpm||entry.bpm))*10)/10},opts);
  }catch(err){if(request===editionRequest)modal('整谱未载入','<p class="help-text">'+esc(err.message)+'</p><div class="dialog-actions"><button type="button" class="primary" id="fallback-excerpt">打开已标明的练习节选</button></div>');if($('fallback-excerpt'))$('fallback-excerpt').onclick=()=>choose(id,'excerpt')}
}
async function importWhole(file,doc){
  let saved,notice='';++editionRequest;
  const k=titleKey(file.name.replace(/\.(mxl|xml|musicxml|midi?)$/i,'')),title=titleKey(doc.title||'');
  const known=examples.filter(e=>[e.name,e.id,...(e.aliases||[])].some(a=>titleKey(a)===k||title&&titleKey(a)===title));
  const workId=doc.format!=='studio-score'&&known.length===1?known[0].id:null;
  try{
    const rawHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
    const builtin=Object.entries(wholeManifest).find(([,a])=>a.sha256===rawHash);
    if(builtin){await choose(builtin[0]);$('clip-meta').textContent='曲库已有同一文件，已打开整首。';return}
    saved=await saveScoreFile(file,doc,workId,rawHash);savedSongs=[saved,...savedSongs.filter(e=>e.id!==saved.id)]}
  catch{notice='本次可以试听，浏览器未能保存曲谱。';saved={id:'imported-piano',name:file.name,pianoDocument:doc,imported:true,completeFile:true,bpm:Math.round(Math.max(20,Math.min(400,doc.bpm||97))*10)/10,text:''}}
  if(doc.format==='studio-score')sideDrawers?.clearActiveProject();
  await load(saved);
  $('clip-meta').textContent=notice||('已保存到本机 · '+file.name+' · '+doc.measures.length+' 小节');
  sideDrawers?.refreshExamples();
}

async function load(exNew,opts){
  const version=++loadVersion;
  if(exNew.full){
    try{
      if(!fullData){const r=await fetch(new URL('../scores/haruhikage.json',import.meta.url));if(!r.ok)throw Error();fullData=await r.json()}
      if(version!==loadVersion)return;
    }catch{
      if(version===loadVersion)modal('缺少全曲数据','<p class="help-text">请在项目目录运行 <code>/usr/bin/python3 scripts/import-haruhikage.py</code> 生成曲谱数据。</p>');
      return;
    }
    fullFrom=1;fullTo=fullData.bars;$('map-sharp').checked=true;$('full-fit').checked=true;
    $('bar-range').innerHTML='<option value="0">整首 '+fullData.bars+' 小节</option>'+Array.from({length:Math.ceil(fullData.bars/8)},(_,i)=>'<option value="'+(i*8+1)+'">'+(i*8+1)+'–'+Math.min(i*8+8,fullData.bars)+' 小节</option>').join('');
  }
  leavePiano();
  if(restricted)clearAreaParam();
  review?.pause();
  $('review').hidden=exNew.take===undefined;
  useCustomLimits=false;$('plan-tradeoff').value=userTradeoff??(exNew.hand?'route':'timing');
  const nextSpeed=exNew.speed??exNew.pianoDocument?.tileSpeed??defaults.speed;
  tileGridLock={walk:false,run:false};
  $('field-policy').value=exNew.hand?'balanced':(exNew.completeFile||exNew.imported)?'reuse':(exNew.source||exNew.pianoExample)?'balanced':(exNew.full&&exNew.compact?'shared':(exNew.compact&&(nextSpeed<=8.5||exNew.id==='loop-reuse'||exNew.id==='harmony-reuse'))?'reuse':'balanced');
  syncPolicyPills();barIndex=0;
  ex=exNew;cfg={...defaults,bpm:ex.bpm??(ex.full?fullData.bpm:defaults.bpm),speed:nextSpeed};bpmBeforeLock=null;syncCfg();originalBpm=ex.full?fullData.bpm:cfg.bpm;defaultSpeed=cfg.speed;sourceName=ex.name;
  autoStops=!!ex.pianoDocument?.autoStops;
  $('score').value=ex.text;$('accompaniment').value=ex.accompaniment||'';$('thirds').checked=!!ex.thirds;
  fitMode='playable';manualKey=ex.pianoDocument?.format==='star-tile'?0:null;activeFit=null;
  tileTexture=opts?.texture&&Object.hasOwn(TEXTURE_MODES,opts.texture)?opts.texture:defaultTexture(ex);
  if(!keyMemo||keyMemo.doc!==ex.pianoDocument)keyMemo=null;
  if(ex.pianoExample||ex.pianoDocument){
    pianoDoc=ex.completeFile?performedDocument(ex.pianoDocument):ex.pianoDocument||parsePianoXml(mozartXML);
    if(isStudioOriginal()){
      cfg.bpm=originalBpm=pianoDoc.bpm;
      syncCfg();
      $('transpose-mode').value='browser';
      goPage(1);
    }
    setPianoRange(...(ex.completeFile?[1,pianoDoc.measures.length]:ex.window||[1,Math.min(2,pianoDoc.measures.length)]));
  }
  restricted=false;painted=new Map();stroke=null;
  mode=ex.completeFile&&tileTexture==='full'&&pianoDoc?.notes.length>800?'straight':(ex.compact||ex.pianoDocument)?'compact':ex.path?'custom':'straight';customPath=structuredClone(ex.path||[]);
  selected=null;history=[];edit=false;lockedTiles=ex.tiles?structuredClone(ex.tiles):null;
  importedAudio=null;
  setPendingConvert(false);
  if($('dialog').open)$('dialog').close();
  hint(isStudioOriginal()?'原调原谱已载入，可先试听，按需另存八音谱。':'点击或拖动星砖可微调摆放位置');
  sideDrawers?.syncSourceTitle(sourceName);
  rebuild(true);
  setClipFromCurrentScore(false);
  const url=new URL(location.href);
  if(url.searchParams.has('sheet'))for(const k of ['sheet','style','start_bar','end_bar','melody_source','transpose','gait','tile_mode'])url.searchParams.delete(k);
  for(const k of ['duet','delay','step','library','convert','bpm','speed'])url.searchParams.delete(k);url.searchParams.set('example',ex.id);
  if(isStudioOriginal())url.searchParams.set('page','1');
  if((wholeManifest[ex.id]||ex.completeBuiltin)&&!ex.completeFile)url.searchParams.set('edition','excerpt');else url.searchParams.delete('edition');
  if(jumpToBar&&ex.id===jumpExample)url.searchParams.set('bar',String(jumpToBar));else url.searchParams.delete('bar');
  fitParams(url);historyReplace(url);
}
function historyReplace(url){window.history.replaceState(null,'',url)}

$('bar-range').onchange=()=>{
  fullFrom=+$('bar-range').value||1;
  fullTo=+$('bar-range').value?Math.min(fullFrom+7,fullData.bars):fullData.bars;
  lockedTiles=null;history=[];selected=null;rebuild(true);setClipFromCurrentScore(false);
};
for(const [id,bpm] of [['relax-tempo',72],['score-tempo',96]]){
  $(id).onclick=()=>{cfg.bpm=bpm;$('bpm').value=bpm;syncCfg();lockedTiles=null;history=[];rebuild(true);setClipFromCurrentScore(false)};
}
$('full-fit').onchange=$('map-sharp').onchange=()=>{lockedTiles=null;history=[];rebuild(true);setClipFromCurrentScore(false)};

const tileImages=pitches.map((_,i)=>tileFace(i).toDataURL());
function decorateTile(b,pitch){
  const [degree,name]=pitches[pitch],[syllable,,ink]=tileFaces[pitch];
  const img=document.createElement('img');
  img.src=tileImages[pitch];img.alt='';img.draggable=false;
  b.style.setProperty('--tile-ink',ink);
  b.title=degree+' · '+syllable+' · '+name;
  b.prepend(img);
}
const heldKeys=new Map();
function pressKey(id,pitch){
  if(heldKeys.has(id))return;
  if(playing!=='held'){stop();playing='held'}
  const other=[...heldKeys.values()].find(v=>v.pitch===pitch);
  const release=other?.release??audio.holdTile(pitch,()=>{stop();hint('音频采样未能播放')});
  heldKeys.set(id,{pitch,release});
  octaveKeys[pitch].classList.add('sounding');
  octaveKeys[pitch].setAttribute('aria-pressed','true');
}
function releaseKey(id){
  const held=heldKeys.get(id);if(!held)return;
  heldKeys.delete(id);
  if([...heldKeys.values()].some(v=>v.pitch===held.pitch))return;
  held.release();
  octaveKeys[held.pitch].classList.remove('sounding');
  octaveKeys[held.pitch].setAttribute('aria-pressed','false');
  if(!heldKeys.size)playing=null;
}
function releaseKeys(){for(const id of heldKeys.keys())releaseKey(id)}
window.addEventListener('blur',releaseKeys);
document.addEventListener('visibilitychange',()=>{if(document.hidden)releaseKeys()});
const octaveKeys=pitches.map(([degree,name],pitch)=>{
  const b=document.createElement('button');b.type='button';b.className='octave-key';b.dataset.pitch=pitch;
  b.setAttribute('aria-label','试听 '+degree+' '+name);
  b.innerHTML='<span><b>'+degree+'</b> '+name+'</span>';
  decorateTile(b,pitch);
  b.setAttribute('aria-pressed','false');
  b.setAttribute('aria-describedby','hold-hint');
  b.onpointerdown=e=>{
    if(e.button!==0)return;
    b.setPointerCapture(e.pointerId);
    pressKey(e.pointerId,pitch);
  };
  b.onpointerup=b.onpointercancel=b.onlostpointercapture=e=>releaseKey(e.pointerId);
  b.oncontextmenu=e=>e.preventDefault();
  b.onkeydown=e=>{
    if(e.key!==' '&&e.key!=='Enter')return;
    e.preventDefault();if(!e.repeat)pressKey('key'+pitch,pitch);
  };
  b.onkeyup=e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();releaseKey('key'+pitch)}};
  b.onblur=()=>releaseKey('key'+pitch);
  // Screen-reader activation does not necessarily include pointer or key events.
  b.onclick=e=>{if(e.detail===0&&!heldKeys.size)audition(pitch)};
  $('octave-keys').append(b);return b;
});
let activeAuditionKey=-1;
function setAuditionKey(key){
  if(key===activeAuditionKey)return;
  octaveKeys[activeAuditionKey]?.classList.remove('sounding');
  octaveKeys[key]?.classList.add('sounding');
  activeAuditionKey=key;
}
async function audition(pitch){
  const all=pitch===undefined,toggle=all&&playing==='octave';stop();if(toggle)return;
  const version=playVersion;playing=all?'octave':'key';
  const sequence=all?audio.octaveSequence:[{time:0,pitch,duration:.4}];
  if(all)$('octave-play').textContent='停止';
  try{
    await audio.play(sequence,sequence.at(-1).time+sequence.at(-1).duration,t=>{
      const last=sequence.findLast(n=>n.time<=t);
      setAuditionKey(last&&t-last.time<last.duration?last.pitch:-1);
    },()=>{if(version===playVersion){playing=null;setAuditionKey(-1);$('octave-play').textContent='连听八度'}});
  }catch{if(version===playVersion){stop();hint('音频采样未能播放')}}
}
$('octave-play').onclick=()=>audition();

// Track 1 & Track 2 quick chips
$('new-score').onclick=()=>{
  if(pianoDoc)$('accompaniment').value='';leavePiano();
  setPendingConvert(false);
  ex=null;sourceName='自定义简谱';
  $('score').readOnly=false;$('bpm').disabled=false;
  $('score').value='';
  mode='compact';customPath=[];edit=false;compactCache=null;
  lockedTiles=null;selected=null;history=[];stop();rebuild(true);
  $('score').focus();
};

function insertToken(ta,token,join=false){
  const start=ta.selectionStart??ta.value.length,end=ta.selectionEnd??ta.value.length;
  const before=ta.value.slice(0,start),after=ta.value.slice(end);
  const needLead=!join&&before.length>0&&!/[\s+]$/.test(before);
  const needTrail=token!=='+'&&after.length>0&&!/^[\s/+]/.test(after);
  const insert=(needLead?' ':'')+token+(needTrail?' ':'');
  ta.value=before+insert+after;
  const caret=before.length+insert.length;
  ta.focus();ta.setSelectionRange(caret,caret);
  ta.dispatchEvent(new Event('input',{bubbles:true}));
}

document.querySelectorAll('#note-stickers [data-token]').forEach((btn,idx)=>{
  if(idx<8)decorateTile(btn,idx);
  btn.onclick=()=>{
    const ta=$('score');if(ta.readOnly)return;
    insertToken(ta,btn.dataset.token,btn.dataset.join==='1');
    if(idx<8&&!playing)audition(idx);
  };
});

document.querySelectorAll('#chord-stickers [data-chord]').forEach(btn=>{
  btn.onclick=()=>insertToken($('accompaniment'),btn.dataset.chord,false);
});

document.querySelectorAll('[data-voicing]').forEach(btn=>{
  btn.onclick=()=>{
    chordVoicing=btn.dataset.voicing;
    document.querySelectorAll('[data-voicing]').forEach(b=>b.classList.toggle('active',b===btn));
    changePart();
  };
});

$('auto-chord').onclick=()=>{
  if(!baseScore?.notes?.length)return;
  suggestedChords=true;$('accompaniment').value=autoChordsForScore(baseScore);
  $('thirds').checked=false;
  if(!ex?.tiles)tileTexture='melody-first';
  changePart();
};
$('clear-chord').onclick=()=>{
  suggestedChords=false;
  $('accompaniment').value='';
  $('thirds').checked=false;
  changePart();
};

function duration(which){return which==='original'?score.beats*60/cfg.bpm:plan.duration??Math.max(routeLength(plan.segs)/cfg.speed,mode==='compact'?score.beats*60/cfg.bpm:0)}
function playDistance(t){return plan.stops?distanceAt(t,plan.stops,cfg.speed):t*cfg.speed}
function showStopCue(t){
  if($('stop-strip').hidden)return;
  const summary=$('stop-summary'),stops=plan?.stops;
  const active=stops?.find(s=>t>=s.start&&t<s.end);
  summary.classList.toggle('holding',!!active);
  const next=stops?.find(s=>s.start>t);
  summary.textContent=active?'停在 '+active.tiles.map(tid).join(' + ')+' · '+(active.end-t).toFixed(2)+' 秒后继续':
    next?'下一停 '+next.tiles.map(tid).join(' + ')+' · 停 '+fmt(next.seconds)+' 秒':
    stops?stops.length+' 次停步 · 共 '+fmt(stops.reduce((a,h)=>a+h.seconds,0))+' 秒':
    !autoStops?'匀速通过 · 长音随离砖结束':compactJob?'正在检查全曲停步位置…':restricted||mode==='custom'||useCustomLimits?'自定区域、路线或限制下按匀速模拟':'当前节奏未找到安全停步点，按匀速模拟';
}
$('auto-stops').onchange=()=>{
  autoStops=$('auto-stops').checked;lockedTiles=null;history=[];selected=null;compactCache=null;
  rebuild(true);
};
$('show-stops').onclick=()=>{tab='path';renderReport();$('report').scrollIntoView({block:'nearest'})};
function showEightPhrase(){
  const p=eightComparison?.phrases[Number($('eight-phrase').value)];
  if(!p)return;
  for(const role of ['model','previous'])$(role+'-notes').textContent=p[role].text;
}
function updateEightComparison(){
  const program=ex?.id==='huahai-program',switcher=$('eight-switch');
  switcher.hidden=!program&&ex?.id!=='huahai-eight';
  if(!switcher.hidden){
    switcher.href='?example='+(program?'huahai-eight':'huahai-program')+'&page=3';
    switcher.textContent=program?'听 YuE2 对比 ↗':'听完整程序版 ↗';
  }
  if(comparisonDoc!==pianoDoc){
    comparisonDoc=pianoDoc;
    eightComparison=compareEight(pianoDoc);
    const select=$('eight-phrase');
    select.replaceChildren();
    for(const [i,p] of (eightComparison?.phrases??[]).entries())select.add(new Option(p.label,String(i)));
    select.selectedIndex=select.options.length-1;
  }
  $('eight-audition').hidden=!eightComparison?.phrases.length;
  if($('eight-audition').hidden)return;
  const {count,changed,choices}=eightComparison;
  $('eight-stats').textContent='导入谱对比 · '+pianoDoc.bpm+' BPM · '+count+' 音中 '+changed+' 音不同 · '+choices+' 处多选';
  showEightPhrase();
}
$('eight-phrase').onchange=()=>{stop();showEightPhrase()};
for(const role of ['model','previous'])$('eight-'+role).onclick=async()=>{
  const id='eight-'+role,phrase=eightComparison?.phrases[Number($('eight-phrase').value)];
  if(!phrase)return;
  if(playing===id){stop();return}
  stop();playing=id;const version=playVersion;
  $(id).textContent='停止对比';
  try{
    await audio.play(phrase[role].seq,phrase.seconds,t=>{
      $('clock').textContent=t.toFixed(2)+' s';$('duration').textContent=fmt(phrase.seconds)+' s';
      $('progress').style.width=100*t/phrase.seconds+'%';
    },()=>{if(version===playVersion)stop()});
  }catch{if(version===playVersion){stop();hint('音频未就绪')}}
};
function stop(){
  $('eight-previous').textContent='听程序版';$('eight-model').textContent='听 YuE2 版';
  releaseKeys();
  $('voice-listen').textContent='听转换结果';
  $('plate-state').hidden=true;$('duet-solo').textContent='只听副轨音砖';$('duet-run').textContent='试听实际跑砖';
  for(const [id,label] of Object.entries(pianoLabels))$(id).textContent=label;
  playVersion++;
  $('hear-bar').textContent='试听小节';
  $('play-clip').innerHTML=icon('sound')+'<span>'+(isStudioOriginal()?'试听原谱选段':'试听选段')+'</span>';
  $('p1-listen').innerHTML=icon('sound')+'<span>'+(isStudioOriginal()?'试听原谱':duetMode!=='source'?'试听试编谱':pianoDoc?'按谱听八度内改编':'试听简谱')+'</span>';
  timeline?.setPlayhead(null);
  musicBoxStrip?.setPlayhead(null);
  review?.pause();audio.stop();setAuditionKey(-1);
  $('octave-play').textContent='连听八度';$('compare-score').textContent='实测节奏';$('compare-sim').textContent='模拟跑砖';
  playing=null;map?.animate(null);
  $('sim').innerHTML=icon('play')+'<span>模拟试听</span>';
  $('stand').hidden=true;showStanding(false);
  $('original').innerHTML=icon('sound')+'<span>'+(duetMode!=='source'?'试听试编谱':pianoDoc?'按谱听八度内改编':'按谱试听')+'</span>';
  $('clock').textContent='0.00 s';$('progress').style.width='0%';
  if(plan){$('duration').textContent=fmt(duration('sim'))+' s';showStopCue()}
  if(inspectedBars[barIndex])turnCue(inspectedBars[barIndex].d);
}
function cancelTempo(){tempoJob?.terminate();tempoJob=null}
function cancelSearch(){compactJob?.worker.terminate();compactJob=null}
function areaOptions(){return restricted?{areaCells:[...painted.values()],straightOnly:mode==='straight'}:{}}
function requestSearch(key,base,type){
  if(compactJob?.key===key)return;
  cancelSearch();
  // Fast synchronous path for short/medium scores unless MILP route preference or custom limits are active
  if(!type&&!restricted&&duetMode==='source'&&score.notes.length<=96&&$('field-policy').value!=='shared'&&$('plan-tradeoff').value!=='route'&&!useCustomLimits){
    compactCache={key,...autoPlanRoute(score,cfg,{base,...policyArgs()})};
    return;
  }
  const worker=new Worker(new URL('./compact-worker.js',import.meta.url),{type:'module'});compactJob={key,worker};
  function finish(result){if(compactJob?.worker!==worker)return;cancelSearch();compactCache={key,...result};rebuild(true)}
  worker.onmessage=e=>finish(e.data);
  worker.onerror=()=>finish(restricted||ex?.completeFile?{feasible:false,reason:'后台规划未完成，请重试或选取小节。',path:[],plan:emptyAreaPlan(score,cfg)}:autoPlanRoute(score,cfg,{base,...policyArgs()}));
  worker.postMessage({type,score,cfg,base,...policyArgs(),...areaOptions(),
    ...(type?.startsWith('holds-')?{lockedTiles}:{} )});
}
function turnCue(distance){
  if(!visibleField?.hand||!plan?.segs.length){$('turn-cue').hidden=true;return}
  const list=plan.segs;let i=list.findIndex(s=>distance<s.at+s.len-1e-7);if(i<0)i=list.length-1;
  const s=list[i],left=Math.max(0,s.at+s.len-distance);
  $('turn-cue').hidden=false;
  $('turn-cue').textContent='当前 '+s.dir+' · 再跑 '+bFmt(left)+' 砖（'+fmt(left/cfg.speed,1)+' 秒）'+(list[i+1]?'转 '+list[i+1].dir:'到终点');
}
$('inspect-fit').onclick=()=>map?.fit(true);
function setView(i,redraw=true){
  if(!inspectedBars.length)return;
  barIndex=Math.max(0,Math.min(inspectedBars.length-1,i));const m=inspectedBars[barIndex];
  viewSegs=sliceRoute(plan.segs,m.d,m.until);viewPath=viewSegs.length?[viewSegs[0].a,...viewSegs.map(s=>s.b)]:[];
  $('inspect-bar').value=String(barIndex);$('prev-inspect').disabled=!barIndex;$('next-inspect').disabled=barIndex===inspectedBars.length-1;
  const groups=[];for(const e of m.visits){if(!groups.length||Math.abs(groups.at(-1)[0].d-e.d)>1e-6)groups.push([]);groups.at(-1).push(e)}
  $('inspect-notes').textContent=groups.length?'顺序 '+groups.map(g=>g.map(e=>tid(e.tile)).join('+')).join(' → '):'本小节无新起音';
  turnCue(m.d);if(redraw)map?.draw();if(tab!=='bpm')renderReport();
}
function setupInspector(result){
  visibleField=result?.shared&&score.notes.length>=16?result:null;
  $('bar-inspect').hidden=!visibleField;
  $('stage').classList.toggle('shared-field',!!visibleField);
  if(!visibleField){inspectedBars=[];viewSegs=null;viewPath=null;return}
  inspectedBars=inspectionBars(score,plan,cfg);
  $('inspect-bar').innerHTML=inspectedBars.map((m,i)=>'<option value="'+i+'">第 '+m.bar+' 小节</option>').join('');
  if(jumpToBar&&ex?.id===jumpExample){const i=inspectedBars.findIndex(m=>m.bar===jumpToBar);if(i>=0)barIndex=i;jumpToBar=0}
  setView(barIndex,false);
}
function inspect(i){stop();setView(i);const m=inspectedBars[barIndex];if(m){const url=new URL(location.href);url.searchParams.set('bar',m.bar);historyReplace(url)}}
$('prev-inspect').onclick=()=>inspect(barIndex-1);$('next-inspect').onclick=()=>inspect(barIndex+1);
$('inspect-bar').onchange=()=>inspect(Number($('inspect-bar').value));
$('field-policy').onchange=()=>{syncPolicyPills();compactCache=null;lockedTiles=null;history=[];barIndex=0;rebuild(true)};
$('hear-bar').onclick=async()=>{
  if(playing==='bar'){stop();return}stop();const m=inspectedBars[barIndex];if(!m)return;
  const version=playVersion,from=m.d/cfg.speed,len=Math.max(.02,(m.until-m.d)/cfg.speed);
  playing='bar';$('hear-bar').textContent='停止';
  const seq=audio.tileWindow(plan.events,from,from+len);
  try{await audio.play(seq,len,t=>{turnCue(m.d+t*cfg.speed);animateRun(m.d+t*cfg.speed)},()=>{if(version===playVersion)stop()})}
  catch{if(version===playVersion){stop();hint('小节试听未能启动')}}
};

function downloadCurrentPlan(){
  if(!plan||invalid||$('export-json').disabled)return;
  const res=stopResult??(compactCache?.plan===plan?compactCache:{plan,path,baseline:usage(mode==='straight'?plan:arrange(score,straightPath(score,cfg),cfg)),phrases:[]});
  const data=constructionData(sourceName||'星砖方案',score,cfg,{...res,plan,path,preference:$('plan-tradeoff').value});
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='星砖-施工与路线.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('export-json').onclick=downloadCurrentPlan;

function showCompact(result){
  const el=$('compact-overview');el.hidden=(!restricted&&mode!=='compact'&&!(result?.feasible===false&&result.reason))||invalid||edit;if(el.hidden)return;
  if(restricted&&!painted.size){el.innerHTML='<p class="notice">请先涂选方块，或解除区域限制。</p>';return}
  if(!result){el.innerHTML='<div class="compact-loading"><b>正在自动生成完整路径…</b></div>';return}
  if(result.feasible===false&&(result.reason||!result.baseline)){el.innerHTML='<p class="notice">'+esc(result.reason||'未找到满足全部条件的布砖。')+'</p>';return}
  const b=result.baseline,u=usage(plan);
  const error=Math.max(0,...plan.goal.map(n=>plan.report.matched.has(n.id)?1000*Math.abs(plan.report.matched.get(n.id).time-n.time):0));
  const wBrick=Math.ceil(u.siteWidth/SIZE),hBrick=Math.ceil(Math.max(SIZE,u.siteHeight)/SIZE);
  el.innerHTML='<div class="compact-head"><b>'+esc(lockedTiles?'微调后路径':result.name)+'</b><span>最大偏差 '+fmt(error,1)+' ms</span></div>'+
    '<div class="compact-values">'+
      '<span class="stat-card"><small>实体用砖</small><strong>'+b.tiles+' → '+u.tiles+' 块</strong></span>'+
      '<span class="stat-card"><small>场地尺寸（含身位）</small><strong>'+wBrick+' × '+hBrick+' 砖</strong></span>'+
      '<span class="stat-card"><small>路线转向</small><strong>'+b.turns+' → '+u.turns+' 次</strong></span>'+
    '</div>';

  if(plan.stops&&u.turns){
    const waits=new Set(plan.stops.map(h=>h.d)),switches=plan.segs.slice(1).filter(s=>waits.has(s.at)).length;
    const minDist=Math.min(...plan.segs.map(s=>s.len));
    el.insertAdjacentHTML('beforeend','<div class="hand-result"><p>复用音砖 '+u.reused+' 块（省 '+u.revisits+' 块） · 最短直道 '+bFmt(minDist)+' 砖'+(switches?' · 停步后换向 '+switches+' 次':'')+'</p></div>');
  }else if(result.handStats){
    const a=lockedTiles?handAudit(score,cfg,plan):result.handStats;
    const cornerBadge=cfg.speed>8.5&&u.turns>0
      ?turnSummary(a)
      :'';
    el.insertAdjacentHTML('beforeend','<div class="hand-result"><p>最短直道 '+(a.minRun===null?'全程直道':bFmt(a.minRun)+' 砖（'+fmt(a.minRun/cfg.speed,2)+' 秒）')+' · 复用音砖 '+u.reused+' 块（省 '+u.revisits+' 块）'+(a.repeatBars?' · 连续复用 '+a.repeatBars+' 小节':'')+cornerBadge+'</p></div>');
  }
  if(result.phrases?.length&&!lockedTiles){
    const range=(a,n)=>n===1?String(a):a+'–'+(a+n-1);
    el.insertAdjacentHTML('beforeend','<div class="phrase-grid">'+result.phrases.slice(0,4).map(p=>'<div class="phrase-chip"><button class="inline-action" type="button" data-bar="'+p.from+'">'+range(p.from,p.bars)+' 小节</button><i>→</i><button class="inline-action" type="button" data-bar="'+p.to+'">'+range(p.to,p.bars)+' 小节</button><span>'+p.count+' 音复用</span></div>').join('')+'</div>');
    el.querySelectorAll('[data-bar]').forEach(b=>b.onclick=()=>inspect(inspectedBars.findIndex(m=>m.bar===+b.dataset.bar)));
  }
}

function applyDuetChoice(updateUrl=true,fromConverter=false){
  if(!fromConverter&&conversion!=='source')conversion=$('duet-mode').value==='source'?'source':'dual';
  const next=$('duet-mode').value;
  if(duetMode==='source'&&next!=='source'&&mode==='custom'&&!restricted){
    savedSourceLayout={path:structuredClone(customPath),tiles:structuredClone(lockedTiles)};
    mode='compact';
  }
  lockedTiles=null;
  if(next==='source'&&savedSourceLayout){
    if(!restricted&&mode==='compact'){mode='custom';customPath=savedSourceLayout.path;lockedTiles=savedSourceLayout.tiles}
    savedSourceLayout=null;
  }
  duetMode=next;selected=null;history=[];compactCache=null;rebuild(true);
  if(updateUrl){
    const url=new URL(location.href);
    for(const k of ['duet','delay','step','convert'])url.searchParams.delete(k);
    if(conversion!=='source')url.searchParams.set('convert',conversion);
    if(next!=='source')url.searchParams.set('duet',next);
    if(next==='echo'||next==='mixed')url.searchParams.set('delay',$('duet-delay').value);
    if(next==='arpeggio'||next==='mixed')url.searchParams.set('step',$('duet-step').value);
    historyReplace(url);
  }
}
$('preview-duet-mode').onchange=()=>{$('duet-mode').value=$('preview-duet-mode').value;applyDuetChoice()};
for(const id of ['duet-mode','duet-delay','duet-step'])$(id).onchange=()=>applyDuetChoice();
function convertVoices(kind){
  conversion=kind;
  if(kind==='dual'&&$('duet-mode').value==='source')$('duet-mode').value='arpeggio';
  if(kind!=='dual')$('duet-mode').value='source';
  applyDuetChoice(true,true);
}
$('convert-solo').onclick=()=>convertVoices('solo');$('convert-dual').onclick=()=>convertVoices('dual');$('convert-restore').onclick=()=>convertVoices('source');
$('melody-source').onchange=()=>{if(conversion!=='source')changePart()};
function readLead(inputScore){
  let parts,partErrors=[baseScore.errors||[],[]];
  if(pianoDoc)parts=[0,1].map(h=>pianoPart.source.filter(n=>n.hand===h));
  else{
    const raw=$('accompaniment').value,second=raw.trim()?exampleScore(null,raw,cfg.bpm):{notes:[],errors:[]};
    partErrors[1]=second.errors.length?inputScore.errors:second.errors;
    parts=[baseScore.notes,second.errors.length?inputScore.notes.filter(n=>/伴奏|和弦|试配/.test(n.part||'')):second.notes].map((ns,h)=>ns.map(n=>({...n,midi:tileMidi[n.pitch],hand:h})));
  }
  const sel=$('melody-source').value,index=sel==='auto'?(parts[0].length?0:1):Number(sel);
  $('voice-count').textContent='输入第一轨 '+parts[0].length+' 音 · 第二轨 '+parts[1].length+' 音';
  if(conversion==='source')return null;
  return {...leadForConversion(parts[index],{...inputScore,inputErrors:pianoDoc?[]:partErrors[index]},pianoPart?.tileTranspose||0,activeFit),index};
}
function drawConversion(){
  const on=!!converted;$('voice-result').hidden=$('convert-restore').hidden=!on;
  for(const [id,k] of [['convert-solo','solo'],['convert-dual','dual']])$(id).setAttribute('aria-pressed',String(k===conversion));
  if(!on)return;
  convertedLower=conversion==='dual'?(duet.backing||[]).map(n=>({...n,midi:tileMidi[n.pitch]-(pianoPart?.tileTranspose||0),hand:1})):[];
  const notation=rawRunScore||score,total=conversion==='dual'?notation.beats:converted.melody.beats;
  $('voice-method').textContent='取第 '+(converted.index+1)+' 轨，同拍留最高音，长音下方的新音不打断旋律。1=C4，逗号降八度，撇号升八度。'+(conversion==='dual'?' 副轨为试编，可在「双轨模式」更换写法。':' 输出为不重叠的单音旋律。')+' 主旋律 '+converted.line.length+' 音，伴奏 '+convertedLower.length+' 音。';
  $('voice-lead').value=numberedLine(converted.line,total,notation.measures);
  $('voice-second-wrap').hidden=conversion!=='dual';$('voice-second').value=convertedLower.length?numberedLine(convertedLower,total,notation.measures):'';
  const canUse=converted.line.length&&(conversion!=='dual'||convertedLower.length);
  if(!canUse&&conversion==='dual')$('voice-method').append(' 当前写法没有生成可用副轨，请更换双轨模式。');
  $('voice-listen').disabled=$('voice-download').disabled=$('voice-save').disabled=!canUse;
}
$('voice-listen').onclick=async()=>{
  if(!converted?.line.length)return;if(playing==='converted'){stop();return}
  stop();playing='converted';const version=playVersion;$('voice-listen').textContent='停止';
  const seq=[...converted.line.map(n=>({...n,hand:0})),...convertedLower].map(n=>({hand:n.hand,midi:n.midi,time:n.beat*60/cfg.bpm,duration:n.length*60/cfg.bpm}));
  try{await audio.play(seq,(rawRunScore||score).beats*60/cfg.bpm,t=>timeline.setPlayhead(t),()=>{if(version===playVersion)stop()},true)}catch(e){if(version===playVersion){stop();hint('转换试听失败：'+e.message)}}
};
$('voice-save').onclick=async()=>{
  if(!converted?.line.length)return;
  const notation=rawRunScore||score,total=notation.beats,handNotes=[...converted.line.map(n=>({...n,hand:0})),...convertedLower].sort((a,b)=>a.beat-b.beat||a.hand-b.hand);
  let ms=notation.measures?.length?notation.measures.map((m,i)=>({...m,bar:i+1,label:m.label||String(m.bar)})):[];
  for(let at=ms.at(-1)?.end||0;at<total-1e-7;at+=4)ms.push({bar:ms.length+1,label:String(ms.length+1),beat:at,end:Math.min(at+4,total)});
  let i=0;const ns=handNotes.map(n=>{while(i+1<ms.length&&n.beat>=ms[i].end-1e-7)i++;return {midi:n.midi,hand:n.hand,voice:String(n.hand+1),bar:i,label:ms[i].label,offset:n.beat-ms[i].beat,beat:n.beat,length:n.length}});
  const title=sourceName+' · '+(conversion==='solo'?'单轨主旋律':DUET_MODES[duetMode][0]+'双轨');
  const doc={title,bpm:cfg.bpm,beats:total,measures:ms,notes:ns,tileTranspose:pianoPart?.tileTranspose||0,labels:conversion==='solo'?['主旋律']:['主旋律','生成伴奏'],warnings:[],provenance:{derivedFrom:sourceName,conversion,backingMode:conversion==='dual'?duetMode:null}};
  await importWhole(new File([JSON.stringify(doc)],title+'.json',{type:'application/json'}),doc);
};
$('voice-download').onclick=()=>{
  if(!converted)return;
  const text=writeNumberedFile(sourceName,cfg.bpm,$('voice-lead').value,conversion==='dual'?$('voice-second').value:'');
  const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'})),a=document.createElement('a');
  a.download=(sourceName||'星砖')+'-'+(conversion==='solo'?'单轨':'双轨')+'.txt';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
function backingNotes(){
  if(conversion==='solo')return [];
  if(duet?.backing&&score.adaptation?.shifted)return score.notes.flatMap(n=>n.parts?.filter(p=>p.role==='backing').map(p=>({...p,beat:n.beat,length:n.length}))||[]);
  if(duet?.backing)return duet.backing;
  if(pianoDoc)return score.notes.filter(n=>n.written?.some(w=>w.hand===1));
  return (score?.notes||[]).filter(n=>/伴奏|和弦|试配/.test(n.part||''));
}
function syncDuet(result){
  const on=duetMode!=='source',backing=backingNotes();
  document.body.toggleAttribute('data-arranged',on);$('preview-duet-mode').value=$('duet-mode').value=duetMode;
  if(on)$('lower-heading').textContent='试编副轨';
  $('duet-delay-wrap').hidden=!['echo','mixed'].includes(duetMode);
  $('duet-step-wrap').hidden=!['arpeggio','mixed'].includes(duetMode);
  $('duet-info').textContent=DUET_MODES[duetMode][1]+(on?' 试编使用主轨，输入的副轨保留在「原谱还原」。':'');
  $('duet-notes').hidden=!on;
  if(on){
    const joined=duet.score.notes.reduce((sum,n)=>sum+Math.max(0,n.parts.length-1),0);
    if(joined)$('duet-info').append(' 同拍同音合并 '+joined+' 次踩踏。');
    $('duet-sections').textContent=duetMode==='mixed'?duet.sections.map(q=>'第 '+q.first+(q.last===q.first?'':'–'+q.last)+' 小节 · '+DUET_MODES[q.kind][0]+'（'+q.why+'）').join(' / '):'拍位从 0 开始，括号内为时值。';
    $('duet-preview').textContent=backing.map(n=>fmt(n.beat,3)+'拍 '+pitches[n.pitch][0]+'('+fmt(n.length,3)+')').join('　')||'此选段没有需要新增的音。';
  }
  const good=!invalid&&!(ex?.full&&baseScore.unsupported?.length)&&!compactJob&&!edit&&result?.feasible!==false&&completeScore(plan.report,plan.goal)&&!!plan.segs.length;
  $('duet-run').disabled=!good;$('duet-solo').disabled=invalid||!backing.length;
  $('duet-check').textContent=compactJob?'规划中…':invalid?'请检查输入':edit?'请先完成涂区':!good?'当前方案未通过整曲校验':(on?'试编副轨 '+backing.length+' 音 · ':'')+'跑砖 '+plan.events.length+'/'+plan.goal.length;
  if(on&&!good){$('sim').disabled=true;$('export-json').disabled=true;if(pianoDoc)$('hear-tiles').disabled=true}
}
$('duet-solo').onclick=async()=>{
  if($('duet-solo').disabled)return;if(playing==='duet-solo'){stop();return}
  stop();playing='duet-solo';const version=playVersion;$('duet-solo').textContent='停止副轨';
  try{await audio.play(targets({notes:backingNotes()},cfg),score.beats*60/cfg.bpm,()=>{},()=>{if(version===playVersion)stop()})}
  catch{if(version===playVersion){stop();hint('副轨试听未启动')}}
};
$('duet-run').onclick=()=>{if(!$('duet-run').disabled)listen('sim')};
function animateRun(d){
  d=Math.max(0,Math.min(d,routeLength(plan.segs)));
  const ids=pressedAt(plan.events,d);
  map?.animate(d,ids);const el=$('plate-state');
  const out=ids.length?'按下 '+ids.map(tid).join('、'):'所有砖已弹起';
  if(el.textContent!==out)el.textContent=out;el.hidden=false;
}
function turnSummary(a){
  return ' · 空弯 '+a.emptyTurns+' 处 · 正对单砖 '+a.alignedTurns+' 处'+(a.blockedTurns?' · 擦边或多砖 '+a.blockedTurns+' 处':'');
}
function showStudioOriginal(){
  // Keep the piano roll and project snapshot available without starting a
  // planner, changing tempo, or leaving a stale game route from another song.
  cancelSearch();
  compactCache=lockInfo=rawRunScore=stopResult=converted=duet=null;
  score=baseScore;
  invalid=false;
  path=[];viewSegs=viewPath=null;inspectedBars=[];
  plan=emptyAreaPlan(score,cfg);
  $('full-panel').hidden=$('music-box-panel').hidden=$('fit-details').hidden=true;
  $('hear-tiles').disabled=$('sim').disabled=$('export-json').disabled=true;
  $('p1-listen').disabled=!pianoPart.source.length;
  $('score-name').textContent=sourceName;
  $('score-count').textContent=pianoPart.source.length+' 音 · '+fmt(score.beats,3)+' 拍';
  $('errors').textContent='';
  $('fit-summary').textContent='原谱保留原调和节奏。需要铺砖时，请移调并另存八音谱。';
  syncPiano();
}
function rebuild(refit=false){
  if(ex&&!ex.times){
    const url=new URL(location.href),atDefault=Math.abs(cfg.bpm-originalBpm)<1e-7,atDefSpeed=Math.abs(cfg.speed-defaultSpeed)<1e-7;
    if(atDefault)url.searchParams.delete('bpm');else url.searchParams.set('bpm',String(cfg.bpm));
    if(atDefSpeed)url.searchParams.delete('speed');else url.searchParams.set('speed',String(cfg.speed));
    if(url.href!==location.href)historyReplace(url);
  }
  stop();cancelTempo();recRows=null;
  baseScore=pianoDoc?pianoPart:ex?.full?prepareFull(fullData,fullFrom,fullTo,$('map-sharp').checked):exampleScore(ex,$('score').value,cfg.bpm);
  if(isStudioOriginal())return showStudioOriginal();
  applyGridLockTempo();
  $('full-panel').hidden=!ex?.full;
  if(ex?.full){
    $('score').value=baseScore.text;
    $('full-summary').textContent=baseScore.originalNotes.length+' 音（折叠 '+baseScore.folded+' 越界音'+(baseScore.unsupported.length?'，第 '+baseScore.unsupported.map(n=>n.bar).join('、')+' 小节缺 ♯5':baseScore.substitutions.length?'，♯5 已改 5':'')+'）';
  }
  syncPiano();syncTextureButtons();
  const inputScore=pianoDoc?pianoPart:buildDualTrack(baseScore,$('accompaniment').value,{voicing:chordVoicing,thirds:$('thirds').checked});
  converted=readLead(inputScore);
  const melody=converted?converted.melody:pianoDoc&&duetMode!=='source'?pianoSlice({...pianoDoc,notes:pianoDoc.notes.filter(n=>!n.hand)},pianoFrom,pianoTo,activeFit):baseScore;
  duet=arrangeDuet(conversion==='solo'?melody:inputScore,melody,duetMode,{delay:$('duet-delay').value,step:$('duet-step').value});
  let textured=converted?{...duet.score,voiceConversion:{type:conversion,sourceTrack:converted.index+1,melody:'同拍取最高音，较低起音不打断仍在持续的高音',generatedBacking:conversion==='dual'?duetMode:null}}:duet.score;
  const tex=effectiveTexture();
  if(!converted&&duetMode==='source'&&tex!=='full'){
    textured=pianoDoc?applyPianoTexture(textured,tex,{melodySource:$('melody-source').value,cfg}):applyJianpuTexture(textured,baseScore,tex,{cfg});
  }
  score=textured;
  if(lockInfo){const snapped=snapScoreToGrid(score,lockInfo.cpb);score=snapped.score;lockInfo.report=snapped.report}
  syncGridLockNote();
  rawRunScore=(pianoDoc&&isPlayableFit(fitMode)||ex?.full&&$('full-fit').checked&&!baseScore.unsupported.length)?score:null;
  if(rawRunScore)score=fitTileTiming(rawRunScore,cfg);
  if(ex?.full&&score.adaptation?.shifted)$('full-summary').append(' · 微调 '+score.adaptation.shifted+' 个起音'+(score.adaptation.slowerBars?'，'+score.adaptation.slowerBars+' 个小节放慢':''));

  if(pianoDoc){
    const a=score.adaptation,tx=score.texture;
    const shiftSummary=a?.keySections?.length>1?((a.mode==='phrase'?'乐句动态换挡 ':'转调分段移调 ')+a.keySections.length+' 段'):(a?.shift?'两轨整体'+(a.shift<0?'降':'升')+Math.abs(a.shift)+' 半音':'两轨不移调');
    const msg=a?[shiftSummary,'八度折叠 '+a.folded+' 音',a.pivotFolds?'支点折八度 '+a.pivotFolds+' 处':'',a.replaced?'就近改半音 '+a.replaced+' 个':'未替换半音',score.merged?'同拍同音合并 '+score.merged+' 次':'',a.unmapped?'仍有 '+a.unmapped+' 个音没有对应砖':'',a.splitChords?'拆奏 '+a.splitChords+' 组和弦':'',a.shifted?'微调 '+a.shifted+' 个起音，最大 '+fmt(a.maxOffsetMs,1)+' ms':'',a.slowerBars?a.slowerBars+' 个小节放慢，最慢 '+fmt(a.slowestBpm,1)+' BPM（原速 '+cfg.bpm+' BPM）':''].filter(Boolean).join(' · '):'按谱源设定移调并折叠八度，不替换半音，不拆奏。';
    const counts=tx&&conversion==='source'&&duetMode==='source'
      ?(tx.mode==='music-box'
        ?'八音盒编曲：保留主旋律 '+tx.leadNotes+' 音＋低位拨音与分解 '+tx.backingNotes+' 音（错位拨音 '+(tx.stripAudit?.staggeredPlucks||0)+' 组、分解和弦 '+(tx.stripAudit?.arpeggioNotes||0)+' 音，跑砖 '+score.notes.length+' 次起音）。'
        :tx.mode==='harmony-dp'
          ?'和声增强：联合动态规划主旋律 '+tx.leadNotes+' 音＋对位和声 '+tx.backingNotes+' 音（重配和弦音 '+(tx.dpAudit?.revoicedNotes||0)+' 处、化解同音或越顶冲突 '+(tx.dpAudit?.avoidedCollisions||0)+' 处，跑砖 '+score.notes.length+' 次起音）。'
          :tx.mode==='melody-first'
            ?'突出主旋律·轻伴奏：保留主旋律 '+tx.leadNotes+' 音＋低位轻伴奏 '+tx.backingNotes+' 音（滤除 '+tx.droppedNotes+' 个越顶或抢拍伴奏音，跑砖 '+score.notes.length+' 次起音）。'
            :'纯主旋律：保留单线条主旋律 '+tx.leadNotes+' 音（已剔除 '+tx.droppedNotes+' 个伴奏与内声部音，跑砖 '+score.notes.length+' 次起音）。')
      :(a&&conversion==='source'&&duetMode==='source'?'原谱 '+a.sourceNotes+' 个音，跑砖谱 '+score.notes.length+' 次起音。':'');
    $('fit-summary').textContent=counts+msg+'。原谱分轨试听保留原音。';
    const changes=score.notes.flatMap(n=>n.written?.filter(w=>w.alteration)||[]),slow=(a?.tempoSections||[]).filter(q=>q.bpm<a.inputBpm),keySecs=a?.keySections?.length>1?a.keySections:[];
    $('fit-details').hidden=!changes.length&&!slow.length&&!keySecs.length;
    const secStr=keySecs.length?'分段移调　'+keySecs.map(q=>'第 '+q.from+(q.to!==q.from?'–'+q.to:'')+' 小节 '+(q.shift>0?'+':'')+q.shift+' 半音').join('，')+'。':'';
    const chgStr=changes.length?'改音举例（前 '+Math.min(changes.length,6)+' 处）　'+changes.slice(0,6).map(w=>'第 '+(w.label??w.bar+1)+' 小节 '+midiName(w.midi)+' → '+midiName(w.tileMidi)).join('，')+'。全部改音可在施工图 JSON 中对照。':'';
    $('fit-changes').textContent=[secStr,chgStr].filter(Boolean).join(' ');
    $('fit-tempos').textContent=slow.map(q=>'第 '+q.from+(q.to!==q.from?'–'+q.to:'')+' 小节 '+fmt(q.bpm,1)+' BPM').join('，');
    const [upperName,lowerName]=pianoDoc.labels||['上谱表','下谱表'];
    if(isPlayableFit(fitMode)&&conversion==='source'&&duetMode==='source'){
      const shown=rawRunScore||score;
      $('score').value=describeAdaptedStaff(shown,pianoPart.measures,'lead');
      $('accompaniment').value=describeAdaptedStaff(shown,pianoPart.measures,'backing');
      $('upper-heading').textContent=upperName+(tex==='music-box'?' · 八音盒主旋律 (C4–C5)':tex==='solo'?' · 单线条主旋律 (C4–C5)':' · 主旋律砖 (C4–C5)');
      $('lower-heading').textContent=tex==='solo'?'伴奏轨 · 已静默'
        :tex==='music-box'?'八音盒伴奏轨 · 错位拨音与分解 (C4–C5)'
        :tex==='harmony-dp'?'对位和声轨 · 动态规划重配 (C4–C5)'
        :tex==='melody-first'?'轻伴奏轨 · 防越顶过滤 (C4–C5)'
        :(lowerName||'第二轨')+' · 八音改编 (C4–C5)';
    }else{
      $('score').value=describeStaff(pianoPart,0);
      $('accompaniment').value=describeStaff(pianoPart,1);
    }
  }
  drawConversion();
  const bad=Array.from(document.querySelectorAll('#panel-p2-left input[type=number]')).filter(el=>el.value===''||!el.validity.valid);
  const issues=[...score.errors,...bad.map(el=>'请检查'+(el.closest('label')?.textContent.replace(/BPM|小格\/s/g,'').trim()||'参数')+'范围')];
  invalid=issues.length>0;
  const stripScore=rawRunScore||score;
  const showBox=!invalid&&Boolean(stripScore?.notes?.length);
  if($('music-box-panel')){
    $('music-box-panel').hidden=!showBox;
    if(showBox){
      const activeTex=conversion==='solo'?'solo':duetMode!=='source'?'duet':tex;
      const headMap={
        'music-box':'八音盒打孔纸带（C4–C5）',
        'harmony-dp':'双声部和声纸带（C4–C5）',
        'melody-first':'主旋律护航纸带（C4–C5）',
        'solo':'纯主旋律纸带（C4–C5）',
        'duet':'双轨试编纸带（C4–C5）',
        'full':'八音地砖纸带（C4–C5）'
      };
      if($('music-box-heading'))$('music-box-heading').textContent=headMap[activeTex]||headMap.full;
      if(activeTex==='music-box'&&score.texture?.stripAudit){
        const sa=score.texture.stripAudit;
        $('music-box-meta').textContent='主旋律 '+score.texture.leadNotes+' 孔 · 错位拨音 '+sa.staggeredPlucks+' 组（错开 '+sa.staggerCells+' 小格）· 分解和弦 '+sa.arpeggioNotes+' 孔'+(sa.minSameToothCells?' · 最短同齿间距 '+sa.minSameToothCells+' 小格':'');
      }else if(activeTex==='harmony-dp'&&score.texture?.dpAudit){
        const da=score.texture.dpAudit;
        $('music-box-meta').textContent='主旋律 '+score.texture.leadNotes+' 孔 · 对位和声 '+score.texture.backingNotes+' 孔 · 重配和弦音 '+da.revoicedNotes+' 处 · 化解同音/越顶 '+da.avoidedCollisions+' 处';
      }else if(activeTex==='melody-first'&&score.texture){
        $('music-box-meta').textContent='主旋律 '+score.texture.leadNotes+' 孔 · 低位轻伴奏 '+score.texture.backingNotes+' 孔 · 滤除越顶或抢拍伴奏 '+score.texture.droppedNotes+' 处';
      }else if(activeTex==='solo'){
        const nLead=score.texture?.leadNotes??stripScore.notes.length;
        $('music-box-meta').textContent='单线条主旋律 '+nLead+' 孔 · 已静默全部伴奏与内声部';
      }else{
        const dualSteps=groupOnsets(targets(stripScore,cfg)).filter(g=>g.length>1).length;
        const altered=stripScore.notes.filter(n=>n.parts?.some(p=>p.revoiced)||n.written?.some(w=>w.alteration)).length;
        $('music-box-meta').textContent='共 '+stripScore.notes.length+' 孔'+(dualSteps?' · 双音步 '+dualSteps+' 处':'')+(altered?' · 金圈改音 '+altered+' 处':'');
      }
      musicBoxStrip?.setScore(stripScore,cfg);
    }
  }
  let printableIssues=issues;
  if(!pianoDoc&&baseScore.errors.length&&$('score').value.trim()){
    try{
      const raw=readNumberedFile(writeNumberedFile('原调',cfg.bpm,$('score').value));
      if(raw.notes.some(n=>!tileMidi.includes(n.midi))){
        printableIssues=['原谱包含八音砖以外的音。请在上方「通用八音移调」点击「移调并另存八音谱」，再打开新谱排路线。',
          ...issues.filter(msg=>!baseScore.errors.includes(msg))];
      }
    }catch{/* Keep the original diagnostics for invalid notation. */}
  }
  $('errors').textContent=printableIssues.join('\n');
  $('score').setAttribute('aria-invalid',String(baseScore.errors.length>0));
  $('accompaniment').setAttribute('aria-invalid',String(score.errors.length>baseScore.errors.length));

  const validScore=invalid?{notes:[],beats:0}:score;
  const neededLen=straightLength(validScore,cfg);
  let compactResult=null;
  path=mode==='custom'?customPath:straightPath(validScore,cfg);
  const longJob=!restricted&&!invalid&&ex?.completeFile&&(score.notes.length>500||mode==='straight')&&(mode==='compact'||mode==='straight');
  const tryStops=autoStops&&pianoDoc?.autoStops&&!invalid&&!restricted&&!useCustomLimits&&mode!=='custom';
  stopResult=tryStops&&score.notes.length<=96
    ?planStops(score,cfg,{...policyArgs(),straight:mode==='straight'},lockedTiles):null;
  if(stopResult){
    cancelSearch();compactResult=stopResult;path=stopResult.path;plan=stopResult.plan;
  }else if(tryStops&&score.notes.length>96){
    const key=JSON.stringify(['holds',mode,cfg,score.beats,score.notes,score.measures,policyArgs(),lockedTiles]);
    if(compactCache?.key!==key){
      requestSearch(key,undefined,mode==='straight'?'holds-straight':'holds-compact');
      path=[];plan=emptyAreaPlan(validScore,cfg);
    }else{
      cancelSearch();compactResult=compactCache;path=compactResult.path;plan=compactResult.plan;
      if(plan.stops)stopResult=compactResult;
    }
  }else if(longJob){
    const key=JSON.stringify(['whole',mode,cfg,score.beats,score.notes,policyArgs()]);
    if(compactCache?.key!==key){requestSearch(key,undefined,mode==='straight'?'full-straight':'plan');path=[];plan=emptyAreaPlan(validScore,cfg)}
    else{cancelSearch();compactResult=compactCache;plan=compactResult.plan;path=compactResult.path}
  }else if(restricted&&mode!=='custom'){
    path=[];plan=emptyAreaPlan(validScore,cfg);
    if(!edit&&!invalid&&painted.size){
      const key=JSON.stringify([cfg,score.beats,score.notes,score.measures,policyArgs(),mode,[...painted.keys()].sort()]);
      if(compactCache?.key!==key)requestSearch(key,undefined);
      else{cancelSearch();compactResult=compactCache;path=compactResult.path;plan=compactResult.plan}
    }else cancelSearch();
  }else if(mode==='compact'&&!invalid){
    const key=JSON.stringify([cfg,score.beats,score.notes,score.measures,policyArgs()]);
    if(compactCache?.key!==key){
      const basePlan=arrange(validScore,path,cfg);
      requestSearch(key,basePlan);
      if(!compactJob&&compactCache?.key===key){compactResult=compactCache;path=compactResult.path;plan=compactResult.plan}
      else plan=basePlan;
    }else{
      cancelSearch();compactResult=compactCache;path=compactResult.path;plan=compactResult.plan;
    }
  }else{cancelSearch();plan=null}

  if(!stopResult&&lockedTiles&&!invalid&&!compactJob&&(!restricted||mode==='custom'||compactResult?.feasible)){
    const segs=segments(path),goal=targets(validScore,cfg),tiles=lockedTiles,events=simulate(tiles,segs,cfg);
    plan={tiles,segs,goal,events,report:compare(goal,events,routeLength(segs)),reasons:new Map()};
  }else if(!plan){
    const customRegion=restricted&&mode==='custom'&&painted.size?paintedRegion(painted.values()):undefined;
    plan=arrange(validScore,path,cfg,{region:customRegion,minimizeTiles:mode==='custom'&&$('plan-tradeoff').value==='route'});
  }

  visitCounts=new Map();for(const e of plan.report.matched.values())visitCounts.set(e.tile,(visitCounts.get(e.tile)||0)+1);
  staffMarks=new Map();
  if(pianoDoc||duetMode!=='source'||ex?.id==='pressure-duet')for(const n of plan.goal){
    const tile=plan.report.matched.get(n.id)?.tile;if(tile===undefined)continue;
    if(n.parts){for(const p of n.parts)staffMarks.set(tile,(staffMarks.get(tile)||0)|(p.role==='lead'?1:2));continue}
    if(!pianoDoc){staffMarks.set(tile,(staffMarks.get(tile)||0)|(n.part?.includes('主旋律')?1:0)|(n.part?.includes('伴奏')?2:0));continue}
    for(const written of n.written||[])staffMarks.set(tile,(staffMarks.get(tile)||0)|(1<<written.hand));
  }
  syncPolicyPills();
  $('field-strategy').hidden=mode!=='compact';
  $('running-turn-rule').hidden=cfg.speed<=8.5||mode==='straight';
  $('skeleton-tools').hidden=mode!=='custom'||edit;
  $('custom-tools').hidden=!restricted;
  $('edit').hidden=!restricted;
  syncAreaTools();
  if(mode==='custom'){
    const curLen=routeLength(plan.segs);
    $('skel-length').textContent='路程 '+bFmt(curLen)+' / '+bFmt(neededLen)+' 砖 · '+(plan.segs.length?plan.segs.length-1:0)+' 弯';
    $('skel-undo').disabled=!history.length;
  }

  handHint();
  setupInspector(compactResult);showCompact(compactResult);

  const fixed=!!(ex?.times||ex?.full||pianoDoc);
  $('score').readOnly=fixed;$('bpm').disabled=!!ex?.times;
  if($('bpm-slider'))$('bpm-slider').disabled=!!ex?.times;
  document.querySelectorAll('#note-stickers button').forEach(b=>b.disabled=fixed);

  $('score-name').innerHTML=esc(sourceName||'自定义简谱')+(fixed&&!ex?.full&&!pianoDoc?' · <button class="inline-action" id="unlock" type="button">解锁编辑</button>':'');
  if($('unlock'))$('unlock').onclick=()=>{ex=null;sourceName='自定义简谱';lockedTiles=null;history=[];rebuild();$('score').focus()};
  const pairs=groupOnsets(plan.goal).filter(g=>g.length>1);
  $('score-count').textContent=invalid?'待修正':score.notes.length+' 音 · '+fmt(score.beats,1)+' 拍'+(pairs.length?' · '+pairs.length+' 双音步':'');
  $('beat-distance').innerHTML=bFmt(cfg.speed*60/cfg.bpm)+' 砖/拍';

  for(const id of ['straight','custom','compact','skeleton']){
    if(!$(id))continue;
    const on=id==='custom'?restricted&&mode!=='custom':id==='skeleton'?mode==='custom'&&!edit:mode===id&&(!restricted||id!=='compact'||!edit);
    $(id).classList.toggle('active',on);$(id).setAttribute('aria-pressed',String(on));
  }
  $('stage').classList.toggle('editing',edit);
  $('edit').classList.toggle('active',edit);
  $('edit').setAttribute('aria-pressed',String(edit));
  $('edit-bar').hidden=!edit;
  $('undo').disabled=!history.length;
  $('p2-undo').disabled=!history.length;
  $('sim').disabled=invalid||!plan.segs.length||!!compactJob;
  if(pianoDoc){
    const complete=!invalid&&compactResult?.feasible!==false&&completeScore(plan.report,plan.goal);
    $('sim').disabled||=!complete;$('hear-tiles').disabled=$('sim').disabled;
    if(!invalid&&!complete&&!compactJob&&!edit)$('piano-detail').append(' 当前路线未通过整段校验，仍可分轨试听原谱。');
    if(ex?.practiceWindow&&!complete&&!edit&&!compactJob&&(pianoFrom!==ex.practiceWindow[0]||pianoTo!==ex.practiceWindow[1]))$('piano-detail').append(' 要试跑可点「跑砖练习段」。');
  }
  $('original').disabled=invalid;
  $('p1-listen').disabled=invalid;
  $('export-json').disabled=invalid||!!(ex?.full&&baseScore.unsupported?.length)||!plan.tiles.length||!!(pianoDoc&&$('hear-tiles').disabled);
  $('duration').textContent=fmt(duration('sim'))+' s';
  $('stop-strip').hidden=!pianoDoc?.autoStops;
  updateEightComparison();
  $('stop-title').textContent=sourceName;
  $('auto-stops').checked=autoStops;
  $('show-stops').hidden=!plan.stops;
  showStopCue();

  const {missing,extra,split}=plan.report;
  const precision=$('placement-precision');
  $('focus-spacing').hidden=invalid||edit||!!compactJob||plan.events.length<2;
  if(invalid||!plan.goal.length||compactJob||edit){precision.textContent='';precision.hidden=true}
  else{
    const t=timingAudit(plan,cfg),gs=t.gaps.map(g=>fmt(g,2)),detail=Object.entries(t.parts).map(([k,p])=>k+'平均 '+fmt(p.meanMs,1)+' ms').join(' / ');
    precision.hidden=false;
    precision.textContent='摆位步进 半砖（2 小格） · '+(t.matched<t.expected?'已匹配音的':'')+'最大起音偏差 '+fmt(t.maxMs,1)+' ms'+(detail?' · '+detail:'')+(gs.length?' · 实际起音间隔 '+gs.slice(0,6).join('、')+(gs.length>6?'…':'')+' 小格':'');
  }
  $('status').className=invalid||missing.length||extra.length||split.length?'warn':'';
  $('status').innerHTML=invalid?icon('info',14)+'待修正简谱':missing.length||extra.length?icon('info',14)+missing.length+' 漏音 · '+extra.length+' 误触':icon('check',14)+'触发 '+plan.events.length+' / '+plan.goal.length+' · '+plan.tiles.length+' 砖';
  if(split.length){if(!missing.length&&!extra.length)$('status').innerHTML=icon('info',14)+'触发 '+plan.events.length+' / '+plan.goal.length;$('status').append(' · '+split.length+' 双音错开')}
  if(!invalid&&!compactJob&&cfg.speed>8.5&&plan.segs.length>1){
    const ca=runningCornerAudit(plan,cfg);
    $('status').append(turnSummary(ca));
    if(ca.blockedTurns){
      $('export-json').disabled=true;
      $('status').className='warn';
      $('status').append(' · 请将弯点移到空地或单砖中心');
    }else if(ca.cornerDuals>0||(mode==='custom'&&ca.cornerRapid>0)){
      $('status').className='warn';
      $('status').append(ca.cornerDuals>0?' · 拐弯或衔接处含双音 '+ca.cornerDuals+' 处':' · 拐弯或衔接处含高频连踩 '+ca.cornerRapid+' 处');
    }
  }
  if(plan.stops)$('status').append(' · 停步 '+plan.stops.length+' 次');
  else if(pianoDoc&&isPlayableFit(fitMode)&&!invalid&&!compactJob)$('status').append(fitMode==='phrase'?' · 乐句动态换挡':' · 自动适配谱');
  if(ex?.full&&baseScore.unsupported.length){$('status').className='warn';$('status').append(' · '+baseScore.unsupported.length+' 缺砖')}
  if(compactResult?.feasible===false&&!lockedTiles){$('status').className='warn';$('status').append(' · 参考预览，未通过规划校验')}
  if(restricted&&!invalid){
    if(edit||!painted.size){$('status').textContent=edit?'正在涂选区域':'请先涂选区域';$('status').className=''}
    else if(compactResult?.feasible===false)$('status').textContent='限定区域内未找到完整跑法';
  }
  if(compactJob){$('status').className='warn';$('status').textContent='正在自动生成路径…'}
  syncDuet(compactResult);
  renderReport();if(refit)map?.fit();else map?.draw();review?.render(ex,plan);
}

$('focus-spacing').onclick=()=>{
  if(!plan?.segs?.length)return;
  const byId=new Map(plan.tiles.map(t=>[t.id,t])),at=new Map();let best=null,previous=null;
  for(const e of plan.events){if(!at.has(e.d))at.set(e.d,[]);at.get(e.d).push(e)}
  for(const group of at.values()){
    if(previous)for(const a of previous)for(const b of group){
      const ta=byId.get(a.tile),tb=byId.get(b.tile),q=locate(plan.segs,a.d),r=locate(plan.segs,b.d);
      if(!ta||!tb||ta.id===tb.id)continue;
      const cross=q.s.dx?tb.y-ta.y:tb.x-ta.x,gap=b.d-a.d;
      const priority=q.s===r.s&&cross!==0?0:q.s===r.s?1:2;
      if(!best||priority<best.priority||priority===best.priority&&gap<best.gap)best={ta,tb,q,r,gap,priority,ms:(b.time-a.time)*1000};
    }
    previous=group;
  }
  if(!best){hint('此段没有两个不同砖位的连续起音');return}
  const {ta,tb,q,r,gap}=best;
  stop();map.focusPositions([ta,tb],[q,r]);hint(tid(ta.id)+' → '+tid(tb.id)+' · 左上角位移 ΔX '+(tb.x-ta.x)+'、ΔY '+(tb.y-ta.y)+' 小格 · 沿路起音相隔 '+fmt(gap,3)+' 小格（'+fmt(best.ms,1)+' ms）');
};

function snapshot(){
  history.push({mode,customPath:structuredClone(customPath),lockedTiles:structuredClone(lockedTiles),edit,restricted,painted:new Map(painted),brush});
  if(history.length>60)history.shift();
}
function clearAreaParam(){
  const url=new URL(location.href);if(url.searchParams.has('area')){url.searchParams.delete('area');historyReplace(url)}
}
function syncAreaTools(){
  $('area-count').textContent='已涂 '+painted.size+' 格';
  $('brush-hint').textContent=areaShape==='rect'?'拖出矩形框选，可连续框多块':brush==='erase'?'拖动擦除方块（Shift+拖动框选擦除）':'拖动逐格涂选（Shift+拖动框选）';
  const tool=areaShape==='rect'?'box':brush;
  for(const [id,v] of [['p2-box','box'],['p2-draw','paint'],['fork-auto','erase']]){
    const on=edit&&tool===v;$(id).classList.toggle('active',on);$(id).setAttribute('aria-pressed',String(on));
  }
  $('done').disabled=!painted.size;
}
function startArea(tool='box'){
  const entering=!restricted,wasEditing=edit;
  if(entering){snapshot();mode='compact';restricted=true}
  areaShape=tool==='box'?'rect':'cell';brush=tool==='erase'?'erase':'paint';edit=true;lockedTiles=null;selected=null;rebuild();
  if(!wasEditing)map?.brushView(entering);
  hint('每格一块 4×4 地砖。先拖框选出大块区域，再用「涂选」「擦除」逐格修改；Shift+拖动随时框选。完成后点「完成并规划」。');
}
function finishArea(){
  if(!restricted)return;
  edit=false;lockedTiles=null;selected=null;rebuild(true);
  hint(painted.size?'规划只使用已涂方块':'尚未涂选方块');
}
function beginStroke(){stroke={original:new Map(painted),saved:false}}
function paintCells(cells){
  if(!stroke)return;
  for(const p of cells){
    const key=cellKey(p.x,p.y),erase=brush==='erase';
    if(erase!==painted.has(key))continue;
    if(!stroke.saved){snapshot();stroke.saved=true}
    if(erase)painted.delete(key);else painted.set(key,p);
  }
  syncAreaTools();$('p2-undo').disabled=$('undo').disabled=!history.length;
}
function endStroke(cancel=false){
  if(!stroke)return;
  if(cancel&&stroke.saved){painted=stroke.original;history.pop()}
  if(stroke.saved){if(!cancel)clearAreaParam();compactCache=null;lockedTiles=null}
  stroke=null;syncAreaTools();$('p2-undo').disabled=$('undo').disabled=!history.length;
}
$('p2-box').onclick=()=>startArea('box');$('p2-draw').onclick=()=>startArea('paint');$('fork-auto').onclick=()=>startArea('erase');
$('edit').onclick=()=>edit?finishArea():startArea();
$('done').onclick=finishArea;
const clearCustom=()=>{snapshot();clearAreaParam();painted=new Map();edit=true;compactCache=null;lockedTiles=null;rebuild();hint('已清空。可重新涂选或撤销。')};
$('clear-path').onclick=clearCustom;$('p2-clear').onclick=clearCustom;
$('release-area').onclick=()=>{snapshot();clearAreaParam();restricted=false;painted=new Map();edit=false;lockedTiles=null;compactCache=null;rebuild(true);hint('已解除区域限制')};
const undoEdit=()=>{const last=history.pop();if(!last)return;({customPath,mode,lockedTiles,edit,restricted,painted,brush}=last);selected=null;compactCache=null;rebuild(!edit);hint('已撤销上一步')};
$('undo').onclick=undoEdit;$('p2-undo').onclick=undoEdit;
function routeMode(next){
  if(next==='area'){startArea();return}
  if(next==='custom'){
    const reqLen=neededRouteLen();
    const seed=path.length>=2?cleanPath(path):ensureSkeleton(customPath,reqLen);
    snapshot();mode='custom';edit=false;customPath=structuredClone(seed);lockedTiles=null;selected=null;
    rebuild(false);
    hint('手拉骨架：拖动圆点改拐角、拖动路线平移走廊，松手自动重排星砖');
    return;
  }
  if(mode===next&&!edit&&!restricted){if(next==='compact')$('regen-auto').click();return}
  savedSourceLayout=null;snapshot();mode=next;edit=false;lockedTiles=null;selected=null;rebuild(true);
  hint(restricted?'保留已涂区域，按所选方式规划':next==='compact'?'自动规划路线':'直线布砖');
}
$('compact').onclick=()=>routeMode('compact');$('straight').onclick=()=>routeMode('straight');$('custom').onclick=()=>routeMode('area');
if($('skeleton'))$('skeleton').onclick=()=>routeMode('custom');

function neededRouteLen(){
  const s=invalid||!score?{notes:[],beats:0}:score;
  return Math.max(SIZE*2,straightLength(s,cfg));
}
function previewSkeleton(nextPath){
  customPath=nextPath;lockedTiles=null;
  if((score?.notes?.length||0)<=180){
    rebuild(false);
  }else{
    path=customPath;
    const segs=segments(customPath);
    plan={...plan,segs};
    $('skel-length').textContent='路程 '+bFmt(routeLength(segs))+' / 需 '+bFmt(neededRouteLen())+' 砖';
  }
}
function commitSkeleton(nextPath,basePath){
  history.push({mode,customPath:structuredClone(basePath),lockedTiles:null,edit,restricted,painted:new Map(painted),brush});
  if(history.length>60)history.shift();
  customPath=nextPath;lockedTiles=null;
  rebuild(false);
  hint('骨架已更新，已沿新路线自动重排 '+plan.tiles.length+' 块星砖');
}
function appendSkeletonNode(worldPt,freeSnap=false){
  snapshot();
  const step=(freeSnap||!$('skel-snap-brick')?.checked)?TILE_STEP:SIZE;
  customPath=appendSkeletonPoint(ensureSkeleton(customPath,neededRouteLen()),worldPt,step);
  lockedTiles=null;rebuild(false);
  hint('已在末尾追加直角走廊');
}
function removeSkeletonNodeAction(nodeIdx){
  snapshot();
  customPath=removeSkeletonNode(customPath,nodeIdx);
  lockedTiles=null;rebuild(false);
  hint('已折叠该拐点并重新排砖');
}

$('skel-from-auto').onclick=()=>{
  if(invalid)return;
  snapshot();
  const auto=autoPlanRoute(score,cfg,policyArgs());
  customPath=ensureSkeleton(auto.path,neededRouteLen());
  mode='custom';edit=false;lockedTiles=null;selected=null;
  rebuild(true);
  hint('已载入自动规划骨架，可自由拖动拐点或走廊绕开障碍');
};
$('skel-seed-s').onclick=()=>{
  snapshot();
  customPath=seedSerpentineSkeleton(neededRouteLen());
  mode='custom';edit=false;lockedTiles=null;selected=null;
  rebuild(true);
  hint('已生成 S 形折叠路线骨架');
};
$('skel-fit-len').onclick=()=>{
  snapshot();
  customPath=fitSkeletonLength(customPath,neededRouteLen());
  lockedTiles=null;rebuild(false);
  hint('已延伸末尾直道补齐曲目所需总长');
};
$('skel-undo').onclick=undoEdit;
$('skel-milp').onclick=()=>{
  if(invalid||mode!=='custom'||customPath.length<2)return;
  milpRouteJob?.terminate();
  const btn=$('skel-milp');
  btn.disabled=true;btn.textContent='正在运行 HiGHS 整数精排…';
  const w=new Worker(new URL('./compact-worker.js',import.meta.url),{type:'module'});
  milpRouteJob=w;
  const restore=()=>{btn.disabled=false;btn.textContent='HiGHS 整数省砖精排';if(milpRouteJob===w)milpRouteJob=null};
  w.onmessage=({data})=>{
    w.terminate();restore();
    if(!data?.feasible||!data.tiles){hint(data?.reason||'当前骨架未能求得完整省砖布局');return}
    snapshot();
    lockedTiles=data.tiles;
    rebuild(false);
    hint('HiGHS 整数精排完成：共 '+data.tiles.length+' 块星砖（'+data.status+'）');
  };
  w.onerror=()=>{w.terminate();restore();hint('后台整数精排未完成')};
  w.postMessage({
    type:'milp-route',
    score,
    cfg,
    path:customPath,
    preference:$('plan-tradeoff').value,
    areaCells:restricted&&painted.size?[...painted.values()]:null
  });
};

function move(tile){
  if(compactJob){hint('路径生成完成后可调砖位');return false}
  if(!Number.isSafeInteger(tile.x)||!Number.isSafeInteger(tile.y)||Math.max(Math.abs(tile.x),Math.abs(tile.y))>100000){hint('坐标需为整数');return false}
  if(!isAlignedTile(tile)){hint('地砖只能按半砖（2 小格）步进错位摆放，不能停在 1/4 砖位');return false}
  if(restricted&&(!compactCache?.region||!compileLand(compactCache.region).tile(tile))){hint('整块星砖必须放在已涂区域内');return false}
  if(plan.tiles.some(t=>t.id!==tile.id&&overlaps(t,tile))){hint('位置无效，星砖不能重叠');return false}
  const proposed=plan.tiles.map(t=>t.id===tile.id?{...t,x:tile.x,y:tile.y}:t);
  if(plan.stops&&!planStops(score,cfg,{...policyArgs(),straight:mode==='straight'},proposed)){
    hint('移动后无法完整触发或安全停步，已保留原位。可先关闭自动停步再调整。');return false;
  }
  snapshot();lockedTiles=proposed;selected=tile.id;rebuild();hint(tid(tile.id)+' 位置已更新');return true;
}
function select(id){
  if(compactJob){hint('路径生成完成后可查看砖位');return}
  const tile=plan.tiles.find(t=>t.id===id);if(!tile)return;
  selected=id;map.draw();renderReport();const ev=plan.events.filter(e=>e.tile===id);
  modal('星砖 '+tid(id),'<div class="tile-badge-row">'+note(tile.pitch)+'<span>砖位 ('+bFmt(tile.x)+', '+bFmt(tile.y)+') 砖</span><span>踩踏 '+ev.length+' 次</span></div><form id="tile-form" novalidate><div class="coords"><label>坐标 X（步进 2 = 半砖，每 4 = 1 砖）<input id="tx" type="number" step="2" min="-100000" max="100000" value="'+tile.x+'" required></label><label>坐标 Y（步进 2 = 半砖，每 4 = 1 砖）<input id="ty" type="number" step="2" min="-100000" max="100000" value="'+tile.y+'" required></label></div><div class="dialog-actions"><button class="primary" type="submit">保存坐标</button><span class="error" id="tile-error"></span></div></form>');
  $('tile-form').onsubmit=e=>{e.preventDefault();if(move({...tile,x:Number($('tx').value),y:Number($('ty').value)}))$('dialog').close();else $('tile-error').textContent=$('hint').textContent};
}

function table(head,rows){return '<div class="table-wrap"><table><thead><tr>'+head.map(h=>'<th scope="col">'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>'}
const row=c=>'<tr>'+c.map(v=>'<td>'+v+'</td>').join('')+'</tr>';

function renderReport(){
  if(!plan)return;
  document.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-selected',String(b.dataset.tab===tab))});
  const r=$('report'),{tiles,report,goal,events,segs}=plan;
  if(invalid){r.innerHTML='<p class="notice">'+esc(score.errors.join(' ')||'请先在第 1 页修正输入。')+'</p>';return}
  if(ex?.completeFile&&compactJob){r.innerHTML='<p class="table-note">整份乐谱已载入。后台正在核对跑砖，仍可试听原谱。</p>';return}
  if((restricted||!path.length)&&!edit&&!compactJob&&compactCache?.feasible===false&&compactCache.reason&&tab!=='bpm'){r.innerHTML='<p class="notice">'+esc(compactCache.reason)+'</p>';return}
  const mView=viewSegs?inspectedBars[barIndex]:null;
  const groups=groupOnsets(goal),chords=groups.filter(g=>g.length>1),byNote=new Map();
  for(const g of chords){
    const count=g.filter(n=>report.matched.has(n.id)).length;
    const label=g.map(n=>pitches[n.pitch][0]).join('+')+' · '+(count!==g.length?'缺音':report.split.some(s=>s[0].id===g[0].id)?'错开':'同响');
    for(const n of g)byNote.set(n.id,label);
  }
  let html='';
  if(tab==='tiles'){
    const count=pitches.map((p,i)=>{const n=tiles.filter(t=>t.pitch===i).length;return n?'<span class="mat-pill"><i class="swatch" style="background:'+p[2]+'"></i>'+p[0]+' ('+p[1]+') × <b>'+n+'</b></span>':''}).filter(Boolean);
    if(count.length)html+='<div class="material-bar">'+count.join('')+'</div>';
    const ids=new Map([...report.matched].map(([n,e])=>[e,n]));
    const order=new Map();let moment=0,prev=-Infinity;
    for(const e of events){if(e.d-prev>1e-7){prev=e.d;moment++}order.set(e,moment)}
    const tileIndex=new Map(tiles.map(t=>[t.id,t]));
    const clearance=events.map((e,i)=>{
      const next=events[i+1];if(!next||e.dir!==next.dir)return '—';
      const seg=segs.find(s=>e.d>=s.at-1e-7 && e.d<s.at+s.len-1e-7 && s.dir===e.dir);
      if(!seg||next.d>seg.at+seg.len+1e-7)return '—';
      const t=tileIndex.get(e.tile),u=tileIndex.get(next.tile);
      const gap=seg.dx?(u.x-t.x)*seg.dx-SIZE:(u.y-t.y)*seg.dy-SIZE;
      return gap>=0 && (seg.dx?t.y===u.y:t.x===u.x)?bFmt(gap)+' 砖':'—';
    });
    const visitsByTile=new Map();
    events.forEach((e,j)=>{let list=visitsByTile.get(e.tile);if(!list)visitsByTile.set(e.tile,list=[]);list.push({e,seq:order.get(e),gap:clearance[j]})});
    html+=table(['砖号','音名','砖块坐标 (砖)','细分坐标','触发顺序 / 目标音','方向','踩踏','到下砖净空','复用'],tiles.map(t=>{
      const all=visitsByTile.get(t.id)||[];
      const visits=mView?all.filter(o=>o.e.d>=mView.d-1e-7&&o.e.d<mView.until-1e-7):all;
      return row(['<button class="edit-tile" type="button" data-id="'+t.id+'">'+tid(t.id)+'</button>',note(t.pitch),'('+bFmt(t.x)+', '+bFmt(t.y)+')','('+t.x+', '+t.y+')',visits.map(({e,seq})=>'#'+seq+' / '+(ids.get(e)?'音 '+ids.get(e):'误触')).join('，')||'—',visits.map(o=>o.e.dir).join('，')||'—',all.length,visits.map(o=>o.gap).join('，')||'—',(visitCounts.get(t.id)||0)>1?'<span class="reuse-tag">复用</span>':'—']);
    }));
  }else if(tab==='events'){
    const gaps=new Map();let prev=null;
    for(const e of events)if(!gaps.has(e.d)){gaps.set(e.d,prev);prev=e}
    const elapsed=e=>{const last=e&&gaps.get(e.d);return last==null?'—':fmt(e.d-last.d,3)+' 小格 / '+fmt(1000*(e.time-last.time),1)+' ms'};
    html+=table(['序号','音名','路程 (砖)','谱面时刻','模拟时刻','偏差','砖号','轨','双轨同步','距上一起音'],(mView?goal.filter(t=>t.beat>=mView.beat-1e-7&&t.beat<mView.end-1e-7):goal).map(t=>{
      const e=report.matched.get(t.id),ms=e?(e.time-t.time)*1000:0;
      return row(['#'+t.id,note(t.pitch),bFmt(t.d)+' 砖',t.time.toFixed(3)+' s',e?e.time.toFixed(3)+' s':'—',e?(ms>0.05?'+':'')+fmt(ms,1)+' ms':'—',e?tid(e.tile):'<span class="bad">漏音</span>',t.part||'主旋律',byNote.get(t.id)||'—',elapsed(e)]);
    }).concat(report.extra.filter(e=>!mView||e.d>=mView.d-1e-7&&e.d<mView.until-1e-7).map(e=>row(['—',note(e.pitch),'—','—',e.time.toFixed(3)+' s','—','<span class="bad">'+tid(e.tile)+' 误触</span>','—','—',elapsed(e)]))));
  }else if(tab==='plates'){
    const len=routeLength(segs);
    html+='<p class="table-note">踩住时持续发声，离开后收音。中途停留或转身只延音，离开再踩才会重新起音。</p>'+table(['砖号','音名','按下时刻','完全离开','踩住时长','方向'],events.filter(e=>!mView||e.exit>=mView.d&&e.d<mView.until).map(e=>row([tid(e.tile),note(e.pitch),fmt(e.time,3)+' s',e.endInside&&e.exit===len?'终点仍按下':fmt(e.time+e.duration,3)+' s',(e.endInside?'≥ ':'')+fmt(e.duration,3)+' s',e.dir])));
  }else if(tab==='path'&&plan.stops){
    const steps=controlSheet(path,tiles,cfg,events,plan.stops).runs;
    const point=p=>'('+bFmt(p.x)+', '+bFmt(p.y)+')';
    html+='<p class="table-note">全程按键表 · 停步时松开方向键，停在指定砖上。到时按下一行的方向继续跑。</p>';
    html+=table(['段','按键 / 停步','位置 (砖)','时长','累计时间'],steps.map(s=>row([
      s.order,s.action==='wait'?'<span class="reuse-tag">停在 '+s.tiles.map(tid).join(' + ')+'</span>':'<span class="key-pill">'+s.key+'</span>',
      point(s.from)+(s.action==='wait'?'':' → '+point(s.to)),fmt(s.seconds,3)+' s',fmt(s.until,3)+' s'
    ])));
  }else if(tab==='path'){
    html+=table(['段','起点 → 终点 (砖)','按键','本段砖数','累计砖数','时刻'],(viewSegs??segs).map((s,i)=>row([s.number??i+1,'('+bFmt(s.a.x)+', '+bFmt(s.a.y)+') → ('+bFmt(s.b.x)+', '+bFmt(s.b.y)+')','<span class="key-pill">'+s.dir+'</span>',bFmt(s.len)+' 砖',bFmt(s.at+s.len)+' 砖',fmt((s.at+s.len)/cfg.speed,3)+' s'])));
  }else{
    if(compactJob){r.innerHTML='<p class="table-note">正在计算路线…</p>';return}
    if(ex?.times){r.innerHTML='<p class="table-note">原片实测时间固定，解锁编辑后可对比不同曲速。</p>';return}
    if(!recRows){
      const values=[...new Set([originalBpm,cfg.bpm,...[-4,-2,2,4].map(n=>Number((originalBpm+n).toFixed(1)))])].filter(b=>b>=20&&b<=400);
      if(restricted&&(!painted.size||edit)){r.innerHTML='<p class="notice">请先完成区域涂选。</p>';return}
      if(restricted||mode==='compact'&&score.notes.length>64){
        r.innerHTML='<p class="table-note">正在后台试排邻近曲速…</p>';
        if(!tempoJob){
          const worker=new Worker(new URL('./compact-worker.js',import.meta.url),{type:'module'});tempoJob=worker;
          worker.onmessage=e=>{if(tempoJob!==worker)return;cancelTempo();recRows=e.data;if(tab==='bpm')renderReport()};
          worker.onerror=()=>{if(tempoJob!==worker)return;cancelTempo();r.innerHTML='<p class="notice">曲速对比未完成。</p>'};
          worker.postMessage({type:'tempos',score:rawRunScore||score,fitTempo:!!rawRunScore,cfg,values,originalBpm,...policyArgs(),...areaOptions()});
        }
        return;
      }
      recRows=values.map(b=>{
        const c={...cfg,bpm:b},candidate=rawRunScore?fitTileTiming(rawRunScore,c):score,p=mode==='straight'?straightPath(candidate,c):path;
        const timed=plan.stops&&planStops(candidate,c,{...policyArgs(),straight:mode==='straight'});
        const l=timed?.plan??(mode==='compact'?autoPlanRoute(candidate,c,policyArgs()).plan:arrange(candidate,p,c));
        return {b,m:metrics(l,c),timing:timingAudit(l,c),missing:l.report.missing.length,extra:l.report.extra.length,split:l.report.split.length,tiles:l.tiles.length};
      }).sort((a,b)=>tempoOrder(a,b,originalBpm));
    }
    html+=table(['BPM','平均偏差','漏 / 误','难度','砖数','占地 (砖²)','操作'],recRows.map(({b,m,missing,extra,tiles,unavailable},i)=>unavailable?row([b,'—','无可行路线','—','—','—','—']):row([b+(b===originalBpm?' · 原速':'')+(i===0?' · 优先':''),fmt(m.mean,1)+' ms',missing+' / '+extra,m.difficulty,tiles,fmt(m.area/(SIZE*SIZE),1)+' 砖²',b===cfg.bpm?'<span class="good">当前</span>':'<button class="inline-action" type="button" data-bpm="'+b+'">应用</button>'])));
  }
  if(report.missing.length)html+='<div class="notice">'+report.missing.map(t=>'第 '+t.id+' 音 '+pitches[t.pitch][1]+'（'+bFmt(t.d)+' 砖）：'+(plan.reasons.get(t.id)||'无匹配触发')).join('<br>')+'</div>';
  if(report.split.length)html+='<div class="notice">'+report.split.map(g=>'第 '+fmt(g[0].beat)+' 拍 '+g.map(n=>pitches[n.pitch][0]).join('+')+' 未同时触发').join('<br>')+'</div>';
  if(report.extra.length)html+='<div class="notice">误触：'+report.extra.map(e=>tid(e.tile)+'（'+bFmt(e.d)+' 砖 '+pitches[e.pitch][1]+'）').join('，')+'</div>';
  r.innerHTML=html;
  r.querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>select(Number(b.dataset.id)));
  r.querySelectorAll('[data-bpm]').forEach(b=>b.onclick=()=>{cfg.bpm=Number(b.dataset.bpm);$('bpm').value=cfg.bpm;syncCfg();compactCache=null;lockedTiles=null;history=[];rebuild(mode==='straight')});
}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;renderReport()});

function showStanding(standing){
  $('stand').setAttribute('aria-pressed',String(standing));
  $('stand').textContent=standing?'继续前进':'停步延音';
}
$('stand').onclick=()=>{if(playing==='sim')showStanding(audio.standStill())};
async function listen(which){
  if(which==='sim'&&$('sim').disabled)return;
  if(playing===which){stop();return}stop();playing=which;const version=playVersion;
  const sim=which==='sim',p1=which==='p1';
  if(p1)$('p1-listen').innerHTML=icon('stop')+'<span>停止试听</span>';
  else{
    const btn=sim?$('sim'):$('original');
    btn.innerHTML=icon('stop')+'<span>停止试听</span>';
    const mirror=sim?$('compare-sim'):$('compare-score');mirror.textContent='停止';
  }
  if(sim)$('duet-run').textContent='停止跑砖';
  const len=duration(sim?'sim':'original');$('duration').textContent=fmt(len)+' s';
  const seq=audio.tileWindow(sim?plan.events:targets(score,cfg),0,len);
  try{
    await audio.play(seq,len,t=>{
      $('clock').textContent=t.toFixed(2)+' s';
      $('progress').style.width=Math.min(100,t/Math.max(.001,len)*100)+'%';
      if(sim)$('stand').hidden=t<=0||t>=len;
      musicBoxStrip?.setPlayhead(pianoDoc&&score.adaptation?referenceClock(t,score.adaptation):t);
      if(sim&&visibleField){
        const d=playDistance(t),now=inspectedBars.findIndex(m=>d<m.until-1e-7);
        const i=now<0?inspectedBars.length-1:now;if(i!==barIndex)setView(i,false);turnCue(d);
      }
      if(sim){animateRun(playDistance(t));if(plan.stops)showStopCue(t)}
    },()=>{
      if(version!==playVersion)return;
      stop();
    },false,sim);
  }catch{if(version!==playVersion)return;stop();hint('音频未就绪')}
}
$('compare-sim').onclick=()=>listen('sim');$('compare-score').onclick=()=>listen('original');
$('sim').onclick=()=>listen('sim');$('original').onclick=()=>listen('original');
$('p1-listen').onclick=()=>isStudioOriginal()?$('play-clip').click():listen('p1');

function changePart(){compactCache=null;lockedTiles=null;selected=null;history=[];rebuild(mode!=='custom');if(!pendingConvert&&!pianoDoc&&activeClip?.kind==='score')setClipFromCurrentScore(false,false)}
$('accompaniment').oninput=()=>{suggestedChords=false;changePart()};$('thirds').onchange=changePart;
$('score').oninput=()=>{
  useWrittenMelody=true;
  if(ex&&!restricted){mode='compact';customPath=[];edit=false}
  ex=null;sourceName='自定义简谱';
  compactCache=null;lockedTiles=null;selected=null;history=[];stop();
  rebuild(mode!=='custom');
  setClipFromCurrentScore(true);
};

for(const key of Object.keys(defaults).filter(key=>$(key)))$(key).addEventListener('input',()=>{
  const el=$(key);
  if(el.value!==''&&el.validity.valid){
    if(key==='bpm'&&gridLockActive()){currentLock()[cfg.speed<=8.5?'walk':'run']=false;bpmBeforeLock=null;hint('已关闭半砖锁拍，按手动曲速编排')}
    cfg[key]=Number(el.value);if(key==='bpm'){if(!ex&&!pianoDoc)originalBpm=cfg.bpm;$('conv-bpm').value=cfg.bpm}
  }
  syncSliders();
  compactCache=null;history=[];
  lockedTiles=duetMode==='source'&&mode==='custom'&&ex?.tiles&&JSON.stringify(path)===JSON.stringify(ex.path)&&$('accompaniment').value.trim()===(ex.accompaniment||'').trim()&&!$('thirds').checked?structuredClone(ex.tiles):null;
  rebuild(mode!=='custom');if(pianoDoc&&key==='bpm')setClipFromCurrentScore(false);
});
$('bpm-slider').oninput=e=>{$('bpm').value=e.target.value;$('bpm').dispatchEvent(new Event('input',{bubbles:true}))};
$('grid-lock').onchange=()=>{
  currentLock()[cfg.speed<=8.5?'walk':'run']=$('grid-lock').checked;
  compactCache=null;lockedTiles=null;history=[];rebuild(true);
  if(pianoDoc)setClipFromCurrentScore(false);
  hint($('grid-lock').checked?'已开启半砖锁拍，节奏按半砖格对齐':'已关闭半砖锁拍，恢复原曲速');
};
$('speed-slider').oninput=e=>{$('speed').value=e.target.value;$('speed').dispatchEvent(new Event('input',{bubbles:true}))};
document.querySelectorAll('[data-speed]').forEach(b=>b.onclick=()=>{
  $('speed').value=b.dataset.speed;
  $('speed').dispatchEvent(new Event('input',{bubbles:true}));
  const sp=Number(b.dataset.speed);
  hint(Math.abs(sp-WALK_SPEED)<0.08?'已切换为走路方案（1.43 砖/秒），已重排路线与星砖':Math.abs(sp-RUN_SPEED)<0.08?'已切换为跑步方案（4.85 砖/秒），已重排路线与星砖':'已按当前移速重排路线与星砖');
});

// Multi-format Song Import

async function readScoreJson(file){
  if(file.size>8*1024*1024)throw Error('乐谱文件超过 8 MB。');
  const data=JSON.parse(await file.text());
  if(data?.schema==='studio-score/v1')return readStudioScore(data);
  if(data?.schema==='star-tile-bridge/v1')return readTilePackage(data);
  throw Error('请选择原谱 .score.json 或星砖包 .tile.json。');
}
$('import-whole').onclick=()=>$('whole-file').click();
$('whole-file').onchange=async()=>{
  const f=$('whole-file').files[0];if(!f)return;
  try{const doc=/\.json$/i.test(f.name)?await readScoreJson(f):/\.txt$/i.test(f.name)?readNumberedFile(await f.text(),f.name):/\.midi?$/i.test(f.name)?parseMidiBuffer(await f.arrayBuffer(),{whole:true}).pianoDocument:await readPianoFile(f);await importWhole(f,doc)}
  catch(e){$('clip-meta').textContent='整谱导入失败：'+e.message}finally{$('whole-file').value=''}
};
async function importBrowserAudio(file,version){
  if(!file?.size)throw Error('请选择非空的音频文件。');
  const request=++editionRequest;
  $('clip-meta').textContent='浏览器正在解码音频…';
  let decoded;
  try{decoded=await audio.decodeAudio(await file.arrayBuffer())}
  catch{throw Error('浏览器无法解码这份录音。请尝试 MP3、WAV 或更短的片段。')}
  if(version!==loadVersion||request!==editionRequest)return;
  $('clip-meta').textContent='浏览器正在识别 '+fmt(decoded.duration,1)+' 秒音频的主旋律…';
  const clip=await browserMelody(decoded);
  if(version!==loadVersion||request!==editionRequest)return;
  leavePiano();
  ex=null;sourceName=file.name;importedAudio=decoded;
  bpmBeforeLock=null;
  $('full-panel').hidden=true;
  $('score-name').textContent=sourceName;
  $('score').value=$('accompaniment').value='';
  $('thirds').checked=false;
  clipEditStack=[];originalSongSnapshot=null;
  rawClip=structuredClone(clip);activeClip=clip;clipModified=false;
  $('conv-bpm').value=clip.bpm;
  $('conv-grid').value='source';
  $('conv-transpose').value='auto';
  $('transpose-mode').value='browser';
  setPendingConvert(true);
  syncPiano();
  goPage(1);
  timeline.setClip(activeClip,false);
  sideDrawers?.clearActiveProject();
  sideDrawers?.syncSourceTitle(sourceName);
  $('clip-meta').textContent=file.name+' · '+fmt(clip.duration,1)+'s · 识别 '+clip.notes.length+' 音 · 可试听修音后转为简谱';
}

$('import').onclick=()=>$('file').click();
$('file').onchange=async()=>{
  const f=$('file').files[0];if(!f)return;
  const version=++loadVersion;
  stop();
  const lower=f.name.toLowerCase();
  try{
    if(lower.endsWith('.json')){
      await importWhole(f,await readScoreJson(f));
    }else if(/\.(?:mxl|musicxml|xml)$/.test(lower)){
      const doc=await readPianoFile(f);
      await importWhole(f,doc);
    }else if(lower.endsWith('.txt')||f.type==='text/plain'){
      if(f.size>128*1024){$('clip-meta').textContent='文本超过 128 KB';return}
      const text=await f.text();
      if(text.trimStart().startsWith('星砖简谱 v1')){await importWhole(f,readNumberedFile(text,f.name));return}
      if(pianoDoc)$('accompaniment').value='';leavePiano();ex=null;sourceName=f.name;importedAudio=null;
      setPendingConvert(false);
      $('score').readOnly=false;$('score').value=text;
      mode='compact';compactCache=null;lockedTiles=null;history=[];selected=null;
      rebuild(true);setClipFromCurrentScore(false);
    }else if(lower.endsWith('.mid')||lower.endsWith('.midi')||f.type.includes('midi')){
      const buf=await f.arrayBuffer();
      const clip=parseMidiBuffer(buf);
      if(clip.pianoDocument){
        const doc=clip.pianoDocument;
        await importWhole(f,doc);return;
      }
      if(pianoDoc)$('accompaniment').value='';leavePiano();ex=null;sourceName=f.name;importedAudio=null;
      $('score-name').textContent=f.name;
      clipEditStack=[];originalSongSnapshot=null;
      rawClip=structuredClone(clip);activeClip=clip;clipModified=false;
      $('conv-bpm').value=clip.bpm;
      $('clip-meta').textContent=f.name+' · '+fmt(clip.duration,1)+'s · '+clip.notes.length+' 音 · 裁剪或修音后点「转为简谱」';
      setPendingConvert(true);
      timeline.setClip(activeClip,false);
    }else await importBrowserAudio(f,version);
  }catch(err){
    if(version===loadVersion)$('clip-meta').textContent='导入失败：'+(err?.message||'格式不支持');
  }finally{$('file').value=''}
};

function captureProjectSnapshot(){
  const u=plan&&!isStudioOriginal()?usage(plan):null;
  return {
    sourceName:sourceName||'自定义简谱',
    payload:{
      kind:pianoDoc?'piano':ex?.full?'full':'jianpu',
      exId:ex?.id||null,
      workId:ex?.workId||null,
      completeFile:!!ex?.completeFile,
      sourceName:sourceName||'自定义简谱',
      scoreText:$('score').value,
      accText:$('accompaniment').value,
      thirds:$('thirds').checked,
      chordVoicing,
      pianoDocument:pianoDoc?structuredClone(pianoDoc):null,
      pianoFrom,
      pianoTo,
      fullFrom,
      fullTo,
      fullFit:$('full-fit')?.checked??true,
      mapSharp:$('map-sharp')?.checked??true,
      fitMode,
      manualKey,
      tileTexture,
      duetMode,
      duetDelay:$('duet-delay').value,
      duetStep:$('duet-step').value,
      conversion,
      bpm:bpmBeforeLock??cfg.bpm,
      gridLock:{...currentLock()},
      autoStops,
      speed:cfg.speed,
      mode,
      strategy:$('field-policy').value,
      tradeoff:$('plan-tradeoff').value,
      customPath:structuredClone(customPath),
      restricted,
      paintedCells:[...painted.values()],
      lockedTiles:lockedTiles?structuredClone(lockedTiles):null,
      currentPage
    },
    summary:{
      measures:pianoDoc?pianoDoc.measures.length:score?.measures?.length||0,
      noteCount:isStudioOriginal()?pianoPart.source.length:score?.notes?.length||0,
      tileCount:plan?.tiles?.length||0,
      gait:cfg.speed<=8.5?'走路':'跑步',
      sizeBricks:u?Math.ceil(u.siteWidth/SIZE)+'×'+Math.ceil(Math.max(SIZE,u.siteHeight)/SIZE)+' 砖':'—'
    }
  };
}

async function restoreProjectRecord(rec){
  const p=rec?.payload;
  if(!p)return;
  stop();
  sourceName=rec.name||p.sourceName||'星砖工程';
  autoStops=p.autoStops??!!p.pianoDocument?.autoStops;
  if($('project-name-input'))$('project-name-input').value=sourceName;
  cfg={...defaults,bpm:Number(p.bpm)||defaults.bpm,speed:Number(p.speed)||defaults.speed};
  bpmBeforeLock=null;
  if(p.pianoDocument?.tileSpeed)tileGridLock={walk:!!p.gridLock?.walk,run:!!p.gridLock?.run};
  else if(p.gridLock&&typeof p.gridLock==='object'){gridLock.walk=p.gridLock.walk!==false;gridLock.run=!!p.gridLock.run}
  originalBpm=cfg.bpm;defaultSpeed=cfg.speed;syncCfg();
  chordVoicing=p.chordVoicing||'arpeggio';
  document.querySelectorAll('#voicing-modes button').forEach(b=>b.classList.toggle('active',b.dataset.voicing===chordVoicing));
  fitMode=p.fitMode||'playable';
  manualKey=p.manualKey??null;
  tileTexture=p.tileTexture&&Object.hasOwn(TEXTURE_MODES,p.tileTexture)?p.tileTexture:'melody-first';
  duetMode=p.duetMode&&Object.hasOwn(DUET_MODES,p.duetMode)?p.duetMode:'source';
  $('duet-mode').value=$('preview-duet-mode').value=duetMode;
  if(p.duetDelay)$('duet-delay').value=p.duetDelay;
  if(p.duetStep)$('duet-step').value=p.duetStep;
  conversion=['source','solo','dual'].includes(p.conversion)?p.conversion:'source';
  if(p.strategy)$('field-policy').value=p.strategy;
  if(p.tradeoff)$('plan-tradeoff').value=p.tradeoff;
  syncPolicyPills();

  if(p.kind==='piano'&&p.pianoDocument){
    leavePiano();
    pianoDoc=structuredClone(p.pianoDocument);
    if(isStudioOriginal()){
      cfg.bpm=originalBpm=pianoDoc.bpm;
      syncCfg();
      $('transpose-mode').value='browser';
    }
    ex={id:p.exId||('proj-'+rec.id),workId:p.workId,name:sourceName,pianoDocument:pianoDoc,completeFile:p.completeFile!==false,bpm:cfg.bpm,text:'',compact:true};
    keyMemo=null;
    setPianoRange(p.pianoFrom||1,p.pianoTo||pianoDoc.measures.length);
  }else if(p.kind==='full'){
    leavePiano();
    if(!fullData){
      const r=await fetch(new URL('../scores/haruhikage.json',import.meta.url));
      if(r.ok)fullData=await r.json();
    }
    ex=resolveExample('haruhikage');
    fullFrom=p.fullFrom||1;fullTo=p.fullTo||(fullData?.bars||136);
    if($('full-fit'))$('full-fit').checked=p.fullFit!==false;
    if($('map-sharp'))$('map-sharp').checked=p.mapSharp!==false;
  }else{
    leavePiano();
    ex=p.exId?resolveExample(p.exId):null;
    $('score').value=p.scoreText||'';
    $('accompaniment').value=p.accText||'';
    $('thirds').checked=!!p.thirds;
  }

  mode=p.mode||'compact';
  customPath=Array.isArray(p.customPath)?structuredClone(p.customPath):[];
  restricted=!!p.restricted;
  painted=new Map((p.paintedCells||[]).map(c=>[cellKey(c.x,c.y),{x:c.x,y:c.y}]));
  edit=false;
  lockedTiles=Array.isArray(p.lockedTiles)?structuredClone(p.lockedTiles):null;
  selected=null;history=[];compactCache=null;
  setPendingConvert(false);
  rebuild(true);
  setClipFromCurrentScore(false);
  if(isStudioOriginal())goPage(1);
  else if(p.currentPage)goPage(p.currentPage);
}

sideDrawers=initSideDrawers({
  getSnapshot:captureProjectSnapshot,
  restoreProject:restoreProjectRecord,
  getExamplesContext:()=>({ex,wholeManifest,wholeLibraryNotice,savedSongs}),
  onChooseExample:async id=>{
    await choose(id,'whole');
    sideDrawers?.syncSourceTitle(sourceName);
  },
  onImportNetworkSong:async({file,doc,title,autoGoto2})=>{
    await importWhole(file,doc);
    sourceName=title;
    if($('project-name-input'))$('project-name-input').value=title;
    $('score-name').textContent=title;
    goPage(autoGoto2&&!isStudioOriginal()?2:1);
  },
  hint
});

review=createReview({choose,stopAudio:stop,highlight:id=>{const tile=plan?.report.matched.get(id)?.tile;map?.animate(null,tile?[tile]:[])}});
$('open-review').onclick=()=>{
  if(ex?.take===undefined)choose('take0');
  else $('review').hidden=!$('review').hidden;
};

map=createMap($('map'),()=>({...plan,path,edit,selected,visitCounts,staffMarks,midiParts:duetMode!=='source'||ex?.id==='pressure-duet'||pianoDoc?.format==='midi',viewSegs,viewPath,restricted,painted,brush,areaShape,skeleton:mode==='custom'&&!edit&&!ex?.times,skeletonSnap:$('skel-snap-brick')?.checked?SIZE:TILE_STEP,neededLen:neededRouteLen(),currentPage}),{move,select,beginStroke,paintCells,endStroke,previewSkeleton,commitSkeleton,appendSkeletonNode,removeSkeletonNode:removeSkeletonNodeAction});
$('zoom-in').onclick=()=>map.zoom(1.25);$('zoom-out').onclick=()=>map.zoom(.8);$('fit').onclick=()=>map.fit();

const requested=entryQuery.get('example'),initPage=entryQuery.get('page');
// Shareable rectangular starting areas use the same editable cells as a brush stroke.
const rectParam=/^([1-9]\d{0,3})x([1-9]\d{0,3})$/.exec(entryQuery.get('area')||'');
[wholeManifest,savedSongs]=await Promise.all([
  fetch(new URL('../scores/whole/manifest.json',import.meta.url)).then(r=>{if(r.ok)return r.json();wholeLibraryNotice='未找到整谱目录，仍可导入本地乐谱。';return {}}).catch(()=>{wholeLibraryNotice='整谱目录未载入。';return {}}),
  readSavedScores().catch(()=>[])
]);
sideDrawers?.refreshExamples();
const initOpts=entryQuery.has('texture')&&Object.hasOwn(TEXTURE_MODES,entryQuery.get('texture'))?{texture:entryQuery.get('texture')}:undefined;
if(isLocalStudio&&entryQuery.has('sheet')){
  $('clip-meta').textContent='正在读取抄谱屋双轨八音谱…';
  try{
    const {file,doc}=await fetchSheet(entryQuery);
    await importWhole(file,doc);
  }catch(err){
    await load(examples[0]);
    modal('抄谱屋导入失败','<p>'+esc(err.message)+'</p><p>也可通过「导入整份乐谱」打开 .tile.json。当前显示的是示例。</p>');
  }
}else if(requested)await choose(requested,entryQuery.get('edition')==='excerpt'?'excerpt':'whole',initOpts);else await load(examples[0],initOpts);
if(rectParam&&!isStudioOriginal()){
  const [w,h]=rectParam.slice(1).map(Number);
  if(w*h<=15625){
    const cells=new Map();for(let y=0;y<h;y++)for(let x=0;x<w;x++)cells.set(cellKey(x,y),{x,y});
    restricted=true;painted=cells;mode='compact';lockedTiles=null;edit=false;rebuild(true);
  }
}
if(pianoDoc&&!isStudioOriginal()&&(entryQuery.has('fit')||entryQuery.has('key'))){
 const value=entryQuery.get('fit'),k=entryQuery.get('key');
 fitMode=['strict','transpose','playable','phrase'].includes(value)?value:'playable';
 if(!isPlayableFit(fitMode)&&ex?.completeFile&&pianoDoc?.notes.length>800&&!restricted)mode='straight';
  manualKey=fitMode!=='phrase'&&k!==null&&/^[+-]?\d+$/.test(k)&&Math.abs(+k)<=12?+k:pianoDoc.format==='star-tile'?0:null;
 applyPianoRange(pianoFrom,pianoTo);const u=new URL(location.href);fitParams(u);historyReplace(u);
}
const initialDuet=entryQuery.get('duet'),initialConversion=entryQuery.get('convert');
const linkBpm=Number(entryQuery.get('bpm')),linkSpeed=Number(entryQuery.get('speed'));
if(!isStudioOriginal()&&!ex?.times&&linkBpm>=20&&linkBpm<=400){
  cfg.bpm=linkBpm;syncCfg();const url=new URL(location.href);url.searchParams.set('bpm',String(linkBpm));historyReplace(url);
}
if(!ex?.times&&linkSpeed>=1&&linkSpeed<=100){
  cfg.speed=linkSpeed;syncCfg();const url=new URL(location.href);url.searchParams.set('speed',String(linkSpeed));historyReplace(url);
}
if(!isStudioOriginal()&&['solo','dual'].includes(initialConversion))conversion=initialConversion;
if(!isStudioOriginal()&&(conversion!=='source'||Object.hasOwn(DUET_MODES,initialDuet)&&initialDuet!=='source')){
  $('duet-mode').value=conversion==='solo'?'source':Object.hasOwn(DUET_MODES,initialDuet)?initialDuet:'arpeggio';
  for(const [id,key] of [['duet-delay','delay'],['duet-step','step']])if(Number.isFinite(beatValue(entryQuery.get(key))))$(id).value=entryQuery.get(key);
  applyDuetChoice(true,true);
}else if(cfg.bpm===linkBpm||cfg.speed===linkSpeed)rebuild(true);
if(isStudioOriginal())goPage(1);
else if(initPage)goPage(Number(initPage));
else if(entryQuery.has('bar'))goPage(3);
else goPage(1);

if(entryQuery.get('library')==='1')sideDrawers?.openExamples();
if(entryQuery.get('projects')==='1')sideDrawers?.openProjects();
if(isLocalStudio&&entryQuery.get('net')==='1')sideDrawers?.openNetSearch();
if(isLocalStudio&&entryQuery.get('net')==='audio')sideDrawers?.openAudio();
