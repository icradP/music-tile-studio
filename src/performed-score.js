// Expand conventional (non-nested) repeat blocks and their numbered endings.
// Retain printed labels separately from occurrence indices. Unknown navigation
// stays in written order with a visible warning instead of speculative jumps.
export function performanceOrder(marks){
 const blocks=[];let start=null,after=0;
 for(let i=0;i<marks.length;i++){
   const m=marks[i];if(m.jump)return null;
   if(m.forward){if(start!==null)return null;start=i}
   if(m.backward){const a=start??after,n=m.backward;if(!Number.isInteger(n)||n<1||n>16||a>i)return null;
     blocks.push([a,i,n]);start=null;after=i+1}
 }
 if(start!==null)return null;
 let cursor=0;const order=[];
 for(const [a,b,n] of blocks){
   for(;cursor<a;cursor++)order.push(cursor);
   for(let pass=1;pass<=n;pass++){
     let ending=null;
     for(let j=a;j<=b;j++){
       if(marks[j].ending?.length)ending=marks[j].ending;
       if(!ending||ending.includes(pass))order.push(j);
       if(marks[j].endEnding)ending=null;
     }
   }
   cursor=b+1;
 }
 while(cursor<marks.length)order.push(cursor++);
 return order;
}
export function performedDocument(doc){
 const order=doc.playOrder;
 if(!order||order.length===doc.measures.length&&order.every((b,i)=>i===b))return doc;
 const byBar=new Map();for(const n of doc.notes){let rows=byBar.get(n.bar);if(!rows)byBar.set(n.bar,rows=[]);rows.push(n)}
 const notes=[],measures=[],ends=[];let beats=0;
 for(let i=order.length-1;i>=0;i--)ends[i]=i+1<order.length&&order[i+1]===order[i]+1?ends[i+1]:doc.measures[order[i]].end;
 for(const [i,sourceBar] of order.entries()){
   const m=doc.measures[sourceBar],width=m.end-m.beat;
   measures.push({...m,sourceBar,bar:i+1,beat:beats,end:beats+width});
   for(const n of byBar.get(sourceBar)||[])notes.push({...n,sourceBar,bar:i,beat:beats+n.beat-m.beat,length:Math.min(n.length,ends[i]-n.beat)});
   beats+=width;
 }
 return {...doc,notes,measures,beats,playOrder:null,writtenMeasures:doc.measures.length,writtenNotes:doc.notes.length};
}
