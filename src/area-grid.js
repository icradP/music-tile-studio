// Brush coordinates are brick indices. Route centres and tile corners use small cells.
import {SIZE} from './model-core.js';
export const cellKey=(x,y)=>x+','+y;
export const worldCell=p=>({x:Math.floor(p.x/SIZE),y:Math.floor(p.y/SIZE)});
export function cellStroke(a,b){
 const cells=[a],dx=b.x-a.x,dy=b.y-a.y;
 let i=0,j=0,x=a.x,y=a.y;
 // Visit a face-connected chain even when two grid boundaries are crossed together.
 while(i<Math.abs(dx)||j<Math.abs(dy)){
   if(j===Math.abs(dy)||i<Math.abs(dx)&&(2*i+1)*Math.abs(dy)<=(2*j+1)*Math.abs(dx)){x+=Math.sign(dx);i++}
   else{y+=Math.sign(dy);j++}
   cells.push({x,y});
 }
 return cells;
}
export function cellBounds(cells){
 let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
 for(const p of cells){x=Math.min(x,p.x);y=Math.min(y,p.y);X=Math.max(X,p.x+1);Y=Math.max(Y,p.y+1)}
 return {x,y,X,Y};
}
export function paintedRegion(cells){
 if(!cells.length)return null;
 const {x,y,X,Y}=cellBounds(cells);
 if((X-x)*(Y-y)*SIZE*SIZE>250000)throw Error('涂区外框超过 250000 小格，请缩小范围或擦除远处的方块。');
 const rows=Array.from({length:Y-y},()=>Array(X-x).fill('#'.repeat(SIZE)));
 for(const p of cells)rows[p.y-y][p.x-x]='.'.repeat(SIZE);
 return {origin:{x:x*SIZE,y:y*SIZE},rows:rows.flatMap(r=>Array(SIZE).fill(r.join('')))};
}
