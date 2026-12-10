import assert from 'node:assert/strict';
export async function auditScoreFit({rpc,js,url,nap}){
 const assets=await js("(async()=>await (await fetch('/scores/whole/manifest.json')).json())()");
 const rows=[];
 for(const id of Object.keys(assets)){
   await rpc('Page.navigate',{url:url+'/?example='+id+'&texture=full&page=1'});
   let state;
   for(let i=0;i<550;i++){
     state=await js("(()=>({ready:document.querySelector('#piano-detail')?.textContent.includes('整份已载入'),status:document.querySelector('#status')?.textContent,fit:document.querySelector('#score-fit')?.value,play:document.querySelector('#hear-tiles')?.disabled===false,summary:document.querySelector('#fit-summary')?.textContent,err:document.querySelector('#errors')?.textContent}))()");
     if(state.ready&&state.play&&state.status?.includes('触发 '))break;await nap(40);
   }
   assert.equal(state.fit,'playable');assert.ok(state.ready&&state.play&&state.status.includes('触发 '),id+' '+JSON.stringify(state));
   const row=await js(`(async()=>{
     let blob;const create=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
     try{URL.createObjectURL=b=>(blob=b,create.call(URL,b));HTMLAnchorElement.prototype.click=()=>{};document.querySelector('#export-json').click()}finally{URL.createObjectURL=create;HTMLAnchorElement.prototype.click=click}
     const out=JSON.parse(await blob.text()),asset=${JSON.stringify(assets[id])},bytes=await (await fetch('/scores/whole/'+asset.file)).arrayBuffer();
     const {parseMidiBuffer}=await import('/src/song-import.js'),{readPianoFile,pianoSlice}=await import('/src/piano-score.js'),{performedDocument}=await import('/src/performed-score.js');
     const doc=performedDocument(asset.file.endsWith('.mid')?parseMidiBuffer(bytes,{whole:true}).pianoDocument:await readPianoFile(new File([bytes],asset.file)));
     const raw=pianoSlice(doc).source,items=out.onsets.flatMap(n=>n.written),key=(staff,midi,b,l)=>[staff,midi,Math.round(b*1e6),Math.round(l*1e6)].join('/');
     const expected=raw.map(n=>key(n.hand+1,n.midi,n.beat,n.length)).sort(),actual=items.map(n=>key(n.staff,n.midi,n.beat,n.length)).sort();
     return {id:${JSON.stringify(id)},measures:doc.measures.length,original:raw.length,targets:out.check.targets,missing:out.check.missing,extra:out.check.extra,split:out.check.split,checked:out.check.controlsReplayed,feasible:out.solverStatus,halfBrickAligned:out.tiles.every(t=>t.x%2===0&&t.y%2===0),coverage:expected.length===actual.length&&expected.every((n,i)=>n===actual[i]),...out.adaptation}
   })()`);
   assert.ok(row.halfBrickAligned&&row.coverage&&row.checked&&row.feasible==='feasible'&&row.missing+row.extra+row.split===0,JSON.stringify(row));
   rows.push(row);console.log('✓ '+id+' '+row.measures+' 小节，原谱 '+row.original+' 音，'+row.targets+' 次踩踏，移调 '+row.shift+'，替换 '+row.replaced+' 音，拆奏 '+row.splitChords+' 组，放慢 '+(row.slowerBars||0)+' 小节');
 }
 await rpc('Page.navigate',{url:url+'/?example=summer&fit=transpose&page=1'});
 for(let i=0;i<250&&!await js("document.querySelector('#score-fit')?.value==='transpose'&&document.querySelector('#errors')?.textContent.includes('黑键')");i++)await nap(30);
 assert.equal(await js("document.querySelector('#score-fit').value"),'transpose');
 assert.equal(await js("document.querySelector('#hear-tiles').disabled"),true);
 assert.equal(await js("document.querySelector('#hear-both').disabled"),false);
 await js("(()=>{const s=document.querySelector('#score-key');s.value='-4';s.dispatchEvent(new Event('change'))})()");
 assert.match(await js("document.querySelector('#fit-summary').textContent"),/降4 半音/);
 await js("(()=>{const s=document.querySelector('#score-fit');s.value='playable';s.dispatchEvent(new Event('change'))})()");
 for(let i=0;i<250&&await js("document.querySelector('#hear-tiles').disabled");i++)await nap(30);
 assert.equal(await js("document.querySelector('#hear-tiles').disabled"),false);
 assert.match(await js("location.search"),/key=-4/);
 console.log('✓ 自动适配、只移调与手动降调可切换，原谱始终可试听');
 // Verify default melody-first guard, live Page 1 C4-C5 strip/text/audition sync, 2D reuse, and phrase mode
 await rpc('Page.navigate',{url:url+'/?example=juebieshu&page=1'});
 for(let i=0;i<300&&!await js("document.querySelector('#piano-detail')?.textContent.includes('整份已载入')&&document.querySelector('#hear-tiles')?.disabled===false&&document.querySelector('#status')?.textContent.includes('352 / 352')");i++)await nap(35);
 assert.match(await js("document.querySelector('#fit-summary').textContent"),/突出主旋律·轻伴奏/);
 assert.match(await js("document.querySelector('#fit-summary').textContent"),/支点折八度/);
 const jueStatus=await js("document.querySelector('#status').textContent");
 assert.match(jueStatus,/352 \/ 352 · (\d+) 砖/);
 const jueBricks=Number(/352 \/ 352 · (\d+) 砖/.exec(jueStatus)[1]);
 assert.ok(jueBricks<352,'整曲默认二维复用应少于一对一直线 352 砖，实际 '+jueBricks);
 assert.equal(await js("document.querySelector('#music-box-panel').hidden"),false);
 assert.match(await js("document.querySelector('#music-box-heading').textContent"),/主旋律护航纸带/);
 const mfAcc=await js("document.querySelector('#accompaniment').value");
 // Verify #play-clip plays adapted C4-C5 tile samples rather than untouched 5-octave oscillators
 await js("window.__starts=[];window.__osc=[]");
 await js("document.querySelector('#play-clip').click()");
 for(let i=0;i<60&&!(await js("window.__starts.length"));i++)await nap(25);
 assert.ok((await js("window.__starts.length"))>0,'试听选段应播放改编后的八音地砖采样');
 assert.equal(await js("window.__osc.length"),0,'试听选段不应回退到五八度原谱振荡器');
 await js("document.querySelector('#play-clip').click()");
 await js("document.querySelector('#piano-texture [data-texture=\"harmony-dp\"]').click()");
 for(let i=0;i<300&&!await js("document.querySelector('#music-box-panel')?.hidden===false&&document.querySelector('#hear-tiles')?.disabled===false&&document.querySelector('#fit-summary')?.textContent.includes('和声增强')");i++)await nap(35);
 assert.match(await js("document.querySelector('#music-box-meta').textContent"),/重配和弦音/);
 assert.notEqual(await js("document.querySelector('#accompaniment').value"),mfAcc,'切换和声增强应实时更新伴奏轨显示');
 assert.match(await js("location.search"),/texture=harmony-dp/);
 await js("document.querySelector('#piano-texture [data-texture=\"music-box\"]').click()");
 for(let i=0;i<300&&!await js("document.querySelector('#music-box-panel')?.hidden===false&&document.querySelector('#hear-tiles')?.disabled===false&&document.querySelector('#fit-summary')?.textContent.includes('八音盒编曲')");i++)await nap(35);
 assert.equal(await js("document.querySelector('#music-box-panel').hidden"),false);
 assert.match(await js("document.querySelector('#music-box-meta').textContent"),/错位拨音/);
 assert.match(await js("location.search"),/texture=music-box/);
 await js("document.querySelector('#piano-texture [data-texture=\"solo\"]').click()");
 for(let i=0;i<250&&!await js("document.querySelector('#status')?.textContent.includes('335 / 335')");i++)await nap(30);
 assert.equal(await js("document.querySelector('#music-box-panel').hidden"),false);
 assert.match(await js("document.querySelector('#music-box-heading').textContent"),/纯主旋律纸带/);
 assert.match(await js("document.querySelector('#accompaniment').value"),/已静默/);
 assert.match(await js("document.querySelector('#fit-summary').textContent"),/纯主旋律/);
 assert.match(await js("location.search"),/texture=solo/);
 await js("document.querySelector('#piano-texture [data-texture=\"full\"]').click()");
 for(let i=0;i<300&&!await js("document.querySelector('#status')?.textContent.includes('587 / 587')");i++)await nap(35);
 assert.match(await js("location.search"),/texture=full/);
 await rpc('Page.navigate',{url:url+'/?example=summer&fit=phrase&page=1'});
 for(let i=0;i<300&&!await js("document.querySelector('#piano-detail')?.textContent.includes('整份已载入')&&document.querySelector('#hear-tiles')?.disabled===false&&document.querySelector('#status')?.textContent.includes('乐句动态换挡')");i++)await nap(35);
 assert.match(await js("document.querySelector('#fit-summary').textContent"),/乐句动态换挡/);
 console.log('✓ 默认突出主旋律·轻伴奏防越顶、维特比支点折八度与乐句动态换挡验证通过');
 const demos=await js("(async()=>{const m=await import('/src/examples.js');return [...m.examples.filter(e=>!e.pianoDocument&&!e.pianoExample),...m.recordingTakes].map(e=>e.id)})()");
 for(const id of demos){
   await rpc('Page.navigate',{url:url+'/?example='+id+'&page=3'});let status='';
   for(let i=0;i<350;i++){status=await js("document.querySelector('#status')?.textContent||''");
     if(/触发 (\d+) \/ \1(?:\s|$)/.test(status)&&!await js("document.querySelector('#sim').disabled"))break;await nap(35)}
   assert.match(status,/触发 (\d+) \/ \1(?:\s|$)/,id+' '+status);
   assert.ok(!status.includes('误触')&&!status.includes('漏音')&&!status.includes('缺砖'),id);
   console.log('✓ '+id+' '+status);
 }
 return rows;
}
