// Public title indexes for the local Node service. Refresh from the project root with
// node scripts/score-catalogs.mjs. Only upstream file paths, lengths and revisions are
// stored. No score, audio, or song lyrics are included. Files are requested on import.
// Each repository's own terms apply to its contents, which may include third-party
// compositions and arrangements. Listing a work grants no right to redistribute it.
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export const catalogs={
  sky:{label:'Sky1984',repo:'Ai-Vonie/Sky1984-Sheets-Collection',prefix:'',match:/^Songs\/.+\.(?:txt|json)$/i,sky:true},
  skycn:{label:'光遇中文谱 · Liang2uv',repo:'Liang2uv/sky',prefix:'res/music/',match:/\.txt$/i,sky:true},
  skyshared:{label:'光遇共享谱 · StageGuard',repo:'StageGuard/SkyAutoPlayerScript',prefix:'shared_sheets/',match:/\.txt$/i,sky:true},
  musetrainer:{label:'MuseTrainer',repo:'musetrainer/library',prefix:'scores/',match:/\.mxl$/i},
  music21:{label:'music21',repo:'cuthbertLab/music21',prefix:'music21/corpus/',match:/^(?!demos\/|theoryExercises\/|weber\/).+\.(?:mxl|xml|musicxml)$/i,melodyOnly:true},
  openscore:{label:'OpenScore Lieder',repo:'OpenScore/Lieder',prefix:'scores/',match:/\.mxl$/i,melodyOnly:true},
};

async function rebuild(){
  const seen=new Set(),index={};
  for(const [source,{repo,prefix,match}] of Object.entries(catalogs)){
    const response=await fetch('https://api.github.com/repos/'+repo+'/git/trees/HEAD?recursive=1',{
      signal:AbortSignal.timeout(45000),headers:{Accept:'application/vnd.github+json'}
    });
    if(!response.ok)throw Error(repo+' '+response.status);
    const {tree,sha,truncated}=await response.json();
    if(!tree?.length||truncated||!sha)throw Error('Incomplete repository tree: '+repo);
    const files=[];
    for(const node of tree){
      if(node.type!=='blob'||!node.path.startsWith(prefix)||node.size<500||node.size>2*1024*1024)continue;
      const name=node.path.slice(prefix.length);
      if(!match.test(name)||seen.has(node.sha))continue;
      seen.add(node.sha);
      files.push([name,node.size]);
    }
    if(!files.length)throw Error('No scores found: '+repo);
    index[source]={sha,files};
    console.log(repo,files.length);
  }
  // One entry per line simplifies review when refreshing the index.
  const json=JSON.stringify(index).replaceAll('],[','],\n[');
  await writeFile(new URL('./data/score-catalogs.json',import.meta.url),json+'\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await rebuild();
