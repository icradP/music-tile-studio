// Run in the application's browser. Writes the same synthesized and geometry-
// triggered performance as the two audition buttons, without recording the OS.
export async function renderPianoPreview(kind){
 const {parsePianoXml,pianoSlice,referenceEvents}=await import('/src/piano-score.js');
 const {mozartXML}=await import('/src/mozart-opening.js');
 const {defaults,arrange,straightPath,parseScore,segments,simulate,targets,compare}=await import('/src/model.js');
 const {scheduleReference,scheduleTiles}=await import('/src/sound.js');
 const {resolveExample}=await import('/src/examples.js');
 const cfg={...defaults};let s,plan,seconds;
 if(kind==='pressure'){
   const e=resolveExample('pressure-duet');cfg.bpm=e.bpm;
   const {buildDualTrack}=await import('/src/chord-track.js');s=buildDualTrack(parseScore(e.text),e.accompaniment);
   const events=simulate(e.tiles,segments(e.path),cfg);plan={events,report:compare(targets(s,cfg),events)};
 }else if(kind==='twinkle-echo'){
   const e=resolveExample('twinkle');cfg.bpm=e.bpm;
   const melody=parseScore(e.text),{arrangeDuet}=await import('/src/duet.js'),{autoPlanRoute}=await import('/src/auto-route.js');
   s=arrangeDuet(melody,melody,'echo',{delay:.5}).score;plan=autoPlanRoute(s,cfg,{strategy:'balanced'}).plan;
   seconds=8*60/cfg.bpm;
 }else{
   cfg.bpm=resolveExample('mozart-k545').practiceBpm;s=pianoSlice(parsePianoXml(mozartXML),1,2);
   plan=arrange(s,straightPath(s,cfg),cfg);
 }
 if(plan.report.missing.length||plan.report.split.length||plan.report.extra.length)throw Error('音轨校验失败');
 seconds??=s.beats*60/cfg.bpm;
 const sr=44100,ctx=new OfflineAudioContext(1,Math.ceil(sr*seconds),sr),gain=ctx.createGain();
 gain.gain.value=.94;gain.connect(ctx.destination);
 if(kind!=='score'){
   const samples=await Promise.all(['C4','D4','E4','F4'].map(async n=>ctx.decodeAudioData(await (await fetch('/assets/tile-'+n+'.wav')).arrayBuffer())));
   scheduleTiles(ctx,gain,samples,plan.events.filter(e=>e.time<seconds),0);
 }else scheduleReference(ctx,gain,referenceEvents(s,cfg.bpm),0);
 const data=(await ctx.startRendering()).getChannelData(0),bytes=new Uint8Array(44+2*data.length),v=new DataView(bytes.buffer);
 const text=(i,str)=>bytes.set(new TextEncoder().encode(str),i);
 text(0,'RIFF');v.setUint32(4,bytes.length-8,true);text(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,bytes.length-44,true);
 for(let i=0;i<data.length;i++)v.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,data[i]))*32767),true);
 let raw='';for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(raw);
}
