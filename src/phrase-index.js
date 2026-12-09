// Index real measure boundaries. A rest, chord member or duration change breaks a match.
export function measuresOf(score){
 const bars=(score.measures||[]).map(b=>({...b}));
 if(!bars.length)bars.push({bar:1,beat:0,end:Math.min(4,score.beats)});
 for(let at=bars.at(-1).end;at<score.beats-1e-8;at+=4)bars.push({bar:bars.at(-1).bar+1,beat:at,end:Math.min(at+4,score.beats)});
 return bars;
}
function signatures(score,groups,matched){
 const bars=measuresOf(score).map(b=>({...b,indices:[],key:''}));let k=0;
 for(let i=0;i<groups.length;i++){
   const g=groups[i],at=g[0].beat;while(k+1<bars.length&&bars[k+1].beat<=at+1e-8)k++;
   bars[k].indices.push(i);
 }
 const num=x=>+x.toFixed(6);
 for(const b of bars)b.key=JSON.stringify([num(b.end-b.beat),...b.indices.map(i=>{
   const g=groups[i];return [num(g[0].beat-b.beat),...g.map(n=>[n.pitch,num(n.length),matched?.get(n.id)?.tile??0]).sort((a,b)=>a[0]-b[0])];
 })]);
 return bars;
}
// At each later phrase select the longest already played sequence of complete bars.
// No overlap with its source; a run of empty measures alone is not a replay.
export function phraseIndex(score,groups,matched){
 const bars=signatures(score,groups,matched),first=Int32Array.from(groups,(_,i)=>i),runs=[];
 // Only measures with matching signatures can begin an equal phrase.
 const byKey=new Map();
 bars.forEach((b,i)=>{if(!byKey.has(b.key))byKey.set(b.key,[]);byKey.get(b.key).push(i)});
 for(let j=1;j<bars.length;j++){
   if(!bars[j].indices.length)continue;
   let best=0,source=-1;
   for(const i of byKey.get(bars[j].key)){
     if(i>=j)break;
     let n=0;while(i+n<j&&j+n<bars.length&&bars[i+n].key===bars[j+n].key)n++;
     while(n&&!bars[j+n-1].indices.length)n--;
     if(n>best){source=i;best=n}
   }
   if(!best)continue;
   let count=0;
   for(let b=0;b<best;b++)for(let u=0;u<bars[j+b].indices.length;u++){
     const a=bars[source+b].indices[u],z=bars[j+b].indices[u];first[z]=first[a];count+=groups[z].length;
   }
   if(count)runs.push({from:bars[source].bar,to:bars[j].bar,bars:best,count,
    tiles:matched?[...new Set(bars.slice(j,j+best).flatMap(b=>b.indices.flatMap(i=>groups[i].map(n=>matched.get(n.id)?.tile))))].sort((a,b)=>a-b):[]});
   j+=best-1;
 }
 return {first,runs:runs.sort((a,b)=>b.bars-a.bars||b.count-a.count||a.to-b.to)};
}
