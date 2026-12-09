import {icon} from './icons.js';

const valDesc=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value');
const idxDesc=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'selectedIndex');

let active=null;

function closeActive(restoreFocus=false){
  if(!active)return;
  const {menu,trigger,pill,cleanup}=active;
  active=null;
  cleanup();
  trigger.setAttribute('aria-expanded','false');
  trigger.classList.remove('is-open');
  pill?.classList.remove('is-open');
  menu.remove();
  if(restoreFocus)trigger.focus({preventScroll:true});
}

function openPopover({trigger,pill,items,onPick}){
  if(active&&active.trigger===trigger){closeActive(true);return}
  closeActive(false);
  if(!items.length)return;

  const host=trigger.closest('dialog[open]')||document.body;
  const menu=document.createElement('div');
  menu.className='cmenu-pop';
  menu.setAttribute('role','listbox');
  menu.tabIndex=-1;

  let focusIdx=Math.max(0,items.findIndex(it=>it.selected&&!it.disabled));
  const buttons=items.map((it,idx)=>{
    const b=document.createElement('button');
    b.type='button';
    b.className='cmenu-opt'+(it.selected?' is-selected':'');
    b.setAttribute('role','option');
    b.setAttribute('aria-selected',String(!!it.selected));
    b.disabled=!!it.disabled;
    const text=document.createElement('span');
    text.className='cmenu-opt-text';
    text.textContent=it.label;
    const mark=document.createElement('i');
    mark.className='cmenu-check';
    mark.innerHTML=icon('check',13);
    b.append(text,mark);
    b.onmouseenter=()=>{setHighlight(idx,false)};
    b.onclick=e=>{
      e.preventDefault();
      e.stopPropagation();
      if(it.disabled)return;
      onPick(it.value);
    };
    menu.append(b);
    return b;
  });

  function setHighlight(idx,scroll=true){
    if(idx<0||idx>=buttons.length||buttons[idx].disabled)return;
    buttons[focusIdx]?.classList.remove('is-focused');
    focusIdx=idx;
    const target=buttons[focusIdx];
    target.classList.add('is-focused');
    if(scroll)target.scrollIntoView({block:'nearest'});
  }

  host.append(menu);
  trigger.setAttribute('aria-expanded','true');
  trigger.classList.add('is-open');
  pill?.classList.add('is-open');

  const anchor=pill||trigger;
  const r=anchor.getBoundingClientRect();
  const gap=6,pad=10;
  const minW=Math.max(Math.round(r.width),144);
  const maxW=Math.max(160,Math.min(340,window.innerWidth-16));
  menu.style.minWidth=Math.min(minW,maxW)+'px';
  menu.style.maxWidth=maxW+'px';

  const below=window.innerHeight-r.bottom-gap-pad;
  const above=r.top-gap-pad;
  const placeTop=below<180&&above>below;
  const maxH=Math.max(112,Math.min(280,placeTop?above:below));
  menu.style.maxHeight=Math.round(maxH)+'px';
  menu.dataset.side=placeTop?'top':'bottom';

  const mr=menu.getBoundingClientRect();
  let left=r.left;
  if(left+mr.width>window.innerWidth-8)left=window.innerWidth-mr.width-8;
  if(left<8)left=8;
  const top=placeTop
    ?Math.max(8,r.top-gap-mr.height)
    :Math.min(Math.max(8,window.innerHeight-mr.height-8),r.bottom+gap);
  menu.style.left=Math.round(left)+'px';
  menu.style.top=Math.round(top)+'px';

  setHighlight(focusIdx,true);

  const onPointerDown=e=>{
    if(menu.contains(e.target)||anchor.contains(e.target))return;
    closeActive(false);
  };
  const stepHighlight=dir=>{
    let idx=focusIdx;
    for(let n=0;n<buttons.length;n++){
      idx=(idx+dir+buttons.length)%buttons.length;
      if(!buttons[idx].disabled){setHighlight(idx,true);break}
    }
  };
  const onKeyDown=e=>{
    if(e.key==='Escape'){
      e.preventDefault();
      e.stopPropagation();
      closeActive(true);
    }else if(e.key==='ArrowDown'){
      e.preventDefault();
      stepHighlight(1);
    }else if(e.key==='ArrowUp'){
      e.preventDefault();
      stepHighlight(-1);
    }else if(e.key==='Home'){
      e.preventDefault();
      const first=buttons.findIndex(b=>!b.disabled);
      if(first>=0)setHighlight(first,true);
    }else if(e.key==='End'){
      e.preventDefault();
      for(let i=buttons.length-1;i>=0;i--)if(!buttons[i].disabled){setHighlight(i,true);break}
    }else if(e.key==='Enter'||e.key===' '){
      e.preventDefault();
      const it=items[focusIdx];
      if(it&&!it.disabled)onPick(it.value);
    }else if(e.key==='Tab'){
      closeActive(false);
    }
  };
  const onScroll=e=>{
    if(menu.contains(e.target))return;
    closeActive(false);
  };
  const onResize=()=>closeActive(false);

  document.addEventListener('pointerdown',onPointerDown,true);
  document.addEventListener('keydown',onKeyDown,true);
  window.addEventListener('scroll',onScroll,true);
  window.addEventListener('resize',onResize);

  active={
    menu,
    trigger,
    pill,
    cleanup(){
      document.removeEventListener('pointerdown',onPointerDown,true);
      document.removeEventListener('keydown',onKeyDown,true);
      window.removeEventListener('scroll',onScroll,true);
      window.removeEventListener('resize',onResize);
    }
  };
}

export function enhanceSelect(select){
  if(!select||select.dataset.cselect||select.classList.contains('sr-select'))return;
  select.dataset.cselect='1';

  const pill=select.closest('.select-pill');
  const wrap=document.createElement('span');
  wrap.className='cselect';

  const btn=document.createElement('button');
  btn.type='button';
  btn.className='cselect-btn';
  btn.setAttribute('aria-haspopup','listbox');
  btn.setAttribute('aria-expanded','false');

  const prefixText=pill?.querySelector('.pill-prefix')?.textContent?.trim();
  const explicitAria=select.getAttribute('aria-label');
  if(explicitAria)btn.setAttribute('aria-label',explicitAria);
  else if(prefixText)btn.setAttribute('aria-label',prefixText);

  const labelEl=document.createElement('span');
  labelEl.className='cselect-label';
  const caret=document.createElement('i');
  caret.className='cselect-caret';
  caret.innerHTML=icon('down',13);
  btn.append(labelEl,caret);

  select.parentNode.insertBefore(wrap,select);
  select.classList.add('cselect-native');
  select.tabIndex=-1;
  wrap.append(btn,select);

  function sync(){
    const opt=select.selectedOptions?.[0]||select.options?.[select.selectedIndex]||select.options?.[0];
    labelEl.textContent=opt?opt.textContent:'—';
    btn.disabled=select.disabled||!select.options.length;
    pill?.classList.toggle('is-disabled',btn.disabled);
  }

  if(valDesc?.get&&valDesc?.set){
    Object.defineProperty(select,'value',{
      configurable:true,
      enumerable:true,
      get(){return valDesc.get.call(this)},
      set(v){valDesc.set.call(this,v);sync()}
    });
  }
  if(idxDesc?.get&&idxDesc?.set){
    Object.defineProperty(select,'selectedIndex',{
      configurable:true,
      enumerable:true,
      get(){return idxDesc.get.call(this)},
      set(v){idxDesc.set.call(this,v);sync()}
    });
  }

  select.addEventListener('change',sync);
  select.addEventListener('input',sync);
  select.addEventListener('focus',()=>{if(!btn.disabled)btn.focus()});

  const obs=new MutationObserver(()=>{
    if(active?.trigger===btn)closeActive(false);
    sync();
  });
  obs.observe(select,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled']});

  const openFromBtn=()=>{
    if(btn.disabled)return;
    const curVal=select.value;
    const items=[...select.options].map(o=>({
      value:o.value,
      label:o.textContent,
      selected:o.value===curVal,
      disabled:o.disabled
    }));
    openPopover({
      trigger:btn,
      pill:pill||wrap,
      items,
      onPick(nextVal){
        const changed=select.value!==nextVal;
        select.value=nextVal;
        closeActive(true);
        if(changed){
          select.dispatchEvent(new Event('input',{bubbles:true}));
          select.dispatchEvent(new Event('change',{bubbles:true}));
        }
      }
    });
  };

  btn.onclick=e=>{
    e.preventDefault();
    openFromBtn();
  };
  btn.onkeydown=e=>{
    if((e.key==='ArrowDown'||e.key==='ArrowUp')&&active?.trigger!==btn){
      e.preventDefault();
      openFromBtn();
    }
  };

  sync();
}

export function enhanceBeatCombos(root=document){
  const presets=[
    ['1/8','1/8 拍'],
    ['1/4','1/4 拍'],
    ['1/3','1/3 拍（三连音）'],
    ['0.5','0.5 拍（半拍）'],
    ['1','1 拍（整拍）'],
    ['2','2 拍（两拍）']
  ];
  root.querySelectorAll('[data-combo-for]').forEach(btn=>{
    if(btn.dataset.ccombo)return;
    btn.dataset.ccombo='1';
    btn.innerHTML=icon('down',13);
    btn.setAttribute('aria-haspopup','listbox');
    btn.setAttribute('aria-expanded','false');
    const input=document.getElementById(btn.dataset.comboFor);
    if(!input)return;
    const pill=btn.closest('.combo-pill');
    btn.onclick=e=>{
      e.preventDefault();
      e.stopPropagation();
      const cur=input.value.trim();
      openPopover({
        trigger:btn,
        pill:pill||btn,
        items:presets.map(([value,label])=>({value,label,selected:cur===value})),
        onPick(val){
          const changed=input.value!==val;
          input.value=val;
          closeActive(false);
          input.focus({preventScroll:true});
          if(changed){
            input.dispatchEvent(new Event('input',{bubbles:true}));
            input.dispatchEvent(new Event('change',{bubbles:true}));
          }
        }
      });
    };
  });
}

export function enhanceAllMenus(root=document){
  root.querySelectorAll('select:not(.sr-select)').forEach(enhanceSelect);
  enhanceBeatCombos(root);
  document.querySelectorAll('dialog').forEach(dlg=>{
    if(dlg.dataset.cmenuWatch)return;
    dlg.dataset.cmenuWatch='1';
    dlg.addEventListener('close',()=>closeActive(false));
  });
}
export {closeActive as closeMenus};
