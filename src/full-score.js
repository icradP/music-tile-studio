import {tileMidi as keys} from './model.js';
export function prepareFull(data,from=1,to=data.bars,substitute=false){
 const offset=(from-1)*3,notes=[],originalNotes=[],unsupported=[],substitutions=[];let folded=0;
 const measures=Array.from({length:to-from+1},()=>[]);
 for(const [at,length,source,bar] of data.notes){
   if(bar<from||bar>to)continue;
   const midi=source-11,beat=at-offset,pc=(midi%12+12)%12;
   const normalized=midi>=60&&midi<=72?midi:pc===0&&midi>72?72:60+pc;
   let pitch=keys.indexOf(normalized);
   originalNotes.push({beat,length,midi,bar});
   if(pitch<0&&substitute){pitch=4;substitutions.push({beat,midi,bar})}
   if(pitch<0){unsupported.push({beat,midi,bar});measures[bar-from].push('♯5');continue}
   if(normalized!==midi)folded++;
   notes.push({id:notes.length+1,pitch,beat,length,bar});
   measures[bar-from].push(pitch===7?"1'":String(pitch+1));
 }
 const text=measures.map((m,i)=>'〔'+(from+i)+'〕 '+(m.join(' ')||'休止')).join('\n');
 return {measures:measures.map((_,i)=>({bar:from+i,beat:i*3,end:i*3+3})),notes,originalNotes,unsupported,substitutions,folded,text,beats:(to-from+1)*3,errors:[]};
}
