import {sweptBody} from './runner.js';
// Optional solver input. '.' is walk/build, '~' walk-only, '#' outside or hole.
// Integer runner positions use the cell at (x,y); a tile occupies 16 cells.
export function compileLand({rows,origin={x:0,y:0}}){
 const w=rows?.[0]?.length,h=rows?.length;
 if(!w||!h||!Number.isSafeInteger(origin.x)||!Number.isSafeInteger(origin.y)||w*h>250000||
   rows.some(r=>typeof r!=='string'||r.length!==w||/[^.#~]/.test(r)))throw Error('无效场地掩码');
 const stride=w+1,buildBlocks=new Int32Array(stride*(h+1)),walls=new Int32Array(stride*(h+1)),walk=new Uint8Array(w*h);
 for(let y=0;y<h;y++){let build=0,wall=0;for(let x=0;x<w;x++){
   const v=rows[y][x],i=(y+1)*stride+x+1,j=i-stride;
   build+=v!=='.';wall+=v==='#';buildBlocks[i]=buildBlocks[j]+build;walls[i]=walls[j]+wall;
 }}
 const index=(x,y)=>{x-=origin.x;y-=origin.y;return Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<w&&y<h?y*w+x:-1};
 // Touching the wall edge is permitted. Any positive-area intersection blocks
 // movement. The floor/ceil pair also works for fractional hand-drawn positions.
 function clear(table,loX,loY,hiX,hiY){
   const x=Math.floor(loX-origin.x),y=Math.floor(loY-origin.y),X=Math.ceil(hiX-origin.x),Y=Math.ceil(hiY-origin.y);
   return x>=0&&y>=0&&X<=w&&Y<=h&&table[Y*stride+X]-table[Y*stride+x]-table[y*stride+X]+table[y*stride+x]===0;
 }
 function tile(t){return Number.isInteger(t.x)&&Number.isInteger(t.y)&&clear(buildBlocks,t.x,t.y,t.x+4,t.y+4)}
 function fits(a,b=a){
   if(![a.x,a.y,b.x,b.y].every(Number.isFinite)||a.x!==b.x&&a.y!==b.y)return false;
   const r=sweptBody(a,b);return clear(walls,r.x,r.y,r.X,r.Y);
 }
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)walk[y*w+x]=fits({x:x+origin.x,y:y+origin.y})?1:0;
 function legalPath(path){return !!path.length&&path.every((p,i)=>fits(p,path[i+1]??p))}
 // One unit cardinal move between adjacent valid centres sweeps exactly the
 // union of their overlapping footprints. Never use this grid for tile placement.
 function centerRows(){return Array.from({length:h},(_,y)=>Array.from(walk.subarray(y*w,(y+1)*w),v=>v?'.':'#').join(''))}
 return {w,h,origin,index,walk,tile,fits,legalPath,centerRows};
}

// Rasterise cell centres. Input may have negative coordinates and any number of
// holes or walk-only polygons. Overlapping holes stay excluded (no XOR).
export function rasterizeRegion({outer,holes=[],walkOnly=[]}){
 const rings=[outer,...holes,...walkOnly];for(const ring of rings)if(!Array.isArray(ring)||ring.length<3||ring.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))throw Error('无效多边形');
 const x0=Math.floor(Math.min(...outer.map(p=>p.x))),y0=Math.floor(Math.min(...outer.map(p=>p.y)));
 const w=Math.ceil(Math.max(...outer.map(p=>p.x)))-x0,h=Math.ceil(Math.max(...outer.map(p=>p.y)))-y0;
 if(w<1||h<1||w*h>250000)throw Error('区域尺寸无效或超过栅格预算');
 function inside(x,y,r){let on=false;for(let i=0,j=r.length-1;i<r.length;j=i++){
   const a=r[j],b=r[i];if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)on=!on;
 }return on}
 const rows=Array.from({length:h},(_,j)=>Array.from({length:w},(_,i)=>{const x=x0+i+.5,y=y0+j+.5;
   return !inside(x,y,outer)||holes.some(r=>inside(x,y,r))?'#':walkOnly.some(r=>inside(x,y,r))?'~':'.';
 }).join(''));
 return {origin:{x:x0,y:y0},rows};
}
