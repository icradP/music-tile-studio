import {timedToken} from './note-duration.js';
// Model units: integer tile origins, continuous grid distance and seconds.
import {TILE_SIZE,BODY_SIZE,BODY_HALF,bodyOnPlate} from './runner.js';
export {BODY_SIZE} from './runner.js';
export const SIZE=TILE_SIZE, TILE_STEP=SIZE/2, RUN_SPEED=19.4, WALK_SPEED=5.72, EPS=1e-7;
// Align the leading edge, not the runner centre, to the half-tile grid.
// A perpendicular centre on a seam remains able to play both sides.
export const START_X=TILE_STEP-BODY_HALF;
export const snapTile=v=>(Math.round(v/TILE_STEP)*TILE_STEP)+0;
export const ceilTile=v=>(Math.ceil((v-EPS)/TILE_STEP)*TILE_STEP)+0;
export const floorTile=v=>(Math.floor((v+EPS)/TILE_STEP)*TILE_STEP)+0;
export const isAlignedTile=t=>Number.isSafeInteger(t?.x)&&Number.isSafeInteger(t?.y)&&t.x%TILE_STEP===0&&t.y%TILE_STEP===0;
export const pitches = [
  ['1','C4','#d48b9f',261.6256],['2','D4','#ae98c9',293.6648],['3','E4','#96bad5',329.6276],
  ['4','F4','#90b883',349.2282],['5','G4','#b6b568',391.9954],['6','A4','#e9ce70',440],
  ['7','B4','#f5b35d',493.8833],["1'",'C5','#ed897d',523.2511]
];
export const tileMidi=Object.freeze([60,62,64,65,67,69,71,72]);
export const defaults={speed:RUN_SPEED,bpm:116.4,width:BODY_SIZE,edge:0,cooldown:0,retrigger:true,voices:0};
export function parseScore(text) {
  let beat=0,last=null;
  const notes=[], errors=[],cuts=[0];
  const tokens=[...text.matchAll(/[^\s|｜]+|[|｜]/gu)];
  if(tokens.length>512) return {notes:[],beats:0,errors:['简谱超过 512 个记号，请分段编排。']};
  for(const [i,m] of tokens.entries()){
    const t=m[0].normalize('NFKC').replace(/[′’]/g,"'");
    const error=msg=>errors.push('第 '+(i+1)+' 个记号「'+m[0]+'」'+msg);
    if(t==='|'){if(beat>cuts.at(-1))cuts.push(beat);continue}
    const spec=timedToken(t);
   if(!spec||!/^(-|[0-9][',]*(?:\+[0-9][',]*)*)$/.test(spec.symbol)){error('格式不支持，可用 1/8、3*5/12、0/3 或 1+3 表示时值与和音');continue}
   const {symbol,length}=spec;
   if(symbol==='-'){if(!last){error('前面需要有可延长的音符');continue}last.forEach(n=>n.length+=length);beat+=length;continue}
   if(symbol==='0'){last=null;beat+=length;continue}
   const tones=symbol.split('+');
   if(tones.includes('0')){error('和音中不能包含休止');continue}
    const chord=tones.map(k=>pitches.findIndex(p=>p[0]===k));
    if(chord.some(p=>p<0)){error('超出音域（1 至高音 1）');continue}
    if(new Set(chord).size!==chord.length){error('和音内有重复音');continue}
    last=chord.map((pitch,j)=>({id:notes.length+j+1,pitch,beat,length}));notes.push(...last);beat+=length;
  }
  if(!tokens.length || (!beat && !errors.length)) errors.push('请输入简谱。');
  const starts=tokens.some(m=>m[0]==='|'||m[0]==='｜')?cuts.filter(at=>at<beat):[];
  const measures=starts.map((at,i)=>({bar:i+1,beat:at,end:starts[i+1]??beat}));
  return {notes,beats:beat,errors,measures};
}
export function groupOnsets(notes){
 const groups=[];
 for(const n of notes){
   let g=groups.at(-1);
   if(!g||Math.abs((g[0].beat??g[0].d)-(n.beat??n.d))>EPS){g=[];groups.push(g)}
   g.push(n);
 }
 return groups;
}
// One physical strike covers unison parts starting together. Both part names survive.
export function withAccompaniment(base,text='',thirds=false){
 const track=text.trim()?parseScore(text):{notes:[],beats:0,errors:[]};
 const all=[...base.notes.map(n=>({...n,part:'主旋律'})),...track.notes.map(n=>({...n,part:'伴奏'}))];
 if(thirds){
   const seen=new Set();
   for(const n of base.notes){
     const bar=n.bar??Math.floor(n.beat/4)+1;if(seen.has(bar))continue;seen.add(bar);
     all.push({...n,pitch:n.pitch>=2?n.pitch-2:n.pitch+2,part:'试配'});
   }
 }
 all.sort((a,b)=>a.beat-b.beat);
 const notes=[];
 for(const g of groupOnsets(all)){
   const unique=new Map();
   for(const n of g){const old=unique.get(n.pitch);
     if(old){old.part+='＋'+n.part;old.length=Math.max(old.length,n.length)}
     else {const v={...n,id:notes.length+1};notes.push(v);unique.set(n.pitch,v)}
   }
 }
 return {...base,notes,beats:Math.max(base.beats,track.beats),errors:[...base.errors,...track.errors.map(e=>'伴奏　'+e)]};
}
export const P=(x,y)=>({x,y});
// Move only the endpoints of an automatic route. With even turning points
// the body now enters aligned plates one cell later on every leg. Shorten
// the approach and add the same distance on exit. Keep the original as a
// separate candidate for off-grid rhythms and for blocked approaches.
export function* entryVariants(path){
  if(!path?.length)return;
  const a=path[0],b=path[1],y=path.at(-2),z=path.at(-1);
  if(START_X>0&&path.length>2&&Math.abs(b.x-a.x)+Math.abs(b.y-a.y)>START_X){
    const advance=(p,q,r)=>P(p.x+Math.sign(r.x-q.x)*START_X,p.y+Math.sign(r.y-q.y)*START_X);
    yield [advance(a,a,b),...path.slice(1,-1),advance(z,y,z)];
  }
  yield path;
}
export function segments(path){
  let at=0;const out=[];
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],vx=b.x-a.x,vy=b.y-a.y;
    if(vx&&vy)throw Error('仅支持直角路线');
    const len=Math.abs(vx)+Math.abs(vy);if(!len)continue;
    const dx=Math.sign(vx),dy=Math.sign(vy),prev=out.at(-1);
    if(prev&&prev.dx===dx&&prev.dy===dy){prev.b=b;prev.len+=len}
    else out.push({a,b,at,len,dx,dy,dir:dx>0?'向右 D':dx<0?'向左 A':dy>0?'向下 S':'向上 W'});
    at+=len;
  }
  return out;
}
export function routeLength(segs){return segs.length?segs.at(-1).at+segs.at(-1).len:0}
export function locate(segs,d) {
  if(!segs.length)return null;
  const s=segs.find(s=>d<s.at+s.len-EPS)||segs.at(-1);
  const t=Math.min(s.len,Math.max(0,d-s.at));
  return {x:s.a.x+t*s.dx,y:s.a.y+t*s.dy,s};
}
export function targets(score,cfg){
  return score.notes.map(n=>({...n,time:n.beat*60/cfg.bpm,d:n.beat*60*cfg.speed/cfg.bpm,
    duration:n.length*60/cfg.bpm}));
}
export const straightLength=(score,cfg)=>Math.max(5,Math.ceil(score.beats*60*cfg.speed/cfg.bpm));
export function straightPath(score,cfg){
  return [P(START_X,SIZE/2),P(START_X+straightLength(score,cfg),SIZE/2)];
}
export function overlaps(a,b){return a.x<b.x+SIZE && b.x<a.x+SIZE && a.y<b.y+SIZE && b.y<a.y+SIZE}
// Solve the open rectangle along a continuous cardinal segment. An onset is
// the infimum of a positive interval. A terminal or lateral graze has none.
export function contacts(tile,segs,cfg){
  const spans=[];
  for(const s of segs){
    const along=s.dx?'x':'y',cross=s.dx?'y':'x',v=s.dx||s.dy;
    if(s.a[cross]<=tile[cross]-BODY_HALF||s.a[cross]>=tile[cross]+SIZE+BODY_HALF)continue;
    const l=(tile[along]-BODY_HALF-s.a[along])*v,h=(tile[along]+SIZE+BODY_HALF-s.a[along])*v;
    const lo=Math.max(0,Math.min(l,h)),hi=Math.min(s.len,Math.max(l,h));
    if(hi<=lo)continue;
    const begin=s.at+lo,end=s.at+hi,prev=spans.at(-1);
    const startInside=lo===0&&bodyOnPlate(s.a.x,s.a.y,tile);
    const endInside=hi===s.len&&bodyOnPlate(s.b.x,s.b.y,tile);
    if(prev&&prev.exit===begin){
      if(!startInside)(prev.touches??=[]).push(begin);
      prev.exit=end;prev.endInside=endInside;continue;
    }
    spans.push({d:begin,exit:end,dir:s.dir,startInside,endInside});
  }
  return spans;
}
export function pressureSpans(tiles,segs,cfg){
  const entries=[];
  for(const tile of tiles)for(const span of contacts(tile,segs,cfg))
    entries.push({...span,time:span.d/cfg.speed,duration:(span.exit-span.d)/cfg.speed,tile:tile.id,pitch:tile.pitch});
  entries.sort((a,b)=>a.d-b.d || a.tile-b.tile);
  return entries;
}
// Entry timestamps are crossing times. The exact boundary has zero overlap.
export function pressedAt(spans,d){
  return spans.filter(e=>(d>e.d||d===e.d&&e.startInside)&&(d<e.exit||d===e.exit&&e.endInside)&&!e.touches?.includes(d)).map(e=>e.tile);
}
export function simulate(tiles,segs,cfg){
  const entries=pressureSpans(tiles,segs,cfg);
  if(cfg.retrigger!==false&&!cfg.cooldown&&!cfg.voices)return entries;
  // Legacy offline calibration comparisons. The player uses independent plates.
  let start=-Infinity,count=0;
  const lastSound=new Map();
  return entries.filter(e=>{
    if(e.d-start>EPS){count=0;start=e.d}
    const last=lastSound.get(e.tile);
    if(last!==undefined && (cfg.retrigger===false || (e.time-last)*1000+EPS<cfg.cooldown))return false;
    if(cfg.voices && count>=cfg.voices)return false;
    lastSound.set(e.tile,e.time);count++;return true;
  });
}
// Ordered, one-to-one matching for every pitch. Maximize covered notes first,
// then minimize absolute timing error. A prefix maximum over event indices
// avoids trying every target/event combination outside the distance window.
export const WINDOW=2;
export function compare(goal,events,maxDistance=Infinity){
  const matched=new Map(),used=new Set(),index=new Map();
  const better=(a,b)=>!!a&&(!b||a.count>b.count||a.count===b.count&&a.cost<b.cost);
  for(let j=0;j<events.length;j++){
    const e=events[j];
    if(!index.has(e.pitch))index.set(e.pitch,{items:[],tree:[],from:0});
    index.get(e.pitch).items.push({e,j});
  }
  for(const t of goal){
    const g=index.get(t.pitch);
    if(!g || t.d>maxDistance+EPS)continue;
    const {items,tree}=g,n=items.length,updates=[];
    while(g.from<n && items[g.from].e.d<t.d-WINDOW-EPS)g.from++;
    for(let k=g.from;k<n && items[k].e.d<=t.d+WINDOW+EPS;k++){
      let prev=null;
      for(let q=k;q>0;q-=q&-q)if(better(tree[q],prev))prev=tree[q];
      const {e,j}=items[k];
      updates.push([k+1,{prev,t,e,j,count:(prev?.count||0)+1,cost:(prev?.cost||0)+Math.abs(t.d-e.d)}]);
    }
    // Publish together so a single target cannot match two events.
    for(const [k,v] of updates){
      for(let q=k;q<=n;q+=q&-q)if(better(v,tree[q]))tree[q]=v;
      if(better(v,g.best))g.best=v;
    }
  }
  for(const g of index.values())for(let v=g.best;v;v=v.prev){matched.set(v.t.id,v.e);used.add(v.j)}
  const split=[];
  for(const g of groupOnsets(goal)){
    if(g.length<2)continue;
    const hits=g.map(t=>matched.get(t.id)).filter(Boolean);
    if(hits.length>1&&Math.max(...hits.map(e=>e.d))-Math.min(...hits.map(e=>e.d))>EPS)split.push(g);
  }
  return {matched,split,missing:goal.filter(t=>!matched.has(t.id)),extra:events.filter((_,j)=>!used.has(j))};
}
// Top-left corners of every half-brick-aligned (TILE_STEP=2) 4×4 tile the swept contact area can touch.
// Bricks can stagger by half a brick (2 sub-cells), never by 1/4 brick (1 sub-cell).
export function* contactOrigins(segs,cfg,allow=()=>true){
  const pad=BODY_HALF,seen=new Set();
  for(const s of segs){
    const x0=ceilTile(Math.min(s.a.x,s.b.x)-pad-SIZE+2*EPS),x1=Math.max(s.a.x,s.b.x)+pad-2*EPS;
    const y0=ceilTile(Math.min(s.a.y,s.b.y)-pad-SIZE+2*EPS),y1=Math.max(s.a.y,s.b.y)+pad-2*EPS;
    for(let x=x0;x<=x1;x+=TILE_STEP)
    for(let y=y0;y<=y1;y+=TILE_STEP){
      const key=x+','+y;if(seen.has(key))continue;seen.add(key);
      const p={x,y};if(allow(p))yield p;
    }
  }
}
// An entry after the start of a continuous walk must hit the near face of an
// expanded tile rectangle. Intersect that face with the target distance window;
// both coordinates are snapped to the half-brick lattice (TILE_STEP = 2).
export function candidates(t,segs,cfg,side=0,tolerance=WINDOW){
  const pad=BODY_HALF,found=new Map();
  for(const s of segs){
    const lo=Math.max(0,t.d-tolerance-s.at),hi=Math.min(s.len,t.d+tolerance-s.at);
    if(lo>hi+EPS)continue;
    const horiz=!!s.dx,dir=s.dx||s.dy,along=horiz?s.a.x:s.a.y,cross=horiz?s.a.y:s.a.x;
    const face=dir>0?pad:-SIZE-pad;
    let a=Math.min(along+dir*lo+face,along+dir*hi+face),b=Math.max(along+dir*lo+face,along+dir*hi+face);
    if(s.at===0&&lo<=EPS){a=Math.min(a,along-pad-SIZE);b=Math.max(b,along+pad)}
    const i0=ceilTile(a),j0=ceilTile(cross-pad-SIZE+2*EPS),j1=cross+pad-2*EPS;
    for(let i=i0;i<=b+EPS;i+=TILE_STEP)for(let j=j0;j<=j1;j+=TILE_STEP){
      const x=horiz?i:j,y=horiz?j:i,key=x+','+y;
      const intersection=(i-along-face)*dir,lat=j+SIZE/2-cross;
      if(intersection>=s.len||intersection+SIZE+2*pad<=0)continue;
      const hitPos=Math.max(0,intersection);
      const err=Math.abs(s.at+hitPos-t.d);
      const turnClear=(cfg?.speed>8.5&&segs.length>1)
        ?Math.min(s.at>0?hitPos:99,s!==segs.at(-1)?s.len-hitPos:99)
        :99;
      const cost=Math.abs(lat-side)*.22+err*.02+Math.max(0,-intersection)*.08+(turnClear<6?(6-turnClear)*.001:0);
      if(!found.has(key)||cost<found.get(key).cost)found.set(key,{x,y,cost});
    }
  }
  return [...found.values()].sort((a,b)=>a.cost-b.cost||a.x-b.x||a.y-b.y);
}
export function metrics(plan,cfg){
  const {tiles,goal,segs,report}=plan;
  const errors=goal.filter(t=>report.matched.has(t.id)).map(t=>Math.abs(report.matched.get(t.id).d-t.d)/cfg.speed*1000);
  const mean=errors.reduce((a,b)=>a+b,0)/(errors.length||1);
  const area=tiles.length?(Math.max(...tiles.map(t=>t.x))+4-Math.min(...tiles.map(t=>t.x)))*
    (Math.max(...tiles.map(t=>t.y))+4-Math.min(...tiles.map(t=>t.y))):0;
  const contactPad=BODY_HALF;
  const tight=segs.slice(1).filter(s=>goal.some(t=>Math.abs(t.d-s.at)<2+contactPad)).length;
  const edgeHits=plan.events.filter(e=>{
    const pos=locate(segs,e.d),tile=tiles.find(t=>t.id===e.tile);
    const cross=pos.s.dx?'y':'x',v=pos[cross]-tile[cross];
    return v<0.5 || v>3.5;
  }).length;
  const difficulty=Math.max(0,segs.length-1)+tight*2+edgeHits;
  return {mean,area,difficulty,rank:(report.missing.length+report.extra.length+report.split.length)*1e6+mean+difficulty*3+tiles.length*0.3+area*0.006};
}
