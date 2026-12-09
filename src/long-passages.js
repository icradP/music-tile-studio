// Excerpts keyed to the printed measures of the editions credited on the cards.
// Each staff is entered independently. Identical runs below only stand for
// repeats actually written in that measure; the arrays are not playback loops.
export function longPassages(short,seq){
 const notes=(ps,ds,start=0)=>{
   let at=start;const rows=[];
   ps.forEach((p,i)=>{const d=Array.isArray(ds)?ds[i]:ds;for(const midi of Array.isArray(p)?p:p===null?[]:[p])rows.push([at,midi,d]);at+=d});
   return rows;
 };
 const bar=(label,beats,right,left)=>[String(label),beats,right,left];
 const as=(label,b)=>[String(label),b[1],b[2],b[3]];
 const half=p=>seq(p,.5),arp=(p,q,r)=>seq([p,q,r],[.5,.5,3]);
 const lowA=half([47,54,59,54,43,50,55,50]),lowB=half([45,52,57,52,50,57,62,57]),pick=seq([69,74,76,78],.25,3);
 const m5=short.summer[0];
 const summer=[
   bar(1,4,[],lowA),bar(2,4,[],lowB),bar(3,4,[],lowA),bar(4,4,pick,lowB),m5,
   bar(6,4,[...seq([76,74,76,78,78],[.5,.25,.75,.5,1]),...pick],lowB),as(7,m5),
   bar(8,4,notes([76,74,76,81,78,[66,69,78],[67,71,79]],[.5,.25,.75,.5,1,.5,.5]),lowB)
 ];
 // Measures 9–10 move from the single melody into written right-hand chords.
 const a=[69,73,81],d=[69,74,81],bm=[71,74],cadence=[.5,.25,.75,.5,.5,.25,.75,.25,.25];
 summer.push(
   bar(9,4,notes([a,a,a,a,d,78,bm,78,79],cadence),half([45,52,57,52,43,50,55,50])),
   bar(10,4,notes([a,a,a,a,d,78,bm,bm,[73,76]],cadence),half([42,49,54,49,47,54,59,54]))
 );
 const laputa=[...short.laputa,
   bar(3,4,seq([69,67,69,72],[1.5,.5,1,1]),arp(53,57,60)),
   bar(4,4,seq([67,64,64],[3,.5,.5]),arp(48,52,55)),
   bar(5,4,seq([65,64,65,72],[1.5,.5,.5,1.5]),arp(50,53,57)),
   bar(6,4,seq([64,null,72,72,72],[2,.5,.5,.5,.5]),arp(48,52,55)),
   bar(7,4,seq([71,66,65,71],[1.5,.5,1,1]),arp(47,54,59)),
   bar(8,4,seq([71,69,71],[3,.5,.5]),seq([40,47,52,56,59,52],[.5,.5,.5,.5,1,1])),
   as(9,short.laputa[1]),as(10,short.laputa[2])
 ];
 laputa.push(as(11,laputa[3]),as(12,laputa[4]));
 const pat=(a,b,c,last)=>half([a,b,c,a,b,c,a,b,c,...(last===null?[]:[last])]);
 const ch1=short.childhood[0];
 const ch2=bar(2,5,pat(76,72,67,76),seq([55,64,60,55,60,64,60],[.5,.5,2,.5,.5,.5,.5]));
 const ch3=bar(3,4.5,pat(74,71,67,null),seq([55,62,59,55,59,62],[.5,.5,2,.5,.5,.5]));
 const octaveAbove=(label,b)=>bar(label,b[1],b[2].map(([at,m,d])=>[at,m+12,d]),b[3]);
 const childhood=[ch1,ch2,ch3,
   bar(4,3,half([69,62,69,74,78,81]),seq([50,57,62,66,69],[1,.5,.5,.5,.5])),
   octaveAbove(5,ch1),octaveAbove(6,ch2),octaveAbove(7,ch3),
   bar(8,3,notes([81,74,81,86,90,[86,93]],.5),seq([50,54,57,62,66],[1,.5,.5,.5,.5]))
 ];
 const wind=[
   bar(1,4,seq([82,84,86,89,86],[.5,.5,1,1,1]),seq([63,70,75,65,72,77],[.5,.5,1,.5,.5,1])),
   ...short.wind,
   bar(4,4,seq([86,82],2),seq([58,65,70,74,77],[.5,.5,.5,.5,2])),
   bar(5,4,seq([82,84,86,89,86],[.5,.5,1,1,1]),seq([51,58,63,67,53,60,65],[.5,.5,.5,.5,.5,.5,1])),
   bar(6,4,seq([84,82,79,82],1),half([55,62,67,62,70,62,67,62])),
   bar(7,4,seq([86,89,84,81],1),half([48,55,60,55,50,57,62,50])),
   bar(8,4,seq([79,null,67,70],[2,1,.5,.5]),notes([55,62,69,70,[67,74]],[.5,.5,.5,.5,1]))
 ];
 const bassRI=seq([54,61,66,50,57,64],[.5,.5,1,.5,.5,1]);
 const river=[...short.river,as(3,short.river[0]),as(4,short.river[1]),
   bar(5,4,seq([81,80,81,69,80,81,69,76,81,69,74,69],[.5,.25,.5,.25,.25,.5,.25,.25,.5,.25,.25,.25]),bassRI),
   bar(6,4,notes([73,74,[69,76],73,[68,71],69,68],[.5,.5,.5,.5,1.5,.25,.25]),seq([45,52,61,56,59,64],[.5,.5,1,.5,.5,1])),
   bar(7,4,seq([69,64,69,71,73,73,74],[1.25,.25,.25,.25,1.5,.25,.25]),bassRI),
   bar(8,4,seq([76,74,73,71],[1.5,.25,.25,2]),seq([45,52,61,52,59,68],[.5,.5,1,.5,.5,1]))
 ];
 const kiss=[short.kiss[0],
   bar(3,4,seq([74,79,79,null,79,81,83],[.5,.5,2,.25,.25,.25,.25]),half([40,47,52,55,59])),
   bar(4,4,seq([83,84,84,86,88,86,84],[.5,.5,1.5,.5,1/3,1/3,1/3]),half([45,52,57,59,60])),
   bar(5,4,seq([83,null,84,83,79],[2,.5,.5,.5,.5]),half([43,50,55,57,59])),
   bar(6,4,seq([79,81,81,null,79,77],[.5,.5,2,.5,.25,.25]),half([41,48,53,55,57])),
   bar(7,4,seq([76,79,79,72,74],[.5,.5,2,.5,.5]),half([48,55,60,62,64])),
   bar(8,4,seq([76,77,77,79,77],[.5,.5,2,.5,.5]),half([50,57,62,64,65])),
   bar(9,4,seq([76,74,67,72,74],[3,.25,.25,.25,.25]),notes([40,47,52,55,59,null,[55,59,62]],[.5,.5,.5,.5,.5,.5,1]))
 ];
 return {summer,laputa,childhood,wind,river,kiss};
}
