// Run in the regression browser. Render the same Web Audio voices used on the page.
export async function renderAndMeasure(){
 const {scheduleTiles,octaveSequence}=await import('/src/sound.js');
 const fs=48000,ctx=new OfflineAudioContext(1,Math.ceil(fs*(octaveSequence.at(-1).time+1)),fs);
 const samples=await Promise.all(['C4','D4','E4','F4'].map(async n=>ctx.decodeAudioData(await (await fetch('/assets/tile-'+n+'.wav')).arrayBuffer())));
 const gain=ctx.createGain();gain.gain.value=.94;gain.connect(ctx.destination);
 scheduleTiles(ctx,gain,samples,octaveSequence,0);
 const data=(await ctx.startRendering()).getChannelData(0);
 // Estimate the main spectral peak from 55–205 ms into each strike. Restrict the
 // search to the fundamental region and use a Hann window to reduce leakage.
 const hz=octaveSequence.map(n=>{
   const offset=Math.round((n.time+.055)*fs),size=1800;
   const w=Float64Array.from({length:size},(_,i)=>data[offset+i*4]*(.5-.5*Math.cos(2*Math.PI*i/(size-1))));
   let max=0,best=0;for(let f=220;f<=570;f+=.5){
     const angle=2*Math.PI*f/(fs/4),c=2*Math.cos(angle);let a=0,b=0;
     for(const x of w){const y=x+c*a-b;b=a;a=y}
     const power=a*a+b*b-c*a*b;if(power>max){max=power;best=f}
   }
   return best;
 });
 const bytes=new Uint8Array(44+2*data.length),v=new DataView(bytes.buffer);
 const txt=(i,s)=>bytes.set(new TextEncoder().encode(s),i);
 txt(0,'RIFF');v.setUint32(4,bytes.length-8,true);txt(8,'WAVEfmt ');v.setUint32(16,16,true);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,fs,true);v.setUint32(28,fs*2,true);
 v.setUint16(32,2,true);v.setUint16(34,16,true);txt(36,'data');v.setUint32(40,bytes.length-44,true);
 for(let i=0;i<data.length;i++)v.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,data[i]))*32767),true);
 let binary='';for(let i=0;i<bytes.length;i+=16000)binary+=String.fromCharCode(...bytes.subarray(i,i+16000));
 return {hz,wav:btoa(binary)};
}
