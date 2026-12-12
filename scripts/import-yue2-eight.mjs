// Read YuE2's constrained ABC decision trace, with no pitch conversion.
// node scripts/import-yue2-eight.mjs decisions.json firstBar title output.tile.json [module.js]
import {readFileSync,writeFileSync} from 'node:fs';
import {readTilePackage} from '../src/sheetsage.js';
import {tileMidi} from '../src/model-core.js';
const [input,start,title,dest,modulePath]=process.argv.slice(2);
const r=JSON.parse(readFileSync(input,'utf8')),first=Number(start);
if(r.model!=='YuE2ForCausalLM'||!r.decisions?.length||!title||!dest)throw Error('需要 YuE2 选音记录、起始小节、曲名和输出路径');
const {decisions}=r;
const bpm=Number(/^Q:1\/4=(\d+)$/m.exec(r.target_abc)?.[1]);
const notes=decisions.map(({beat,length,midi,abc,allowed,source,repeat,yue2_logp},i)=>{
  if(!allowed.includes(midi)||!Number.isFinite(yue2_logp[midi])||tileMidi['CDEFGABc'.indexOf(abc)]!==midi||
     !Number.isInteger(source)||source<0||source>127||repeat!=null&&decisions[repeat]?.midi!==midi)
    throw Error('无效的 YuE2 选音记录 #'+(i+1));
  return {beat,length,midi,hand:0};
});
const count=decisions.at(-1).bar;
const bars=Array.from({length:count},(_,i)=>({bar:first+i,start_beat:i*4,end_beat:i*4+4}));
const source={model:r.model,mode:'constrained-abc',originalMidi:decisions.map(n=>n.source),
  choicePoints:decisions.filter(n=>n.allowed.length>1).length};
const pkg={schema:'star-tile-bridge/v1',title,style:'yue2_eight',bpm,meter:'4/4',
  start_bar:first,end_bar:first+count-1,bars,notes,tile_info:{gait:'run',auto_stops:true},source};
readTilePackage(pkg);
const list=xs=>xs.map(x=>'    '+JSON.stringify(x)).join(',\n');
const text=JSON.stringify({...pkg,bars:[],notes:[]},null,2).replace('"bars": []','"bars": [\n'+list(bars)+'\n  ]')
  .replace('"notes": []','"notes": [\n'+list(notes)+'\n  ]');
writeFileSync(dest,text+'\n');
if(modulePath)writeFileSync(modulePath,'// Generated from YuE2 ABC model decisions by scripts/import-yue2-eight.mjs.\nexport default '+text+';\n');
console.log(title,bpm,notes.length,source.choicePoints);
