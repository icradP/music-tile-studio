import {tileMidi,pitches} from './model.js';
const names=pitches.slice(0,4).map(p=>p[1]),bases=tileMidi.slice(0,4);
export const octaveSequence=tileMidi.map((_,pitch)=>({time:pitch*.52,pitch}));
let ctx,bus,frame=0,timer=0,generation=0,pending,voices=new Set();
export function stop(){
 generation++;cancelAnimationFrame(frame);clearTimeout(timer);
 if(bus){bus.disconnect();bus=null}
 for(const s of voices){try{s.stop()}catch{}}
 voices.clear();
}
export function sampleFor(midi){
 if(!tileMidi.includes(midi))throw new RangeError('地砖只能播放 C4 至 C5 的八个白键音。');
 const i=bases.reduce((best,n,j)=>Math.abs(n-midi)<Math.abs(bases[best]-midi)?j:best,0);
 return {i,rate:2**((midi-bases[i])/12)};
}
function bank(){
 return pending??=Promise.all(names.map(async n=>{
   const res=await fetch(new URL('../assets/tile-'+n+'.wav',import.meta.url));if(!res.ok)throw Error('采样读取失败');
   return ctx.decodeAudioData(await res.arrayBuffer());
 })).catch(e=>{pending=null;throw e});
}
export async function play(sequence,duration,update,ended,reference=false){
 stop();const token=generation;ctx??=new AudioContext();
 const [,samples]=await Promise.all([ctx.resume(),reference?null:bank()]);if(generation!==token)return;
 bus=ctx.createGain();bus.gain.value=.94;bus.connect(ctx.destination);
 const start=ctx.currentTime+.075;
 const stream=sequence.length>900,ordered=stream?[...sequence].sort((a,b)=>a.time-b.time):sequence;
 let cursor=0;
 function schedule(){
   if(token!==generation)return;
   const limit=stream?ctx.currentTime-start+3:Infinity;
   let end=cursor;while(end<ordered.length&&ordered[end].time<=limit)end++;
   if(end>cursor){
     const batch=ordered.slice(cursor,end);cursor=end;
     for(const s of (reference?scheduleReference(ctx,bus,batch,start):scheduleTiles(ctx,bus,samples,batch,start))){
       voices.add(s);s.onended=()=>{s.disconnect();voices.delete(s)};
     }
   }
   if(cursor<ordered.length)timer=setTimeout(schedule,200);
 }
 schedule();
 function tick(){if(token!==generation)return;const t=Math.max(0,ctx.currentTime-start);update(Math.min(duration,t));if(t>=duration){ended();return}frame=requestAnimationFrame(tick)}
 tick();
}

/** Both the live instrument and the reference recording play these exact tile voices. */
export function scheduleTiles(context,output,samples,sequence,start){
 const playback=sequence.map(({pitch,time})=>({...sampleFor(tileMidi[pitch]),time}));
 return playback.map(({i,rate,time})=>{
   const s=context.createBufferSource();s.buffer=samples[i];s.playbackRate.value=rate;
   s.connect(output);s.start(start+time);return s;
 });
}

export async function decodeAudio(arrayBuffer){
 ctx??=new AudioContext();
 return ctx.decodeAudioData(arrayBuffer.slice(0));
}

export async function playAudioSlices(audioBuffer,slices,trimStart,trimEnd,update,ended){
 stop();const token=generation;ctx??=new AudioContext();
 await ctx.resume();if(generation!==token)return;
 bus=ctx.createGain();bus.gain.value=.92;bus.connect(ctx.destination);
 const start=ctx.currentTime+.05;
 let cursor=0,scheduled=0;
 for(const [s0,s1] of slices){
   const segLen=s1-s0,segStart=cursor,segEnd=cursor+segLen;
   cursor=segEnd;
   const lo=Math.max(segStart,trimStart),hi=Math.min(segEnd,trimEnd);
   if(hi<=lo+.005)continue;
   const src=ctx.createBufferSource();src.buffer=audioBuffer;
   src.connect(bus);
   src.start(start+scheduled,s0+(lo-segStart),hi-lo);
   voices.add(src);src.onended=()=>{src.disconnect();voices.delete(src)};
   scheduled+=hi-lo;
 }
 const total=Math.max(.05,scheduled);
 function tick(){
   if(token!==generation)return;
   const t=Math.max(0,ctx.currentTime-start);
   update?.(Math.min(total,t));
   if(t>=total){ended?.();return}
   frame=requestAnimationFrame(tick);
 }
 tick();
}

// A quiet synthesized piano reference can use every written MIDI pitch. Tile
// playback stays on its own eight-key sample bank and retains natural decay.
export function scheduleReference(context,output,events,start){
 const wave=context.createPeriodicWave(new Float32Array(8),Float32Array.from([0,1,.35,.22,.10,.075,.045,.025]));
 return events.map(e=>{
   const t=start+e.time,held=Math.max(.025,e.duration),release=t+held,osc=context.createOscillator(),gain=context.createGain();
   osc.setPeriodicWave(wave);osc.frequency.value=440*2**((e.midi-69)/12);
   const peak=e.hand===1?.105:.15,natural=d=>peak*(.35*Math.exp(-d*3)+.65*Math.exp(-d*.85));
   gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(peak,t+.008);
   if(held>.16)gain.gain.exponentialRampToValueAtTime(natural(.15),t+.15);
   gain.gain.exponentialRampToValueAtTime(Math.max(.0002,natural(held)),release);
   gain.gain.exponentialRampToValueAtTime(.0001,release+.13);
   osc.connect(gain);gain.connect(output);osc.start(t);osc.stop(release+.145);
   osc.addEventListener('ended',()=>gain.disconnect(),{once:true});return osc;
 });
}
