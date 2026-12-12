// User-imported scores stay in this browser. No upload or account is required.
const DB='star-tiles-score-library-v1',STORE='scores';
let db;
function open(){
 return db??=new Promise((resolve,reject)=>{
   const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE,{keyPath:'id'});
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 }).catch(e=>{db=null;throw e});
}
export async function readSavedScores(){
 const d=await open();return new Promise((resolve,reject)=>{
   const t=d.transaction(STORE),r=t.objectStore(STORE).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
 });
}
export async function saveScoreFile(file,document,workId=null,rawHash=null){
 const hash=rawHash??Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
 const content=JSON.stringify([document.provenance?.conversion?'derived':'source',document.provenance?.derivedFrom,document.provenance?.conversion,document.provenance?.backingMode,document.tileTranspose||0,document.labels||null,document.bpm,document.beats,document.measures.map(m=>[m.beat,m.end,m.label]),document.playOrder,document.notes.map(n=>[n.hand,n.voice,n.midi,n.beat,n.length])]);
 const original=document.format==='studio-score';
 const version=original?'@studio-score/v1':workId?.startsWith('local-')?'@'+workId:'';
 const identity=(document.tileSpeed?content+'@'+document.tileSpeed:content)+(document.provenance?.transposeMode==='interval'?'@interval':'')+version;
 const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity))),v=>v.toString(16).padStart(2,'0')).join('');
 const name=original?document.title+' · 原谱':file.name.replace(/\.(musicxml|mxl|xml|midi?|json|txt)$/i,'')||document.title;
 const item={id:'local-'+fingerprint,fileHash:hash,name,workId,fileName:file.name,pianoDocument:document,imported:true,completeFile:true,tag:'本机整份 · '+document.measures.length+' 小节',
  description:file.name+' · '+document.notes.length+' 个原谱音',bpm:original?document.bpm:Math.round(Math.max(20,Math.min(400,document.bpm||97))*10)/10,text:'',compact:true};
 const d=await open();await new Promise((resolve,reject)=>{const t=d.transaction(STORE,'readwrite');t.oncomplete=resolve;t.onabort=t.onerror=()=>reject(t.error);t.objectStore(STORE).put(item)});
 return item;
}
