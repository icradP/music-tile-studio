const $=id=>document.getElementById(id);
const dialog=$('model-manager'),apply=$('models-apply'),log=$('models-log');
const bridge=window.chrome?.webview;
const labels={core:'基础服务',media:'原曲搜索与歌词',sheet:'SheetSage2 扒谱',yue:'YuE2 器乐编配'};
let state,plan,pending=false,poll,refreshing=false;
const size=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':Math.ceil(n/1e6)+' MB';
const fail=msg=>{$('models-error').textContent=msg};
function update(){
  const managed=plan.mode==='managed';
  $('managed-setup').hidden=!managed;
  $('external-setup').hidden=managed;
  for(const button of dialog.querySelectorAll('[data-engine]'))button.setAttribute('aria-pressed',String(button.dataset.engine===plan.mode));
  const downloads=state.weights.filter(w=>plan.downloads.has(w.id));
  const available=id=>plan.downloads.has(id)||!!plan.paths[id]||state.weights.some(w=>w.id===id&&!w.custom&&w.available&&state.workspace===plan.workspace);
  const alerts=[];
  for(const [name,a,b] of [['扒谱','sheet','mert'],['器乐编曲','mot','vae']]){
    const missing=state.weights.filter(w=>[a,b].includes(w.id)&&!available(w.id));
    if(missing.length)alerts.push(name+'还需 '+missing.map(w=>w.repo.split('/')[1]).join(' 和 '));
  }
  $('model-gaps').textContent=alerts.join('。')||'两组配套权重已选齐，需同时具备对应运行环境。';
  $('models-total').textContent=!managed?'使用现有服务':downloads.length?
    '将下载 '+downloads.length+' 份权重，约 '+size(downloads.reduce((n,w)=>n+w.bytes,0))+'，另计环境依赖':
    plan.components.size?'仅安装环境，不下载权重':'不下载权重';
  $('models-config').disabled=state.active||pending;
  apply.disabled=pending||state.active;
  apply.textContent=state.active?'正在处理…':managed?'应用选择':'连接服务';
  $('models-refresh').disabled=pending||state.active;
}
function option(text,value,onchange){
  const label=document.createElement('label'),box=document.createElement('input');
  box.type='checkbox';
  box.checked=value;
  box.onchange=()=>{onchange(box.checked);update()};
  label.append(box,document.createTextNode(text));
  return label;
}
function render(){
  const changed=state.workspace!==plan.workspace;
  $('models-target').textContent=plan.workspace?plan.workspace+'\\MusicTileStudio-runtime':state.root;
  $('models-engines').replaceChildren(...Object.entries(labels).map(([id,text])=>{
    const installed=state.installed[id]&&!changed;
    const el=option(text+(installed?' · 已安装':''),plan.components.has(id),on=>{
      if(on)plan.components.add(id);else plan.components.delete(id);
      render();
    });
    if(id==='core'&&(plan.components.size||plan.downloads.size)&&!installed){
      const box=el.querySelector('input');
      box.checked=true;
      box.disabled=plan.downloads.size>0||[...plan.components].some(k=>k!=='core');
    }
    return el;
  }));
  $('model-list').replaceChildren(...state.weights.map(w=>{
    const row=document.createElement('div'),details=document.createElement('div');
    const custom=plan.paths[w.id];
    const installed=!changed&&!w.custom&&w.available&&!custom;
    const check=option(w.repo.split('/')[1],plan.downloads.has(w.id),on=>{
      if(on){delete plan.paths[w.id];plan.downloads.add(w.id)}
      else plan.downloads.delete(w.id);
      render();
    });
    const caption=document.createElement('small');
    caption.textContent=custom||[size(w.bytes),installed?'已在安装目录':w.id==='sheet'||w.id==='mert'?'原曲与器乐回扒':'器乐编曲'].join(' · ');
    caption.title=caption.textContent;
    check.querySelector('input').disabled=installed;
    const select=document.createElement('button');
    select.type='button';select.className='chip-action';
    select.textContent=custom?'取消目录':'选择目录';
    select.setAttribute('aria-label',select.textContent+' · '+w.repo);
    select.onclick=()=>{
      if(custom){delete plan.paths[w.id];render()}else choose(w.id);
    };
    details.append(check,caption);row.append(details,select);
    return row;
  }));
  update();
}
function pick(id,value){
  if(!value||!plan||pending||state.active)return;
  if(id==='workspace'){plan.workspace=value;plan.downloads.clear();plan.components.clear()}
  else if(state.weights.some(w=>w.id===id)){plan.paths[id]=value;plan.downloads.delete(id)}
  render();
}
function choose(id){
  if(bridge)bridge.postMessage('pick:'+id);
  else pick(id,window.prompt('输入已有目录的完整路径'));
}
bridge?.addEventListener('message',e=>{
  const match=/^picked:(mert|mot|sheet|vae|workspace):(.*)$/.exec(e.data);
  if(match)pick(match[1],match[2]);
});
async function api(path,body){
  const res=await fetch(new URL('../api/desktop/'+path,import.meta.url),body?
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  const data=await res.json();
  if(!res.ok)throw Error(data.detail||'无法获取本机服务状态。');
  return data;
}
async function refresh(reset=false){
  if(refreshing)return;
  refreshing=true;
  clearTimeout(poll);
  try{
    const previous=state;
    state=await api('state');
    const connected=!!state.port;
    const link=$('studio-link');
    link.hidden=!connected;
    if(connected)link.href='http://127.0.0.1:'+state.port+'/';
    const text=state.active?'正在准备环境，关闭此面板后仍会继续':state.caps?.ready?'SheetSage2 和 YuE2 已连接':
      state.caps?.sheetsage_ready?'SheetSage2 已连接':connected?'本地服务已启动':'本地编辑可用，尚未启用模型';
    $('models-health').textContent=text;
    log.textContent=state.lines.join('\n');
    log.hidden=!state.lines.length;
    log.scrollTop=log.scrollHeight;
    if(!plan||reset||previous?.active&&!state.active&&state.phase==='done'){
      plan={mode:state.mode,workspace:state.workspace,paths:Object.fromEntries(state.weights.filter(w=>w.custom).map(w=>[w.id,w.custom])),
        components:new Set(),downloads:new Set()};
    }
    render();
    if(state.active)poll=setTimeout(()=>refresh(),1100);
    else if(previous?.active||reset)document.dispatchEvent(new Event('studio-ready'));
  }catch(err){fail(err.message)}
  finally{refreshing=false}
}
for(const btn of document.querySelectorAll('[data-models]'))btn.onclick=()=>{
  fail('');dialog.showModal();refresh(true);
};
for(const btn of dialog.querySelectorAll('[data-engine]'))btn.onclick=()=>{if(plan){plan.mode=btn.dataset.engine;update()}};
$('models-refresh').onclick=()=>refresh(true);
$('models-close').onclick=()=>dialog.close();
$('path-root').onclick=()=>choose('workspace');
dialog.addEventListener('keydown',e=>e.stopPropagation());
apply.onclick=async()=>{
  if(pending||!plan)return;
  pending=true;update();fail('');
  try{
    await api('apply',{...plan,components:[...plan.components],downloads:[...plan.downloads]});
    state.active=true;
    await refresh();
    if(state.active)log.scrollIntoView({block:'nearest'});
  }catch(err){fail(err.message)}
  finally{pending=false;update()}
};
refresh();
