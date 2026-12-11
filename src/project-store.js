// Local browser persistence for 星砖 engineering projects (近期工程).
// Saves complete song + timeline + gait + 2D route + custom tile edits in IndexedDB.

const DB_NAME='star-tiles-projects-v1',STORE='projects',MAX_PROJECTS=60;
let dbPromise=null,lastStamp=0;
const memoryFallback=new Map();

function openProjectDb(){
  if(typeof indexedDB==='undefined')return Promise.resolve(null);
  return dbPromise??=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB_NAME,1);
    req.onupgradeneeded=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains(STORE)){
        const store=db.createObjectStore(STORE,{keyPath:'id'});
        store.createIndex('updatedAt','updatedAt');
      }
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  }).catch(()=>{dbPromise=null;return null});
}

export async function listProjects(){
  const db=await openProjectDb();
  let rows;
  if(!db){
    rows=[...memoryFallback.values()];
  }else{
    rows=await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,'readonly');
      const req=tx.objectStore(STORE).getAll();
      req.onsuccess=()=>resolve(req.result||[]);
      req.onerror=()=>reject(req.error);
    });
  }
  return rows.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
}

export async function getProject(id){
  if(!id)return null;
  const db=await openProjectDb();
  if(!db)return memoryFallback.get(id)||null;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readonly');
    const req=tx.objectStore(STORE).get(id);
    req.onsuccess=()=>resolve(req.result||null);
    req.onerror=()=>reject(req.error);
  });
}

export async function saveProject(entry){
  const now=Math.max(Date.now(),lastStamp+1);
  lastStamp=now;
  const id=entry.id||('proj-'+now.toString(36)+'-'+Math.random().toString(36).slice(2,7));
  const record={
    ...entry,
    id,
    name:String(entry.name||'未命名星砖工程').trim()||'未命名星砖工程',
    createdAt:entry.createdAt||now,
    updatedAt:now
  };
  const db=await openProjectDb();
  if(!db){
    memoryFallback.set(id,structuredClone(record));
    return record;
  }
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite');
    tx.oncomplete=resolve;
    tx.onerror=tx.onabort=()=>reject(tx.error);
    tx.objectStore(STORE).put(record);
  });
  // Trim oldest projects beyond MAX_PROJECTS
  const all=await listProjects();
  if(all.length>MAX_PROJECTS){
    const stale=all.slice(MAX_PROJECTS);
    await new Promise(resolve=>{
      const tx=db.transaction(STORE,'readwrite');
      tx.oncomplete=tx.onerror=tx.onabort=()=>resolve();
      const st=tx.objectStore(STORE);
      for(const item of stale)st.delete(item.id);
    });
  }
  return record;
}

export async function deleteProject(id){
  if(!id)return;
  const db=await openProjectDb();
  if(!db){memoryFallback.delete(id);return}
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite');
    tx.oncomplete=resolve;
    tx.onerror=tx.onabort=()=>reject(tx.error);
    tx.objectStore(STORE).delete(id);
  });
}

export function formatProjectTime(ts){
  if(!ts)return '';
  const diff=Math.max(0,Date.now()-ts);
  if(diff<45_000)return '刚刚';
  if(diff<3600_000)return Math.floor(diff/60_000)+' 分钟前';
  const d=new Date(ts),now=new Date();
  const pad=n=>String(n).padStart(2,'0');
  const hm=pad(d.getHours())+':'+pad(d.getMinutes());
  if(d.toDateString()===now.toDateString())return '今天 '+hm;
  return pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+hm;
}
