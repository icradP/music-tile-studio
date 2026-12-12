import {tileMidi,pitches} from './model.js';
// Approximate one walking step per key. At 0.52 s the low do masks re.
export const octaveSequence=tileMidi.map((_,pitch)=>({time:pitch*.70,pitch,duration:.64}));
// Pairs of phase-matched windows in the 48 kHz walking samples. Avoid both
// the initial strike and the recorded release. Crossfade only the loop seam.
const windows=[[6336,21384],[4800,19838],[11040,26036],[4800,19792],
               [4800,20954],[4800,27278],[4800,24817],[4800,23974]];
const loops=new WeakMap();
export function sustainLoop(buffer,pitch){
 if(loops.has(buffer))return loops.get(buffer);
 const ratio=buffer.sampleRate/48000;
 const [a,b]=windows[pitch].map(i=>Math.round(i*ratio)),n=Math.round(4800*ratio);
 for(let ch=0;ch<buffer.numberOfChannels;ch++){
   const data=buffer.getChannelData(ch);
   for(let i=0;i<n;i++){
     const blend=.5-.5*Math.cos(Math.PI*i/(n-1));
     data[b+i]+=blend*(data[a+i]-data[b+i]);
   }
 }
 const loop={loop:true,loopStart:(a+n)/buffer.sampleRate,loopEnd:(b+n)/buffer.sampleRate};
 loops.set(buffer,loop);
 return loop;
}

// Carry already-depressed tiles across a selection boundary without striking
// them again. Preserve an occupied endpoint until the preview actually ends.
export function tileWindow(events,from,until){
 const result=[];
 for(const e of events){
   const end=e.endInside?until:Math.min(until,e.time+(e.duration??.4));
   const start=Math.max(e.time,from);
   if(end-start>1e-7)result.push({...e,time:start-from,duration:end-start,offset:start-e.time});
 }
 return result;
}
const releaseSeconds=.09;
let ctx,bus,frame=0,timer=0,generation=0,pending,voices=new Set(),toggleStand;
export function standStill(){return toggleStand?.()??false}
export function stop(){
 toggleStand=null;
 generation++;cancelAnimationFrame(frame);clearTimeout(timer);
 if(bus){bus.disconnect();bus=null}
 for(const s of voices){try{s.stop()}catch{}}
 voices.clear();
}
export function sampleFor(midi){
 const i=tileMidi.indexOf(midi);
 if(i<0)throw new RangeError('地砖只能播放 C4 至 C5 的八个白键音。');
 return {i,rate:1};
}
export function loadTileSamples(context){
 return Promise.all(pitches.map(async ([,n])=>{
   const res=await fetch(new URL('../assets/tile-'+n+'.wav',import.meta.url));if(!res.ok)throw Error('采样读取失败');
   return context.decodeAudioData(await res.arrayBuffer());
 }));
}
function bank(){
 return pending??=loadTileSamples(ctx).catch(e=>{pending=null;throw e});
}
export async function play(sequence,duration,update,ended,reference=false,canStand=false){
 stop();const token=generation;ctx??=new AudioContext();
 const [,samples]=await Promise.all([ctx.resume(),reference?null:bank()]);if(generation!==token)return;
 bus=ctx.createGain();bus.gain.value=.94;bus.connect(ctx.destination);
 let start=ctx.currentTime+.075,pausedAt=null;
 const live=canStand?new Map():null;
 const stream=sequence.length>900,ordered=stream?[...sequence].sort((a,b)=>a.time-b.time):sequence;
 let cursor=0;
 function schedule(){
   if(token!==generation||pausedAt!==null)return;
   const now=ctx.currentTime;
   // Live voices reach zero on the audio clock. Defer only their cleanup so
   // the gain envelope can still be held indefinitely before the tile exits.
   if(live)for(const [s,v] of live)if(now>=v.until){
     s.stop();live.delete(s);
   }
   const limit=stream?now-start+3:Infinity;
   let end=cursor;while(end<ordered.length&&ordered[end].time<=limit)end++;
   if(end>cursor){
     const batch=ordered.slice(cursor,end);cursor=end;
     for(const s of (reference?scheduleReference(ctx,bus,batch,start):scheduleTiles(ctx,bus,samples,batch,start,live))){
       voices.add(s);s.onended=()=>{s.disconnect();voices.delete(s)};
     }
   }
   if(cursor<ordered.length||live?.size)timer=setTimeout(schedule,200);
 }
 if(live)toggleStand=()=>{
   const now=ctx.currentTime;
   if(pausedAt===null){
     if(now<=start||now>=start+duration)return false;
     pausedAt=now-start;clearTimeout(timer);cancelAnimationFrame(frame);
     for(const [s,v] of live){
       if(v.event.time>=pausedAt){s.stop();live.delete(s)}
       else if(v.event.time+v.event.duration>pausedAt)v.hold(now);
       else{s.stop(Math.max(now,v.until));live.delete(s)}
     }
     // Future strikes were cancelled. Resume from the first unplayed one.
     while(cursor>0&&ordered[cursor-1].time>=pausedAt)cursor--;
     update?.(pausedAt);
     return true;
   }
   start=now-pausedAt;
   for(const v of live.values())v.resume(start,pausedAt);
   pausedAt=null;schedule();tick();return false;
 };
 schedule();
 const finish=duration+(reference?0:releaseSeconds);
 function tick(){
   if(token!==generation||pausedAt!==null)return;
   const t=Math.max(0,ctx.currentTime-start);
   update?.(Math.min(duration,t));
   if(t>=finish){toggleStand=null;ended?.();return}
   frame=requestAnimationFrame(tick);
 }
 tick();
}

// One attack per continuous contact, even when a turn crosses the tile center.
// The gain node is independent for each tile so a chord can release in parts.
function tileVoice(context,output,samples,i,at,offset=0){
 const s=context.createBufferSource(),amp=context.createGain();
 s.buffer=samples[i];
 Object.assign(s,sustainLoop(s.buffer,i));
 s.playbackRate.value=1;
 s.connect(amp);amp.connect(output);
 if(offset>0){
   amp.gain.setValueAtTime(0,at);
   amp.gain.linearRampToValueAtTime(1,at+.008);
   if(offset>=s.loopEnd)offset=s.loopStart+(offset-s.loopStart)%(s.loopEnd-s.loopStart);
 }
 s.start(at,offset);
 function release(when,fade=0,live=false){
   const end=Math.max(at+.012,when);
   amp.gain.setValueAtTime(1,Math.max(at+.008,end-fade));
   amp.gain.linearRampToValueAtTime(0,end+releaseSeconds);
   if(!live)s.stop(end+releaseSeconds);
   return end+releaseSeconds;
 }
 function hold(now){
   amp.gain.cancelAndHoldAtTime(now);
   amp.gain.linearRampToValueAtTime(1,now+.012);
 }
 return {source:s,release,hold};
}

export function scheduleTiles(context,output,samples,sequence,start,live=null){
 const playback=sequence.map(e=>({...e,...sampleFor(tileMidi[e.pitch])}));
 return playback.map(event=>{
   const {i,time,duration=.4,offset,tile}=event;
   const at=start+time,voice=tileVoice(context,output,samples,i,at,offset);
   // Running and walking both soften as the player moves off the tile.
   const fade=tile!=null?Math.min(.34,duration*.4):0;
   const until=voice.release(at+duration,fade,!!live);
   if(live)live.set(voice.source,{
     event,hold:voice.hold,until,
     resume(origin,t){
       const left=time+duration-t;
       if(left<.03)voice.hold(origin+t);
       this.until=voice.release(origin+time+duration,Math.min(fade,left*.4),true);
     }
   });
   return voice.source;
 });
}

// Return a release handle immediately. A short tap during the first decode
// still produces a single attack, and a stale decode cannot start a new note.
export function holdTile(pitch,onError){
 const {i}=sampleFor(tileMidi[pitch]);
 ctx??=new AudioContext();
 const token=generation;
 let voice,released=false,at;
 Promise.all([ctx.resume(),bank()]).then(([,samples])=>{
   if(token!==generation)return;
   if(!bus){bus=ctx.createGain();bus.gain.value=.94;bus.connect(ctx.destination)}
   at=ctx.currentTime;
   voice=tileVoice(ctx,bus,samples,i,at);
   const s=voice.source;
   voices.add(s);s.onended=()=>{s.disconnect();voices.delete(s)};
   if(released)voice.release(at+.10);
 }).catch(err=>{if(token===generation)onError(err)});
 return ()=>{
   if(released)return;
   released=true;
   if(voice&&token===generation)voice.release(Math.max(at+.10,ctx.currentTime));
 };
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
