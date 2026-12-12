// Real-browser regression check across the 3-page 星砖 workflow.
import assert from 'node:assert/strict';
import {auditScoreFit} from './score-fit-audit.mjs';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {renderPianoPreview} from './render-piano.mjs';
import {renderAndMeasure} from './check-octave.mjs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const tmp=await mkdtemp(join(tmpdir(),'music-tile-browser.'));
const env={...process.env,TMPDIR:tmp,XDG_CACHE_HOME:tmp,TILE_DATA_DIR:join(tmp,'editor-data')};
const exe=process.env.CHROME_BIN || (process.platform==='win32'?
 join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'):
 process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const nap=ms=>new Promise(r=>setTimeout(r,ms)),errors=[];
let chrome,server,fail=false;

function makeMidiFile(){
 const events=[0x00,0xff,0x51,0x03,0x07,0xa1,0x20];
 const varLen=v=>v<128?[v]:[((v>>7)&0x7f)|0x80,v&0x7f];
 for(const m of [60,62,78,64,67,69,67,64,62]){
   events.push(0x00,0x90,m,0x64,...varLen(480),0x80,m,0x00);
 }
 events.push(0x00,0xff,0x2f,0x00);
 const buf=new Uint8Array(14+8+events.length);
 const dv=new DataView(buf.buffer);
 buf.set([0x4d,0x54,0x68,0x64],0);dv.setUint32(4,6);dv.setUint16(8,0);dv.setUint16(10,1);dv.setUint16(12,480);
 buf.set([0x4d,0x54,0x72,0x6b],14);dv.setUint32(18,events.length);buf.set(events,22);
 return buf;
}

try{
 server=spawn(process.execPath,['server.js'],{cwd:fileURLToPath(new URL('../',import.meta.url)),env:{...env,PORT:'0'},stdio:['ignore','pipe','inherit']});
 const [ready]=await once(server.stdout,'data'),url=String(ready).match(/http:\/\/\S+/)[0];
 chrome=spawn(exe,['--headless=new','--disable-gpu','--disable-renderer-backgrounding','--disable-background-timer-throttling','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--disable-breakpad','--disable-crash-reporter','--remote-debugging-pipe','--autoplay-policy=no-user-gesture-required','--user-data-dir='+join(tmp,'chrome'),'about:blank'],{env,stdio:['ignore','ignore','ignore','pipe','pipe']});
 await once(chrome,'spawn');
 let seq=0,buffer='',sessionId=null;const pending=new Map();
 chrome.stdio[4].on('data',chunk=>{
   buffer+=chunk.toString();let pos;
   while((pos=buffer.indexOf('\0'))>=0){const m=JSON.parse(buffer.slice(0,pos));buffer=buffer.slice(pos+1);
     if(m.id&&pending.has(m.id)){const f=pending.get(m.id);pending.delete(m.id);f(m)}
     if(m.method==='Runtime.exceptionThrown')errors.push(JSON.stringify(m.params.exceptionDetails));
   }
 });
 const rpc=(method,params={},session=sessionId)=>new Promise((resolve,reject)=>{
   const id=++seq;const timeout=setTimeout(()=>{pending.delete(id);reject(Error('超时 '+method))},10000);
   pending.set(id,m=>{clearTimeout(timeout);m.error?reject(Error(m.error.message)):resolve(m.result)});
   chrome.stdio[3].write(JSON.stringify({id,method,params,...session&&{sessionId:session}})+'\0');
 });
 const {targetId}=await rpc('Target.createTarget',{url:'about:blank'});sessionId=(await rpc('Target.attachToTarget',{targetId,flatten:true})).sessionId;
 await rpc('Runtime.enable');await rpc('Page.enable');await rpc('Page.bringToFront');
 await rpc('Emulation.setDeviceMetricsOverride',{width:1360,height:920,deviceScaleFactor:1,mobile:false});
 await rpc('Page.addScriptToEvaluateOnNewDocument',{source:`
   window.__osc=[];const oscStart=OscillatorNode.prototype.start;OscillatorNode.prototype.start=function(t){window.__osc.push({t,hz:this.frequency.value});return oscStart.call(this,t)};
   window.__starts=[];const start=AudioBufferSourceNode.prototype.start;
   AudioBufferSourceNode.prototype.start=function(time){window.__starts.push({time,rate:this.playbackRate.value,samples:this.buffer.length});return start.call(this,time)};
 `});
 await rpc('Page.navigate',{url});
 const js=async expression=>{const r=await rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
 for(let i=0;i<100 && !(await js('/触发 \\d+ \\/ \\d+/.test(document.querySelector("#status")?.textContent||"")'));i++)await nap(50);

 if(process.argv.includes('--original-score')){
   const original=process.env.TEST_ORIGINAL_SCORE?JSON.parse(await readFile(process.env.TEST_ORIGINAL_SCORE,'utf8')):{
     schema:'studio-score/v1',title:'原谱试听测试',labels:['主旋律','伴奏'],bpm:107.25,
     measures:[{bar:1,label:'1',beat:0,end:4},{bar:2,label:'2',beat:4,end:7}],
     notes:[{midi:83,beat:0,length:0.5,hand:0},{midi:45,beat:0,length:1,hand:1},
       {midi:73,beat:1.25,length:0.375,hand:0},{midi:66,beat:4.25,length:1.75,hand:0}]
   };
   const file=join(tmp,'input.score.json');
   await writeFile(file,JSON.stringify(original));
   const doc=await rpc('DOM.getDocument');
   const {nodeId}=await rpc('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#file'});
   const field=(id,prop='textContent')=>js('document.getElementById('+JSON.stringify(id)+').'+prop);
   const waitUntil=async check=>{
     for(let i=0;i<150;i++){if(await check())return;await nap(30)}
     assert.fail(JSON.stringify([await field('clip-meta'),await field('transpose-status'),errors]));
   };
   await rpc('DOM.setFileInputFiles',{files:[file],nodeId});
   await waitUntil(async()=>!(await field('download-studio-score','hidden')));
   assert.equal(await js('document.body.dataset.page'),'1');
   assert.equal(await field('hear-tiles','hidden'),true);
   assert.match(await field('fit-summary'),/原谱/);
   assert.equal(await field('transpose-mode','value'),'browser');
   assert.match(await field('play-clip'),/试听原谱/);
   await field('play-clip','click()');
   await waitUntil(()=>js('window.__osc.length>0'));
   const heard=await js('window.__osc.map(e=>({time:e.t,midi:Math.round(69+12*Math.log2(e.hz/440))}))');
   const byPitch=(a,b)=>a.time-b.time||a.midi-b.midi;
   heard.sort(byPitch);
   const expected=original.notes.map(n=>({time:n.beat*60/original.bpm,midi:n.midi})).sort(byPitch);
   assert.deepEqual(heard.map(n=>n.midi),expected.map(n=>n.midi));
   const offset=heard[0].time-expected[0].time;
   assert.ok(heard.every((n,i)=>Math.abs(n.time-expected[i].time-offset)<1e-5),'原谱起拍发生变化');
   await field('play-clip','click()');
   assert.equal(await field('transpose-open','hidden'),true);
   await field('transpose-selection','click()');
   await waitUntil(async()=>!(await field('transpose-open','hidden')));
   const tiles=await js('fetch(document.getElementById("transpose-download").href).then(r=>r.json())');
   assert.equal(tiles.schema,'star-tile-bridge/v1');
   assert.ok(tiles.notes.length&&tiles.notes.every(n=>[60,62,64,65,67,69,71,72].includes(n.midi)));
   assert.equal(await field('score-versions-wrap','hidden'),false);
   const rawId=await field('score-versions','value');
   await js('(()=>{const s=document.getElementById("score-versions");s.value=[...s.options].find(o=>o.value!==s.value).value;s.dispatchEvent(new Event("change"))})()');
   await waitUntil(()=>field('download-studio-score','hidden'));
   await js('(()=>{const s=document.getElementById("score-versions");s.value='+JSON.stringify(rawId)+';s.dispatchEvent(new Event("change"))})()');
   await waitUntil(async()=>!(await field('download-studio-score','hidden')));
   await rpc('Page.reload');
   await nap(300);
   await waitUntil(()=>js('document.querySelector("#download-studio-score")?.hidden===false'));
   assert.equal(await field('score-versions','value'),rawId);
   if(env.TILE_DESKTOP==='1'){
     if(env.TEST_STUDIO_JOB){
       const last=JSON.stringify({id:env.TEST_STUDIO_JOB,title:original.title});
       await js('localStorage.setItem("music-tile.audio-job.v1",'+JSON.stringify(last)+')');
     }
     await field('import-audio','click()');
     assert.match(await field('audio-chain'),/SheetSage2 回扒 → 钢琴独奏$/);
     assert.equal(await field('audio-gait-label','hidden'),true);
     assert.equal(await js('document.querySelector("#audio-preset,#audio-prompt,#audio-style")'),null);
     assert.equal(await field('audio-mode','selectedOptions[0].textContent'),'YuE2 钢琴独奏');
     if(env.TEST_STUDIO_JOB){
       await waitUntil(async()=>!(await field('task-import','hidden')));
       assert.equal(await field('task-import'),'导入原谱试听');
       assert.equal(await field('task-downloads','hidden'),false);
       assert.equal(await field('task-audio-link','hidden'),false);
       assert.match(await field('task-audio-label'),/钢琴独奏/);
       assert.equal(await js('fetch(document.getElementById("task-audio-link").href,{headers:{Range:"bytes=0-3"}}).then(r=>r.text())'),'fLaC');
       const job=await js('fetch(document.getElementById("task-score-link").href).then(r=>r.json())');
       assert.deepEqual(job,original);
       await field('task-import','click()');
       await waitUntil(()=>js('document.querySelector("#right-search-drawer").dataset.open==="false"'));
       assert.equal(await js('document.body.dataset.page'),'1');
       assert.equal(await field('download-studio-score','hidden'),false);
       assert.equal(await field('transpose-open','hidden'),true);
     }
   }else assert.equal(await js('document.querySelector("#audio-panel,#open-net-search,[data-models]")'),null);
   assert.deepEqual(errors,[]);
   console.log('✓ 原谱实际试听 '+heard.length+' 音，手动另存八音、切换版本、重载恢复通过');
 }else if(process.argv.includes('--score-fit')){
   const verified=await auditScoreFit({rpc,js,url,nap});assert.deepEqual(errors,[]);
   if(process.env.SCORE_FIT_REPORT)await writeFile(process.env.SCORE_FIT_REPORT,JSON.stringify(verified,null,2)+'\n');
 }else{
 const q=s=>'document.querySelector('+JSON.stringify(s)+')',txt=s=>js(q(s)+'.textContent'),click=s=>js(q(s)+'.click()');
 const fill=async(s,value)=>js('(()=>{let e='+q(s)+';e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("input",{bubbles:true}))})()');
 const page=async n=>{await click('[data-goto="'+n+'"]');await nap(80)};
 const hiddenFixtures=new Set(['valley','offset-t','pressure-duet','harmony-reuse','loop-reuse','two-laps-exit','straight','rest','return','seam']);
 const sample=async(id,whole=false,strict=!whole)=>{
   if(hiddenFixtures.has(id)){
     await rpc('Page.navigate',{url:url+'/?example='+id});
     for(let i=0;i<140&&!(await js('/触发 \\d+ \\/ \\d+/.test(document.querySelector("#status")?.textContent||"")'));i++)await nap(25);
     return;
   }
   if(!(await js('document.querySelector("#left-project-drawer")?.dataset.open==="true" && !document.querySelector("#left-pane-examples")?.hidden'))){
     await click('#examples');
     for(let i=0;i<60&&!(await js('document.querySelector("#left-project-drawer")?.dataset.open==="true"'));i++)await nap(20);
   }
   if(await js('Boolean(document.querySelector("#library-query")?.value)'))await fill('#library-query','');
   await click('[data-ex="'+id+'"]');
   for(let i=0;i<240&&!(await js('new URL(location.href).searchParams.get("example")==='+JSON.stringify(id)));i++)await nap(25);
   if(!whole&&(await js('!'+q('#piano-whole')+'.hidden && !'+q('#piano-source')+'.hidden && !'+q('#piano-edition')+'.hidden'))){
     await click('#piano-edition');
     for(let i=0;i<160&&!(await js('new URL(location.href).searchParams.get("edition")==="excerpt"'));i++)await nap(25);
   }
   await nap(60);
   if(strict&&await js('!document.querySelector("#piano-source").hidden')){
     await js('(()=>{const el=document.querySelector("#score-fit");el.value="strict";el.dispatchEvent(new Event("change"))})()');
   }
 };
 const report=async name=>click('[data-tab="'+name+'"]');
 const rows=()=>js('[...document.querySelectorAll("#report tbody tr")].map(r=>[...r.cells].map(c=>c.textContent))');
 const shot=async name=>{if(process.env.SCREENSHOT_DIR){const {data}=await rpc('Page.captureScreenshot',{format:'png'});await writeFile(join(process.env.SCREENSHOT_DIR,name+'.png'),Buffer.from(data,'base64'))}};
 const drag=async(x,y,x2,y2)=>{
   await rpc('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
   if(x!==x2||y!==y2)await rpc('Input.dispatchMouseEvent',{type:'mouseMoved',x:x2,y:y2,button:'left',buttons:1});
   await rpc('Input.dispatchMouseEvent',{type:'mouseReleased',x:x2,y:y2,button:'left',clickCount:1});
 };

 // 1. Page 1: Brand, zero emojis, MIDI import, timeline middle-cut, dual-track chords
 assert.equal(await js('document.body.dataset.page'),'1');
 assert.equal((await txt('.brand b')).replace(/\s+/g,''),'星布谷地音乐地砖编排编辑器');
 assert.equal(await js('document.querySelector(".brand img").naturalWidth'),64);
 assert.equal(await js('!!document.querySelector("footer")'),false);
 await shot('page1-default');

 const doc=await rpc('DOM.getDocument'),fileNode=await rpc('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#file'});
 const midiPath=join(tmp,'demo.mid');
 await writeFile(midiPath,makeMidiFile());
 await rpc('DOM.setFileInputFiles',{files:[midiPath],nodeId:fileNode.nodeId});
 for(let i=0;i<40 && !(await txt('#score-name')).includes('demo.mid');i++)await nap(40);
 // Serial progressive UX: before clicking "转为简谱", lower jianpu editor stage MUST remain hidden!
 assert.equal(await js('document.querySelector("#jianpu-stage").hidden'),true,'未转换前应隐藏下方简谱编辑区');
 assert.equal(await js('document.querySelector("#pending-convert-banner").hidden'),false);
 // Test timeline zoom & fine start nudge controls, then reset to 1x full view for range cut
 await click('#tl-focus-start');
 assert.equal(await txt('#tl-zoom-val'),'8×');
 await click('#nudge-start-fwd');
 assert.equal(await js('Number(document.querySelector("#trim-start").value)'),0.05);
 await click('#nudge-start-back');
 assert.equal(await js('Number(document.querySelector("#trim-start").value)'),0);
 await click('#tl-zoom-fit');
 assert.equal(await txt('#tl-zoom-val'),'1×');
 // Drag middle selection on #timeline [1.0s .. 1.5s out of 4.5s] and cut middle noise note!
 const tlBox=await js('(()=>{const r=document.querySelector("#timeline").getBoundingClientRect();return {x:r.x,y:r.y+r.height*0.6,w:r.width,h:r.height}})()');
 const xA=tlBox.x+16+(1.0/4.5)*(tlBox.w-32),xB=tlBox.x+16+(1.5/4.5)*(tlBox.w-32);
 await drag(xA,tlBox.y,xB,tlBox.y);
 assert.equal(await js('document.querySelector("#cut-sel").disabled'),false);
 await click('#cut-sel');
 // Still in Stage 1 until user clicks convert!
 assert.equal(await js('document.querySelector("#jianpu-stage").hidden'),true);
 // Test OpenNBS-style piano-roll single-note drag repair + undo before converting!
 await click('[data-tl-tool="note"]');await nap(50);
 assert.equal(await js('document.querySelector("#tl-note-bar").hidden'),false);
 const firstNotePt=await js(`(()=>{
   const el=document.querySelector("#timeline"),r=el.getBoundingClientRect();
   const [nx,ny]=(el.dataset.firstNote||'60,80').split(',').map(Number);
   return {x:r.x+nx,y:r.y+ny};
 })()`);
 await drag(firstNotePt.x,firstNotePt.y,firstNotePt.x,firstNotePt.y-32);
 assert.equal(await js('document.querySelector("#tl-undo-note").disabled'),false);
 await shot('page1-serial-pianoroll');
 await click('#tl-undo-note');
 await click('[data-tl-tool="range"]');await nap(30);
 assert.equal(await js(q('#conv-grid')+'.value'),'source');
 // Click "转为简谱" -> reveals lower jianpu stage!
 await fill('#conv-grid','0.5');await click('#convert-btn');
 assert.equal(await js('document.querySelector("#jianpu-stage").hidden'),false,'点击转为简谱后应展开简谱编辑区');
 assert.equal((await js('document.querySelector("#score").value')).trim(),'1 2 3 5 | 6 5 3 2');

 // Auto-chord dual track
 await click('#auto-chord');
 const chordStr=await js('document.querySelector("#accompaniment").value');
 assert.match(chordStr,/\|/);
 assert.match(await txt('#score-count'),/^11 音 · 8 拍 · 3 双音步$/);
 await click('#voice-texture [data-texture="solo"]');
 assert.match(await txt('#score-count'),/^8 音 · 8 拍$/);
 await click('#voice-texture [data-texture="full"]');
 assert.match(await txt('#score-count'),/^16 音 · 8 拍 · 8 双音步$/);
 // Rearrange already-converted dual-track song on timeline: cut bar 2 [2.0s .. 4.0s] -> 1 bar (4 beats), then undo!
 const tlBox2=await js('(()=>{const r=document.querySelector("#timeline").getBoundingClientRect();return {x:r.x,y:r.y+r.height*0.65,w:r.width}})()');
 const cutX0=tlBox2.x+16+(2.0/4.0)*(tlBox2.w-32),cutX1=tlBox2.x+16+(4.0/4.0)*(tlBox2.w-32);
 await drag(cutX0,tlBox2.y,cutX1,tlBox2.y);
 await shot('page1-selection-floating');
 await click('#cut-sel');
 assert.match(await txt('#score-count'),/4 拍/);
 assert.equal(await js('document.querySelector("#undo-clip").disabled'),false);
 await click('#undo-clip');
 assert.match(await txt('#score-count'),/8 拍/);
 await shot('page1-chords');
 console.log('✓ 第 1 页：MIDI 导入、时间轴框选切除中间段、转简谱与双轨自动配和弦');

 // 2. Page 2: Auto-plan immediately generates complete 2D route on imported song & strategies
 const compactReady=async()=>{for(let i=0;i<240;i++){if(await js('!document.querySelector("#compact-overview").hidden && !!document.querySelector("#compact-overview .compact-values") && !document.querySelector("#status").textContent.includes("正在")'))return;await nap(35)}throw Error('省砖路线未完成')};
 await page(2);
 assert.equal(await js('document.body.dataset.page'),'2');
 assert.equal(await js('document.querySelector("#edit").hidden'),true,'自动规划模式下不应混入画笔按钮');
 await compactReady();
 assert.match(await txt('#status'),/16 \/ 16/);
 for(const pol of ['balanced','reuse','wide','shared']){
   await click('[data-policy="'+pol+'"]');await compactReady();
   assert.match(await txt('#status'),/16 \/ 16/);
 }
 // Test McMusicMaker-style interactive route skeleton waypoint dragging + auto-retiling + HiGHS MILP optimization
 await click('#skeleton');
 assert.equal(await js('document.querySelector("#skeleton-tools").hidden'),false);
 await click('#skel-seed-s');
 assert.match(await txt('#status'),/16 \/ 16/);
 const beforeNode=await js('document.querySelector("#map").dataset.node1');
 assert.ok(beforeNode,'skeleton mode exposes corner node handle');
 const [nx,ny]=beforeNode.split(',').map(Number);
 const mapBox=await js('(()=>{const r=document.querySelector("#map").getBoundingClientRect();return {x:r.x,y:r.y}})()');
 await drag(mapBox.x+nx,mapBox.y+ny,mapBox.x+nx+36,mapBox.y+ny);
 const afterNode=await js('document.querySelector("#map").dataset.node1');
 assert.notEqual(afterNode,beforeNode,'dragging corner waypoint moves orthogonal spine');
 assert.match(await txt('#status'),/16 \/ 16/);
 await click('#skel-milp');
 for(let i=0;i<80&&(await js('document.querySelector("#skel-milp").disabled'));i++)await nap(25);
 assert.match(await txt('#hint'),/HiGHS 整数精排完成/);
 assert.match(await txt('#status'),/16 \/ 16/);
 await shot('page2-skeleton');
 await click('#compact');await compactReady();
 await shot('page2-auto-custom-song');

 await sample('harmony-reuse');await page(2);await compactReady();
 assert.match(await txt('#compact-overview'),/16 → 6 块/);
 await shot('page2-strategy');

 // Calibrated walking gait (1.43 bricks/s = 5.72 cells/s) vs running gait (4.85 bricks/s = 19.4 cells/s)
 // and CLANNAD Dango Daikazoku multi-ring cyclic loop reuse
 await sample('dango-daikazoku');await page(2);await compactReady();
 assert.equal(await js('Number(document.querySelector("#speed").value)'),5.72);
 assert.equal(await js('document.querySelector("#gait-walk").classList.contains("active")'),true);
 assert.match(await txt('#speed-bricks'),/走路 · 1\.43 砖\/秒/);
 assert.match(await txt('#status'),/116 \/ 116 · 58 砖/);
 assert.match(await txt('#compact-overview'),/多环循环绕圈/);
 assert.match(await txt('#compact-overview'),/116 → 58 块/);
 await click('#gait-run');await compactReady();
 assert.equal(await js('Number(document.querySelector("#speed").value)'),19.4);
 assert.equal(await js('document.querySelector("#gait-run").classList.contains("active")'),true);
 assert.match(await txt('#speed-bricks'),/跑步 · 4\.85 砖\/秒/);
 assert.match(await txt('#status'),/116 \/ 116/);
 assert.match(await txt('#compact-overview'),/拐弯零(踩砖|双音)/);
 await click('#gait-walk');await compactReady();
 assert.match(await txt('#status'),/116 \/ 116 · 58 砖/);
 assert.match(await txt('#grid-lock-note'),/锁拍 85\.8 BPM：八分音符 = 半砖/);
 // Twinkle (97 BPM) switched to walking locks to 85.8 BPM and plays with zero onset error; back to running restores 97.
 await sample('twinkle');await page(2);await compactReady();
 await click('#gait-walk');await compactReady();
 assert.equal(await js('Number(document.querySelector("#bpm").value)'),85.8);
 assert.match(await txt('#grid-lock-note'),/原 97 BPM/);
 assert.match(await txt('#compact-overview'),/最大偏差 0 ms/);
 await click('#gait-run');await compactReady();
 assert.equal(await js('Number(document.querySelector("#bpm").value)'),97);
 await click('#gait-walk');await compactReady();
 await click('#grid-lock');await compactReady();
 assert.equal(await js('Number(document.querySelector("#bpm").value)'),97);
 assert.match(await txt('#grid-lock-note'),/未锁拍/);
 await click('#grid-lock');await compactReady();
 await click('#gait-run');await compactReady();
 await sample('dango-daikazoku');await page(2);await compactReady();
 await shot('page2-dango-walk');
 console.log('✓ 走路方案 (1.43 砖/秒) / 跑步方案 (4.85 砖/秒) 切换与《团子大家族》多环循环绕圈复用验证通过');

 // Region paint uses whole brick cells, including negative coordinates.
 await sample('straight');await page(1);await fill('#score','1 2 1');await page(2);await click('#custom');await nap(90);
 assert.equal(await js('document.querySelector("#edit").hidden'),false);
 const geo=()=>js('(()=>{const r=document.querySelector("#map").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,k:Number(document.querySelector("#map-scale").dataset.k)}})()');
 let g=await geo();const d=g.k*4,ax=g.x-2*d,ay=g.y;
 await rpc('Input.dispatchMouseEvent',{type:'mouseMoved',x:ax,y:ay});
 assert.equal(await js(q('#map')+'.dataset.hoverCell'),'-2,0');
 await drag(ax,ay,ax+4*d,ay);assert.match(await txt('#area-count'),/5 格/);
 await click('#fork-auto');await drag(g.x,ay,g.x,ay);assert.match(await txt('#area-count'),/4 格/);
 await click('#p2-undo');assert.match(await txt('#area-count'),/5 格/);
 await click('#p2-undo');assert.match(await txt('#area-count'),/0 格/);
 await click('#p2-draw');{const gd=await geo(),dd=gd.k*4;await drag(gd.x-1.5*dd,gd.y+0.5*dd,gd.x+2.5*dd,gd.y+0.5*dd)}
 assert.match(await txt('#area-count'),/5 格/);
 // Box select: a 3×3 drag adds 6 new cells over the existing row (3 overlap); one undo removes the whole box.
 await click('#p2-box');assert.equal(await js('document.querySelector("#p2-box").classList.contains("active")'),true);
 {
   const before=Number((await txt('#area-count')).match(/\d+/)[0]);
   const gb=await geo(),db=gb.k*4;
   // Cell centres: from cell (+1,+1) to (-1,-1) relative to the map centre = a 3×3 box.
   await drag(gb.x+1.5*db,gb.y+1.5*db,gb.x-0.5*db,gb.y-0.5*db);
   const after=Number((await txt('#area-count')).match(/\d+/)[0]);
   assert.ok(after>before&&after<=before+9,'box select adds up to 9 cells: '+before+' -> '+after);
   assert.equal(await js(q('#map')+'.dataset.boxSize'),undefined);
   await click('#p2-undo');assert.equal(Number((await txt('#area-count')).match(/\d+/)[0]),before,'one undo removes the whole box');
 }
 await click('#done');await compactReady();
 assert.match(await txt('#status'),/3 \/ 3 · 2 砖/);
 assert.match(await txt('#compact-overview'),/0 → 1 次/);
 await page(3);await report('tiles');await click('[data-id="1"]');await fill('#ty','10');await click('#tile-form button');assert.match(await txt('#tile-error'),/已涂区域/);await click('#close');
 await page(2);await click('#straight');
 const waitText=async(s,re)=>{for(let i=0;i<200;i++){if(re.test(await js(q(s)+'?.textContent ?? ""')))return;await nap(25)}throw Error('未出现 '+re+' in '+s)};
 await waitText('#status',/未找到/);assert.equal(await js(q('#sim')+'.disabled && '+q('#export-json')+'.disabled'),true);
 await click('#compact');await compactReady();assert.match(await txt('#area-count'),/5 格/);
 await fill('#speed','33');await waitText('#status',/未找到/);
 await fill('#speed','19.4');await compactReady();assert.match(await txt('#status'),/3 \/ 3/);
 await shot('page2-painted-strip');
 await click('#release-area');assert.equal(await js(q('#custom-tools')+'.hidden'),true);
 console.log('✓ 整砖悬停与连续涂选、擦除、按笔撤销；单行折返复用、换速重排、直线限界与越界拒绝');

 // 3. Page 3: Simulation playback, 1-brick coordinates, octave synth, tile micro-tuning
 await sample('straight');await page(3);
 assert.equal(await js('document.body.dataset.page'),'3');
 await report('tiles');
 assert.deepEqual((await rows()).map(r=>r[2]),['(0.5, 0)','(3, 0)','(5.5, 0)']);
 assert.deepEqual((await rows()).map(r=>r[3]),['(2, 0)','(12, 0)','(22, 0)']);

 const starts=()=>js('window.__starts'),resetStarts=()=>js('window.__starts=[]');
 for(let k=0;k<8;k++){
   await resetStarts();await click('[data-pitch="'+k+'"]');for(let i=0;i<100&&!(await starts()).length;i++)await nap(35);
   const [n]=await starts();assert.ok(n);assert.ok(n.samples>0);assert.equal(n.rate,1);
 }
 const clip=await js('('+renderAndMeasure.toString()+')()');
 const expected=[60,62,64,65,67,69,71,72];
 clip.hz.forEach((f,i)=>assert.ok(Math.abs(1200*Math.log2(f/(440*2**((expected[i]-69)/12))))<15));

 await click('[data-id="2"]');await fill('#tx','13');await click('#tile-form button');assert.match(await txt('#tile-error'),/半砖/);
 await fill('#tx','2');await click('#tile-form button');assert.match(await txt('#tile-error'),/重叠/);
 await fill('#tx','16');await click('#tile-form button');assert.match(await txt('#status'),/1 漏音 · 1 误触/);
 await click('#undo');assert.match(await txt('#status'),/3 \/ 3/);

 // Drag tile directly on Page 3 canvas
 await nap(80);g=await geo();
 await drag(g.x-1*g.k,g.y+3,g.x-1*g.k,g.y+3+6*g.k);assert.match(await txt('#status'),/1 漏音/);await click('#undo');
 await shot('page3-preview');
 console.log('✓ 第 3 页：模拟发声、八度试音、点击与拖拽微调地砖及施工表');

 // Reopen shareable whole-song plans, verify the scheduled sample count
 // and exercise the actual public export (no network and no download dialog).
 for(const [bpm,step,n] of [[90,1,657],[73,.5,839]]){
   await rpc('Page.navigate',{url:url+'/?example=summer&page=3&fit=strict&convert=dual&duet=arpeggio&step='+step+'&bpm='+bpm});
   await waitText('#status',new RegExp(n+' / '+n));assert.equal(await js(q('#bpm')+'.valueAsNumber'),bpm);
   await resetStarts();await click('#sim');for(let i=0;i<80&&(await starts()).length!==n;i++)await nap(20);
   assert.equal((await starts()).length,n);await click('#sim');
   const out=await js(`(async()=>{let blob;const create=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
     try{URL.createObjectURL=b=>(blob=b,create.call(URL,b));HTMLAnchorElement.prototype.click=()=>{};document.querySelector('#export-json').click();
       return JSON.parse(await blob.text())}finally{URL.createObjectURL=create;HTMLAnchorElement.prototype.click=click}})()`);
   assert.equal(out.solverStatus,'feasible');assert.equal(out.physicsVersion,3);assert.equal(out.check.triggers,n);assert.equal(out.check.missing+out.check.extra+out.check.split,0);
   assert.ok(out.onsets.every(n=>n.tile!==null));assert.equal(out.voiceConversion.type,'dual');
   if(process.env.FOOTPRINT_PLANS_DIR)await writeFile(join(process.env.FOOTPRINT_PLANS_DIR,'菊次郎的夏天-'+bpm+'BPM-双轨试编-v3.json'),JSON.stringify(out)+'\n');
 }
 await rpc('Page.navigate',{url:url+'/?example=summer&page=3&fit=strict&convert=dual&duet=arpeggio&step=0.5'});
 await waitText('#report',/第 24 小节.*两侧砖位已占满/);assert.equal(await js(q('#sim')+'.disabled'),true);
 console.log('✓ 4×4 压板：两份整曲双轨方案均通过浏览器试听与施工导出，直线过密处显示小节并禁用跑砖');
 await rpc('Page.navigate',{url:url+'/?example=seam&page=3'});
 await waitText('#status',/2 \/ 2/);await resetStarts();await click('#sim');await waitText('#plate-state',/T01、T02/);
 assert.equal((await starts()).length,2);assert.equal(new Set((await starts()).map(e=>e.time)).size,1);
 if(process.env.FOOTPRINT_SCREEN_DIR){
   const clip=await js('(()=>{const r=document.querySelector("#map").getBoundingClientRect();return {x:r.x+scrollX+r.width/2-165,y:r.y+scrollY+r.height/2-143,width:415,height:290,scale:1}})()');
   const {data}=await rpc('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:true});
   await writeFile(join(process.env.FOOTPRINT_SCREEN_DIR,'2×2身位-沿缝双音.png'),Buffer.from(data,'base64'));
 }
 // Read a real grand staff: top and bottom do not share an onset grid.
 await sample('mozart-k545');await page(1);await compactReady();
 assert.match(await txt('#piano-detail'),/上谱表 7 音，下谱表 16 音/);
 assert.match(await txt('#status'),/漏音/);assert.equal(await js(q('#hear-tiles')+'.disabled'),true);
 for(const [id,count] of [['hear-upper',7],['hear-lower',16],['hear-both',23]]){
   await js('window.__osc=[]');await click('#'+id);
   for(let i=0;i<60&&(await js('window.__osc.length'))!==count;i++)await nap(25);
   const osc=await js('window.__osc');assert.equal(osc.length,count);
   if(id==='hear-lower')assert.ok(Math.abs(osc[1].t-osc[0].t-30/132)<1e-5);
   await click('#'+id);
 }
 await click('#piano-tempo');await compactReady();assert.match(await txt('#status'),/23 \/ 23/);
 await resetStarts();await click('#hear-tiles');
 for(let i=0;i<60&&(await starts()).length!==23;i++)await nap(25);
 assert.equal((await starts()).length,23);assert.equal(new Set((await starts()).map(n=>n.time)).size,17);await click('#hear-tiles');
 // Dual-staff pianoDoc timeline ripple-cut + rearrange + undo check
 const pTl=await js('(()=>{const r=document.querySelector("#timeline").getBoundingClientRect();return {x:r.x,y:r.y+r.height*0.65,w:r.width}})()');
 await drag(pTl.x+16+0.5*(pTl.w-32),pTl.y,pTl.x+16+0.98*(pTl.w-32),pTl.y);
 await click('#cut-sel');await compactReady();
 assert.match(await txt('#status'),/12 \/ 12|11 \/ 11|13 \/ 13/);
 await click('#undo-clip');await compactReady();
 assert.match(await txt('#status'),/23 \/ 23/);
 const written=await js(`(async()=>{const {parsePianoXml,pianoSlice}=await import('/src/piano-score.js');const {mozartXML}=await import('/src/mozart-opening.js');const d=parsePianoXml(mozartXML),f=pianoSlice(d,5,5);
 return {bpm:d.bpm,lower:f.source.filter(n=>n.hand===1).map(n=>[n.beat,n.midi]),chord:f.notes.filter(n=>n.beat===3).length}})()`);
 assert.equal(written.bpm,132);assert.deepEqual(written.lower,[[0,65],[3,53],[3,60]]);assert.equal(written.chord,3);
 assert.match(await txt('#piano-detail'),/当前原谱试听为 72.8 BPM/);
 await click('#piano-tempo');assert.match(await txt('#piano-detail'),/当前原谱试听为 132 BPM/);
 if(process.env.PIANO_AUDIO_DIR)for(const k of ['score','tiles']){
   const wav=await js('('+renderPianoPreview.toString()+')('+JSON.stringify(k)+')');
   await writeFile(join(process.env.PIANO_AUDIO_DIR,'K545-'+k+'.wav'),Buffer.from(wav,'base64'));
 }
 const sourceFile=join(tmp,'test.musicxml');
 const {mozartXML}=await import('../src/mozart-opening.js');await writeFile(sourceFile,mozartXML);
 const currentRoot=await rpc('DOM.getDocument'),input=await rpc('DOM.querySelector',{nodeId:currentRoot.root.nodeId,selector:'#file'});
 const archive=join(tmp,'test.mxl');await mkdir(join(tmp,'META-INF'));await writeFile(join(tmp,'META-INF','container.xml'),'<container><rootfiles><rootfile full-path="test.musicxml"/></rootfiles></container>');execFileSync('zip',['-q',archive,'test.musicxml','META-INF/container.xml'],{cwd:tmp,env});
 for(const file of [sourceFile,archive]){
   await rpc('DOM.setFileInputFiles',{files:[file],nodeId:input.nodeId});await waitText('#piano-credit',file===archive?/test\.mxl$/:/test\.musicxml$/);
   assert.equal(await js(q('#piano-from')+'.valueAsNumber'),1);assert.equal(await js(q('#piano-to')+'.valueAsNumber'),5);
   assert.match(await txt('#piano-detail'),/整份已载入/);
 }
 await fill('#piano-from','5');await fill('#piano-to','5');await click('#piano-range');
 assert.match(await txt('#piano-detail'),/下谱表 3 音/);
 console.log('✓ 原谱双谱表读取、交错与同时起音、全音区分轨试听、真实跑砖回放和 XML / MXL 导入');
 // Full song hand-balanced reuse check across pages
 await click('#examples');assert.equal(await js('[...document.querySelectorAll("[data-ex] .ex-title")].filter(b=>b.textContent.includes("春日影")).length'),1);
 await click('[data-ex="twinkle"]');await page(2);await compactReady();
 assert.match(await txt('#status'),/42 \/ 42/);assert.match(await txt('#compact-overview'),/42 → 28 块/);
 await page(3);await resetStarts();await click('#sim');for(let i=0;i<80&&(await starts()).length<42;i++)await nap(30);assert.equal((await starts()).length,42);await click('#sim');
 await click('#open-review');await click('#take-1');assert.match(await txt('#review-rows'),/10.826/);
 await click('#open-full');for(let i=0;i<100&&await js('document.querySelector("#full-panel").hidden');i++)await nap(30);
 assert.match(await txt('#score-name'),/春日影/);
 console.log('✓ 小星星全曲模拟试听、春日影曲库去重及原片入口');
 await rpc('Page.navigate',{url:url+'/?example=twinkle&page=2&area=91x1'});
 await waitText('#area-count',/91 格/);await compactReady();
 assert.match(await txt('#status'),/42 \/ 42/);assert.match(await txt('#compact-overview'),/42 → 24 块/);
 await rpc('Page.navigate',{url:url+'/?example=haruhikage-hand&page=2'});
 await compactReady();
 assert.match(await txt('#status'),/672 \/ 672/);
 assert.match(await txt('#assumptions'),/人物占 2×2.*4×4 地砖/);
 assert.equal(await js('!!document.querySelector("#width,#edge")'),false);
 assert.match(await txt('#compact-overview'),/672 → 590 块/);
 assert.match(await txt('#compact-overview'),/0 → 6 次/);
 await page(3);await shot('page3-full-song');
 await resetStarts();await click('#sim');for(let i=0;i<80&&(await starts()).length<672;i++)await nap(30);
 const sounding=await starts();assert.equal(sounding.length,672);assert.equal(new Set(sounding.map(n=>n.time)).size,555);await click('#sim');
 console.log('✓ 全曲 672 音手跑复用方案在三页流程下完整运行');

 await sample('two-laps-exit');await page(3);await report('path');assert.equal((await rows()).length,8);assert.match((await rows()).at(-1).join(' '),/W/);
 assert.match(await txt('#status'),/9 \/ 9/);
 console.log('✓ 现有预览的两圈出口示例保留八段长按');
 // Confirm live pressure state follows complete contacts, including simultaneous holds.
 await sample('pressure-duet');await page(3);await report('plates');
 assert.match(await txt('#status'),/9 \/ 9 · 3 砖/);assert.equal((await rows()).length,9);
 assert.match((await rows()).at(-1).join(' '),/终点仍按下/);
 await resetStarts();await click('#sim');await waitText('#plate-state',/T02、T03/);
 assert.equal((await starts()).length,9);assert.equal(new Set((await starts()).map(n=>n.time)).size,6);
 await waitText('#plate-state',/^按下 T03$/);await click('#sim');assert.equal(await js(q('#plate-state')+'.hidden'),true);
 const chooseDuet=async(id,sel='#duet-mode')=>js('(()=>{const el='+q(sel)+';el.value='+JSON.stringify(id)+';el.dispatchEvent(new Event("change",{bubbles:true}))})()');
 await page(1);await chooseDuet('echo');await waitText('#duet-check',/跑砖/);await chooseDuet('source');await waitText('#status',/9 \/ 9 · 3 砖/);
 await page(3);await report('path');assert.equal((await rows()).length,5);
 await sample('twinkle');await page(1);
 for(const [id,count] of [['thirds',84],['arpeggio',126],['octave',48],['echo',84],['alternate',84],['mixed',105],['source',42]]){
   await chooseDuet(id);await waitText('#duet-check',new RegExp('跑砖 '+count+'/'+count));
   assert.equal(await js(q('#preview-duet-mode')+'.value'),id);
   if(id==='echo'){
     await resetStarts();await click('#duet-solo');for(let i=0;i<60&&(await starts()).length!==42;i++)await nap(25);
     assert.equal((await starts()).length,42);await click('#duet-solo');
   }
   if(id==='mixed')assert.match(await txt('#duet-sections'),/延迟回声/);
 }
 await rpc('Page.navigate',{url:url+'/?example=twinkle&page=3&duet=echo&delay=1'});
 await waitText('#duet-check',/跑砖/);
 assert.equal(await js(q('#preview-duet-mode')+'.value'),'echo');assert.equal(await js(q('#duet-delay')+'.value'),'1');
 await chooseDuet('source','#preview-duet-mode');await waitText('#duet-check',/跑砖 42\/42/);
 await sample('mozart-k545');await page(1);await compactReady();
 await click('#piano-tempo');await compactReady();
 const writtenLower=await js(q('#accompaniment')+'.value');
 await chooseDuet('octave');await waitText('#duet-check',/跑砖/);await chooseDuet('source');
 assert.equal(await js(q('#accompaniment')+'.value'),writtenLower);assert.match(await txt('#status'),/23 \/ 23/);
 if(process.env.DUET_AUDIO_DIR)for(const k of ['pressure','twinkle-echo']){
   const wav=await js('('+renderPianoPreview.toString()+')('+JSON.stringify(k)+')');
   await writeFile(join(process.env.DUET_AUDIO_DIR,k+'.wav'),Buffer.from(wav,'base64'));
 }
 console.log('✓ 七种双轨编排、真实音砖试听、原谱恢复、两砖独立压住与释放、施工记录');
 // Each newly requested card must load two original parts, never a guessed backing.
 await rpc('Page.navigate',{url:url+'/?library=1&page=1'});
 await waitText('#library-results',/River Flows in You/);
 assert.equal(await js('document.querySelectorAll("[data-ex=river]").length'),1);
 await fill('#library-query','三轮学');
 assert.deepEqual(await js('Array.from(document.querySelectorAll("#library-results [data-ex]"),b=>b.dataset.ex)'),['tooi-sora','kioku']);
 await fill('#library-query','lusic');
 assert.deepEqual(await js('Array.from(document.querySelectorAll("#library-results [data-ex]"),b=>b.dataset.ex)'),['luvsic']);
 await fill('#library-query','雨的印记');assert.equal(await js('document.querySelectorAll("#library-results [data-ex]").length'),1);
 await click('[data-ex="kiss"]');await page(1);
 const nativeCases=[['canon',112,160,252,40],['elise',146,123,null,34],['minuet',65,37,99,22],['laputa',43,39,null,41],['summer',80,80,144,36],['mariage',80,68,null,16],['childhood',71,50,111,53],['wind',34,53,84,50],['river',52,36,87,32],['kiss',43,43,83,34],['tori-no-uta',70,63,129,37],['tooi-sora',70,22,82,16],['kioku',45,59,98,33],['juebieshu',64,69,130,62],['luvsic',59,95,143,34]];
 for(const [id,upper,lower,hits,practiceHits] of nativeCases){
   await sample(id);await waitText('#piano-detail',new RegExp('上谱表 '+upper+' 音，下谱表 '+lower+' 音'));
   if(hits!==null)await compactReady();
   const canBuild=hits!==null&&!['canon','summer','childhood','wind','river','kiss','tori-no-uta','tooi-sora','kioku','juebieshu','luvsic'].includes(id);
   assert.equal(await js(q('#duet-mode')+'.value'),'source');assert.equal(await js(q('#hear-tiles')+'.disabled'),!canBuild,id);
   if(id==='summer'){
     assert.equal(await js(q('#bpm')+'.valueAsNumber'),90);
     assert.match(await txt('#placement-precision'),/已匹配音的最大起音偏差/);
     assert.match(await txt('#status'),/漏音/);
     await page(3);await click('#focus-spacing');assert.match(await txt('#hint'),/ΔX -?\d+、ΔY -?\d+ 小格/);
     if(process.env.GLOBAL_PRECISION_DIR){
       const clip=await js('(()=>{const r=document.querySelector("#stage").getBoundingClientRect(),h=document.querySelector("#hint").getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:Math.max(r.height,h.bottom-r.y+4),scale:1}})()');
       const {data}=await rpc('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:true});
       await writeFile(join(process.env.GLOBAL_PRECISION_DIR,'菊次郎的夏天-实际错位.png'),Buffer.from(data,'base64'));
     }
     await page(1);
   }
   for(const [button,count] of [['hear-upper',upper],['hear-lower',lower],['hear-both',upper+lower]]){
     await js('window.__osc=[]');await click('#'+button);
     for(let i=0;i<50&&(await js('window.__osc.length'))!==count;i++)await nap(20);
     assert.equal(await js('window.__osc.length'),count,id+' '+button);await click('#'+button);
   }
   if(canBuild){
     await resetStarts();await click('#hear-tiles');for(let i=0;i<50&&(await starts()).length!==hits;i++)await nap(20);
     assert.equal((await starts()).length,hits,id);await click('#hear-tiles');
   }
   await click('#piano-practice');await compactReady();assert.equal(await js(q('#hear-tiles')+'.disabled'),false,id);
   await resetStarts();await click('#hear-tiles');for(let i=0;i<50&&(await starts()).length!==practiceHits;i++)await nap(20);
   assert.equal((await starts()).length,practiceHits,id);await click('#hear-tiles');
   await click('#piano-long');assert.match(await txt('#piano-detail'),new RegExp('上谱表 '+upper+' 音，下谱表 '+lower+' 音'));
 }
 await sample('elise');assert.equal(await js(q('#piano-from')+'.valueAsNumber'),0);await fill('#piano-from','0');await fill('#piano-to','2');await click('#piano-range');
 assert.equal(await js(q('#hear-both')+'.disabled'),false);assert.equal(await js(q('#hear-tiles')+'.disabled'),true);
 console.log('✓ 十五首双手谱分轨试听、练习段跑砖、过密原谱拒绝误报、异名去重及半音原谱保留');
 await sample('offset-t');await page(3);await report('events');
 assert.match((await rows())[2].at(-1),/2 小格 \/ 103\.1 ms/);
 await report('path');assert.equal((await rows()).length,1);assert.match((await rows())[0].join(' '),/W/);
 await report('tiles');assert.deepEqual((await rows()).map(r=>r[3]),['(-2, 2)','(-4, -2)','(0, -4)']);
 await click('#sim');await waitText('#plate-state',/T02、T03/);
 if(process.env.OFFSET_PREVIEW_DIR){
   const clip=await js('(()=>{const r=document.querySelector("#stage").getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()');
   const {data}=await rpc('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:true});await writeFile(join(process.env.OFFSET_PREVIEW_DIR,'错位T字-自动布局.png'),Buffer.from(data,'base64'));
 }
 console.log('✓ 图二由求解器自动摆位，W 直跑产生 4 格、2 格错位起音及两砖按压');
 // Verify every available local edition in its full-file flow, independent
 // of the old excerpt fixtures. The server assets have independently recorded checksums.
 await page(1);
 const assets=await js("(async()=>await(await fetch('/scores/whole/manifest.json')).json())()");
 assert.deepEqual(Object.keys(assets).sort(),['canon','childhood','elise','juebieshu','kioku','kiss','laputa','luvsic','mariage','minuet','mozart-k545','river','summer','tooi-sora','tori-no-uta','wind']);
 for(const [id,a] of Object.entries(assets)){
   await sample(id,true);await waitText('#piano-detail',/整份已载入/);
   assert.ok(await js(q('#piano-to')+'.valueAsNumber')>=a.measures,id);
   assert.equal(await js(q('#piano-from')+'.valueAsNumber'),1);
   assert.equal(await js(q('#hear-upper')+'.disabled || '+q('#hear-lower')+'.disabled'),false,id);
   assert.ok((await txt('#piano-credit')).includes(a.edition),id);
 }
 await sample('summer',true);assert.equal(await js(q('#piano-to')+'.valueAsNumber'),54);
 assert.match(await txt('#piano-detail'),/1238 个原谱音/);
 await click('#convert-solo');assert.match(await txt('#voice-method'),/不重叠的单音旋律/);
 assert.ok((await js(q('#voice-lead')+'.value.length'))>200);assert.equal(await js(q('#voice-second-wrap')+'.hidden'),true);
 await click('#voice-listen');await nap(60);await click('#voice-listen');
 await click('#convert-dual');assert.ok((await js(q('#voice-second')+'.value.length'))>100);
 await click('#convert-restore');assert.equal(await js(q('#voice-result')+'.hidden'),true);
 assert.match(await txt('#piano-detail'),/1238 个原谱音/);
 // A long, all-white-key imported score can be planned as one continuous
 // construction. Check content deduplication, reload and both conversions.
 const note=(step,oct,staff,d=2)=>'<note><pitch><step>'+step+'</step><octave>'+oct+'</octave></pitch><duration>'+d+'</duration><voice>'+staff+'</voice><staff>'+staff+'</staff></note>';
 const longXml='<score-partwise><work><work-title>持续回归</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">'+
   Array.from({length:170},(_,i)=>'<measure number="'+(i+1)+'">'+(!i?'<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves></attributes><sound tempo="97"/>':'')+
   ['C','D','E','G'].map(p=>note(p,5,1)).join('')+'<backup><duration>8</duration></backup><forward><duration>1</duration></forward>'+note('A',3,2,2)+'</measure>').join('')+'</part></score-partwise>';
 const fLong=join(tmp,'整首回归.musicxml');await writeFile(fLong,longXml);
 const dt=await rpc('DOM.getDocument'),wholeInput=await rpc('DOM.querySelector',{nodeId:dt.root.nodeId,selector:'#whole-file'});
 await rpc('DOM.setFileInputFiles',{files:[fLong],nodeId:wholeInput.nodeId});await waitText('#piano-detail',/170 小节 \/ 850 个原谱音/);
 await waitText('#status',/850 \/ 850/);assert.match(await txt('#fit-summary'),/突出主旋律·轻伴奏：保留主旋律 680 音＋低位轻伴奏 170 音/);
 assert.match(await txt('#score-count'),/170 双音步/);
 await click('#piano-texture [data-texture="solo"]');await waitText('#status',/680 \/ 680/);
 assert.match(await txt('#fit-summary'),/纯主旋律：保留单线条主旋律 680 音/);
 await click('#piano-texture [data-texture="full"]');
 await waitText('#status',/850 \/ 850/);assert.doesNotMatch(await txt('#score-count'),/双音步/);
 const localUrl=await js('location.href');assert.match(localUrl,/example=local-/);assert.match(localUrl,/texture=full/);
 await rpc('Page.navigate',{url:localUrl});await waitText('#piano-detail',/170 小节 \/ 850 个原谱音/);await waitText('#status',/850 \/ 850/);
 await fill('#piano-from','169');await fill('#piano-to','170');await click('#piano-range');await click('#convert-solo');
 assert.match(await txt('#voice-method'),/主旋律 8 音，伴奏 0 音/);await click('#convert-dual');assert.equal(await js(q('#voice-second-wrap')+'.hidden'),false);
 assert.ok((await js(q('#voice-second')+'.value')).length);await click('#voice-save');await waitText('#score-name',/双轨/);
 await rpc('Page.navigate',{url:await js('location.href')});await waitText('#piano-detail',/整份已载入/);assert.match(await txt('#score-name'),/双轨/);
 await rpc('Page.navigate',{url:url+'/'});
 await waitText('#status',/触发 \d+ \/ \d+/);
 // Verify Left Collapsible Project & Complete Examples Drawer + Right Collapsible Network Search & One-Click Import Drawer
 await click('#left-drawer-toggle');
 assert.equal(await js('document.querySelector("#left-project-drawer").dataset.open'),'true');
 await click('#left-tab-examples');
 // Non-music synthetic demos must NOT exist in the UI example cards, and all built-in cards must be complete works
 assert.equal(await js('document.querySelectorAll("[data-ex=straight],[data-ex=valley],[data-ex=offset-t],[data-ex=loop-reuse],[data-ex=harmony-reuse]").length'),0);
 assert.ok((await js('document.querySelectorAll("#library-results [data-ex]").length'))>=21);
 await click('#left-drawer-close');
 assert.equal(await js('document.querySelector("#left-project-drawer").dataset.open'),'false');

 // Save current project into Recent Projects, switch song, and restore saved project from Left Drawer
 await sample('dango-daikazoku');await page(2);await compactReady();
 await click('#open-projects');
 assert.equal(await js('document.querySelector("#left-project-drawer").dataset.open'),'true');
 await fill('#project-name-input','我的团子走路工程');
 await click('#save-project');
 for(let i=0;i<40&&!(await txt('#recent-projects-list')).includes('我的团子走路工程');i++)await nap(25);
 assert.match(await txt('#recent-projects-list'),/58 砖/);
 await click('#left-drawer-close');

 const desktop=env.TILE_DESKTOP==='1';
 assert.equal(await js('!!document.querySelector(\'meta[name="tile-desktop"]\')'),desktop);
 if(desktop){
 // Open Right Network Hot Song Search Drawer, filter for 星露谷, and click One-Click Import & Generate
 await click('#right-drawer-toggle');
 assert.equal(await js('document.querySelector("#right-search-drawer").dataset.open'),'true');
 for(let i=0;i<80&&!(await js('document.querySelectorAll("#net-search-results .net-song-card").length>0'));i++)await nap(30);
 assert.match(await txt('#net-search-status'),/份曲谱/);
 await click('#net-next');
 for(let i=0;i<100&&!(await txt('#net-page')).includes('第 2 /');i++)await nap(30);
 assert.match(await txt('#net-page'),/第 2 \//);
 await click('[data-search-mode="file"]');
 assert.equal(await js('document.querySelector("#audio-panel").hidden'),false);
 assert.match(await txt('#audio-chain'),/SheetSage2 扒谱.*YuE2.*SheetSage2 回扒 → 钢琴独奏$/);
 assert.equal(await js('document.querySelector("#audio-gait-label").hidden'),true);
 assert.equal(await js('document.querySelector("#audio-preset,#audio-prompt,#audio-style")'),null);
 await click('[data-search-mode="score"]');
 await fill('#net-search-input','星露谷');
 await js('document.querySelector("#net-search-form").requestSubmit()');
 for(let i=0;i<400&&!(await txt('#net-search-results')).includes('星露谷春之牧场');i++)await nap(30);
 assert.match(await txt('#net-search-results'),/星露谷春之牧场/);
 await click('#net-search-results [data-net-idx="0"]');
 for(let i=0;i<160&&!(await js('document.body.dataset.page==="2" && document.querySelector("#score-name")?.textContent?.includes("星露谷春之牧场")'));i++)await nap(35);
 await compactReady();
 assert.equal(await js('document.querySelector("#right-search-drawer").dataset.open'),'false','一键导入后自动收起右侧搜索面板展示地形图');
 assert.match(await txt('#status'),/触发 \d+ \/ \d+/);

 }else{
   assert.equal(await js('document.querySelector("#right-drawer-toggle,#open-net-search,#open-sheetsage,#import-audio,[data-models]")'),null);
   assert.equal(await js('document.querySelector("#transpose-mode").value'),'browser');
   await sample('twinkle');await page(2);await compactReady();
 }
 // Reopen the saved project from the left drawer on either edition.
 await click('#open-projects');
 if(desktop)assert.match(await txt('#recent-projects-list'),/星露谷春之牧场/);
 assert.match(await txt('#recent-projects-list'),/我的团子走路工程/);
 const dangoProjId=await js('[...document.querySelectorAll("[data-open-proj]")].find(b=>b.textContent.includes("我的团子走路工程"))?.dataset.openProj');
 assert.ok(dangoProjId);
 await click('[data-open-proj="'+dangoProjId+'"]');
 await compactReady();
 assert.equal(await js('Number(document.querySelector("#speed").value)'),5.72);
 assert.match(await txt('#status'),/116 \/ 116 · 58 砖/);
 console.log('✓ 工程保存、近期工程与完整示例通过'+(desktop?'，桌面搜歌导入通过':'，网页版无网络搜歌和模型入口'));

 await rpc('Page.navigate',{url:localUrl});await waitText('#piano-detail',/850 个原谱音/);await click('#examples');
 assert.equal(await js('document.querySelectorAll('+JSON.stringify('[data-ex="'+new URL(localUrl).searchParams.get('example')+'"]')+').length'),1);await click('#left-drawer-close');
 await sample('straight');await page(1);await click('#convert-dual');
 assert.match(await txt('#voice-method'),/主旋律 3 音，伴奏 6 音/);assert.equal(await js(q('#voice-lead')+'.value'),'1 2 3');
 assert.ok(await js(q('#voice-second')+'.value.length>0'));await click('#voice-listen');await nap(50);await click('#voice-listen');
 await click('#convert-solo');assert.equal(await js(q('#voice-second-wrap')+'.hidden'),true);await click('#convert-restore');
 console.log('✓ 所有整曲文件校验、850 音整首跑砖、本机曲库刷新恢复、双改单、单配双和另存版本');
 // Real browser Web Worker execution of Space-Time A* + HiGHS WASM MILP + ALNS
 const loopJob=JSON.parse(await readFile(new URL('../fixtures/loop-region.json',import.meta.url),'utf8'));
 const workerRes=await js(`new Promise((resolve,reject)=>{
   const w=new Worker(new URL('/src/compact-worker.js',location.href),{type:'module'});
   w.onmessage=e=>{w.terminate();resolve({solverStatus:e.data.solverStatus,tiles:e.data.stats?.tiles,turns:e.data.stats?.turns,optimal:e.data.pipeline?.highsStatuses?.OPTIMAL||0,repairs:e.data.pipeline?.repairs})};
   w.onerror=err=>{w.terminate();reject(new Error(err.message||'worker failed'))};
   w.postMessage({type:'region-job',job:${JSON.stringify(loopJob)},solverOptions:{iterations:5,seed:42}});
 })`);
 assert.equal(workerRes.solverStatus,'feasible');
 assert.equal(workerRes.tiles,5);
 assert.equal(workerRes.turns,7);
 assert.ok(workerRes.optimal>0);
 assert.equal(workerRes.repairs,5);
 console.log('✓ 浏览器 Web Worker 内置时空 A* + HiGHS WASM 整数规划 + ALNS 全闭环验证通过');
 // Mobile responsive check across all 3 pages
 await rpc('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 for(const p of [1,2,3]){
   await page(p);await nap(120);
   assert.ok(await js('document.documentElement.scrollWidth<=innerWidth'),'第 '+p+' 页手机宽度横向溢出');
 }
 await page(1);await shot('mobile-p1');
 assert.deepEqual(errors,[]);
 console.log('✓ 三页手机端均无横向溢出，无未捕获异常');
 }
} catch(e){fail=true;console.error(e)} finally{
 for(const proc of [chrome,server])if(proc?.pid&&proc.exitCode===null){const exited=once(proc,'exit').catch(()=>{});proc.kill('SIGTERM');await Promise.race([exited,nap(1200)]);if(proc.exitCode===null && !proc.signalCode)proc.kill('SIGKILL')}
 await rm(tmp,{recursive:true,force:true,maxRetries:4,retryDelay:100});if(fail)process.exitCode=1;
}
