// Build static title indexes for the POP909 and Nottingham datasets.
// Run: node scripts/build-net-indexes.mjs   (writes scripts/data/*.json)
import {writeFileSync,mkdirSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';

const out=new URL('./data/',import.meta.url);mkdirSync(out,{recursive:true});

// Minimal ZIP reader (central directory) for index.xlsx.
function unzip(buf){
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength),files={};
  let eocd=buf.length-22;while(eocd>=0&&dv.getUint32(eocd,true)!==0x06054b50)eocd--;
  const n=dv.getUint16(eocd+10,true);let p=dv.getUint32(eocd+16,true);
  for(let i=0;i<n;i++){
    const method=dv.getUint16(p+10,true),csize=dv.getUint32(p+20,true),nlen=dv.getUint16(p+28,true),elen=dv.getUint16(p+30,true),clen=dv.getUint16(p+32,true),off=dv.getUint32(p+42,true);
    const name=new TextDecoder().decode(buf.subarray(p+46,p+46+nlen));
    const lnlen=dv.getUint16(off+26,true),lelen=dv.getUint16(off+28,true),start=off+30+lnlen+lelen;
    const data=buf.subarray(start,start+csize);
    files[name]=method===8?inflateRawSync(data):data;
    p+=46+nlen+elen+clen;
  }
  return files;
}
const xmlText=s=>s.replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
  .replace(/&amp;#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'");
const decodeAll=s=>{let prev;do{prev=s;s=xmlText(s)}while(s!==prev);return s};

async function pop909(){
  const buf=new Uint8Array(await (await fetch('https://raw.githubusercontent.com/music-x-lab/POP909-Dataset/master/POP909/index.xlsx')).arrayBuffer());
  const z=unzip(buf),dec=b=>new TextDecoder().decode(b);
  const shared=z['xl/sharedStrings.xml']?[...dec(z['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m=>xmlText([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t=>t[1]).join(''))):[];
  const sheet=dec(z['xl/worksheets/sheet1.xml']),rows=[];
  for(const r of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)){
    const cells={};
    for(const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
      const col=c[1],attrs=c[2],body=c[3]??'';
      const v=(body.match(/<v>([\s\S]*?)<\/v>/)||[])[1];
      cells[col]=/t="s"/.test(attrs)?shared[Number(v)]:/t="inlineStr"/.test(attrs)?xmlText([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t=>t[1]).join('')):(v??'');
    }
    rows.push(cells);
  }
  const head=rows[0],cols=Object.fromEntries(Object.entries(head).map(([k,v])=>[String(v).trim().toLowerCase(),k]));
  const idCol=cols.song_id||cols.id||'A',nameCol=cols.name||cols.song_name||'B',artistCol=cols.artist||cols.singer||'C';
  const list=rows.slice(1).map(r=>({id:String(r[idCol]??'').padStart(3,'0'),title:decodeAll(String(r[nameCol]??'')).trim(),artist:decodeAll(String(r[artistCol]??'')).trim(),meter:Number(r[cols.num_beats_per_measure]||4)||4}))
    .filter(x=>/^\d{3}$/.test(x.id)&&x.title);
  writeFileSync(new URL('pop909-index.json',out),JSON.stringify(list));
  console.log('POP909',list.length,'songs, header',JSON.stringify(head),'sample',list.slice(0,3));
}

async function nottingham(){
  const files=['ashover','hpps','jigs','morris','playford','reelsa-c','reelsd-g','reelsh-l','reelsm-q','reelsr-t','reelsu-z','slip','waltzes','xmas'];
  const list=[];
  for(const f of files){
    const abc=await (await fetch('https://raw.githubusercontent.com/jukedeck/nottingham-dataset/master/ABC_cleaned/'+f+'.abc')).text();
    for(const m of abc.matchAll(/X:\s*(\d+)\s*\n(?:[^\n]*\n)*?T:\s*([^\n]+)/g)){
      const meter=(abc.slice(m.index,m.index+400).match(/M:\s*([^\n]+)/)||[])[1]?.trim()||'';
      list.push({id:f+m[1],title:m[2].trim(),set:f,meter});
    }
  }
  // Keep only tunes that actually have a MIDI file.
  const midi=await (await fetch('https://api.github.com/repos/jukedeck/nottingham-dataset/contents/MIDI',{headers:{'User-Agent':'Mozilla/5.0'}})).json();
  const have=new Set(midi.map(x=>x.name.replace(/\.mid$/,'')));
  const kept=list.filter(x=>have.has(x.id));
  writeFileSync(new URL('nottingham-index.json',out),JSON.stringify(kept));
  console.log('Nottingham',kept.length,'of',list.length,'tunes, sample',kept.slice(0,3));
}

await pop909();
await nottingham();
