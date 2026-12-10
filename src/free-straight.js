import {BODY_HALF} from './runner.js';
// Joint forward search for a monotone straight walk. Note tracks are never
// consulted when choosing a location. A single pass cannot re-enter a tile.
import {EPS,SIZE,TILE_STEP,WINDOW,snapTile,ceilTile,isAlignedTile,candidates,groupOnsets,overlaps,simulate,compare,routeLength} from './model-core.js';
const compareState=(a,b)=>a.peak-b.peak||a.error-b.error||a.depth-b.depth||a.cross-b.cross;
export function freeStraight(goal,segs,cfg,{allowTile=null,tolerance=WINDOW,beam=128}={}){
 if(segs.length!==1||!goal.length)return null;
 const s=segs[0],pad=BODY_HALF,h=!!s.dx,sign=s.dx||s.dy,along=h?s.a.x:s.a.y,axis=h?s.a.y:s.a.x;
 const groups=groupOnsets(goal),legal=t=>isAlignedTile(t)&&(!allowTile||allowTile(t));
 if(groups.some(g=>g.length>2&&g[0].d>tolerance+EPS))return null;
 const make=(u,side)=>{const i=along+(sign>0?u:-u-SIZE),j=snapTile(axis+side-SIZE/2);return h?{x:i,y:j}:{x:j,y:i}};
 const laneWidth=SIZE+2*pad;
 const tile=(n,c)=>({id:n.id,pitch:n.pitch,x:c.x,y:c.y});
 function checked(tiles){
   const events=simulate(tiles,segs,cfg),report=compare(goal,events,routeLength(segs));
   if(report.extra.length||report.missing.length||report.split.length)return null;
   let prev=-Infinity;for(const g of groups){const d=report.matched.get(g[0].id).d;if(d<=prev+EPS)return null;prev=d}
   return {goal,segs,tiles,events,report,reasons:new Map()};
 }
 // Lower bound: closest possible integer entrance and the least squared lateral
 // distance for each chord. When these independent minima already coexist, no
 // rearrangement could improve the score. Otherwise search the integer grid.
 if(Number.isInteger(along)&&Number.isInteger(axis)){
   const placed=[];let active=[],prev=-Infinity,ok=true;
   for(const g of groups){
     const target=g[0].d,rawU=target<EPS?Math.floor(pad):target+pad;
     const iSnap=snapTile(along+(sign>0?rawU:-rawU-SIZE));
     const u=sign>0?iSnap-along:along-iSnap-SIZE,d=Math.max(0,u-pad);
     if(g.length>1+Math.floor(laneWidth/SIZE+EPS)||d<=prev+EPS||Math.abs(d-target)>tolerance+EPS||d>=s.len||cfg.voices&&g.length>cfg.voices){ok=false;break}
     active=active.filter(t=>t.u+SIZE>u);
     for(let j=0;j<g.length;j++){
       const offset=SIZE*(j-(g.length-1)/2),pos=make(u,offset);
       if(Math.abs(offset)>=laneWidth/2||!legal(pos)||active.some(t=>overlaps(t,pos))){ok=false;break}
       const t=tile(g[j],pos);placed.push(t);active.push({...t,u});
     }
     if(!ok)break;prev=d;
   }
   if(ok){const p=checked(placed);if(p)return p}
 }
 // Plates already under the starting body may extend behind the start.
 // Try their true half-brick positions before accepting a less accurate schedule.
 if(groups[0][0].d<=tolerance&&tolerance>1&&groups.length<120){
   const exact=freeStraight(goal,segs,cfg,{allowTile,tolerance:1,beam});if(exact)return exact;
 }
 // When a straight has no land restrictions, any three entrances less
 // than four cells apart would need three disjoint transverse intervals at
 // the same cross section. Only two can overlap a four-cell-wide runner.
 // Solve for the half-brick entrance times first; color overlapping longitudinal
 // intervals afterwards. Isolated plates can still sit on the centerline.
 if(!allowTile&&Number.isInteger(axis)&&Number.isInteger(along)&&along%TILE_STEP===0&&axis%TILE_STEP===0&&groups.every(g=>g.length<=2&&(!cfg.voices||g.length<=cfg.voices))){
   let states=[{last:-Infinity,older:-Infinity,cost:0}];
   for(const g of groups){
     const next=new Map(),target=g[0].d;
     for(const st of states){
       const first=Math.max(0,ceilTile(target-tolerance),st.last>=0?st.last+TILE_STEP:0,(g.length===2?st.last:st.older)+SIZE);
       for(let d=first;d<s.len&&d<=target+tolerance+EPS;d+=TILE_STEP){
         const older=g.length===2?d:st.last,key=older+','+d;
         const cost=st.cost+g.length*(d-target)**2;
         if(!next.has(key)||cost<next.get(key).cost)next.set(key,{older,last:d,cost,prev:st,g});
       }
     }
     states=[...next.values()];if(!states.length)break;
   }
   const best=states.sort((a,b)=>a.cost-b.cost)[0];
   if(best){
     const seq=[];for(let st=best;st.g;st=st.prev)for(let j=st.g.length-1;j>=0;j--)seq.push({n:st.g[j],d:st.last});
     seq.reverse();let side=0;
     const placed=seq.map(({n,d},i)=>{
       const prev=i>0&&d-seq[i-1].d<SIZE,following=i+1<seq.length&&seq[i+1].d-d<SIZE;
       side=prev?-side:following?-SIZE/2:0;
       return tile(n,make(d+pad,side));
     });
     const p=checked(placed);if(p)return p;
   }
 }
 // Active rectangles are the only ones that can obstruct future placements;
 // keep their actual integer (x,y), not a binary left/right assignment.
 let states=[{active:[],d:-Infinity,peak:0,error:0,depth:0,cross:0}];
 for(const g of groups){
   if(cfg.voices&&g.length>cfg.voices)return null;
   const target=g[0].d,opts=[];
   for(const c of candidates(g[0],segs,cfg,0,tolerance)){
     if(!legal(c))continue;
     const i=h?c.x:c.y,u=sign>0?i-along:along-i-SIZE,v=(h?c.y:c.x)+SIZE/2-axis,d=Math.max(0,u-pad),err=Math.abs(d-target);
     if(d<s.len&&err<=tolerance+EPS)opts.push({...c,u,v,d,err});
   }
   if(!opts.length)return null;
   const minU=Math.min(...opts.map(c=>c.u));
   for(let j=0;j<g.length;j++){
     const next=new Map();
     for(const st of states){
       const live=st.active.filter(c=>c.u+SIZE>minU+EPS);
       for(const c of opts){
         if(j?Math.abs(st.d-c.d)>EPS:c.d<=st.d+EPS)continue;
         // The key below merges permutations of the same simultaneous
         // footprint. Do not force later voices to lie on a particular side.
         if(live.some(q=>overlaps(c,q)))continue;
         const active=[...live,c],key=c.d+'|'+active.map(q=>q.x+','+q.y).sort().join('/');
         const candidate={d:c.d,active,peak:Math.max(st.peak,c.err),error:st.error+c.err,
           depth:st.depth+(c.d===0?Math.max(0,pad-c.u):0),cross:st.cross+c.v*c.v,
           prev:st,c,n:g[j]};
         if(!next.has(key)||compareState(candidate,next.get(key))<0)next.set(key,candidate);
       }
     }
     if(!next.size)return null;
     states=[...next.values()].sort(compareState).slice(0,beam);
   }
 }
 const best=states.sort(compareState)[0],tiles=[];
 for(let st=best;st?.c;st=st.prev)tiles.push(tile(st.n,st.c));
 return checked(tiles.reverse());
}

// On a moving straight each new plate must cross the same leading face.
// For a run following a rest, check when the two physical sides first fill.
export function straightConflict(goal,tolerance=WINDOW){
 const gs=groupOnsets(goal);
 const chord=gs.find(g=>g.length>2&&g[0].d>tolerance);
 const where=n=>(n.bar?'第 '+n.bar+' 小节，':'')+'第 '+n.id+' 音';
 if(chord)return where(chord[0])+'需要同时新踩 '+chord.length+' 块砖。4×4 人物在直线上同一时刻最多新踩两块。';
 let prior=-Infinity,older=-Infinity;
 for(const g of gs){
   const n=g[0];if(n.d<=tolerance)continue; // relaxed bound for initial overlap
   const at=Math.max(0,ceilTile(n.d-tolerance),prior>=0?prior+TILE_STEP:0,(g.length===2?prior:older)+SIZE);
   if(at>n.d+tolerance+EPS)return where(n)+'附近两侧砖位已占满，直线无法同时保留节奏和全部声部。';
   older=g.length===2?at:prior;prior=at;
 }
 return '';
}
