import {transcribeAudioSamples} from './song-import.js';

// The original AudioBuffer stays available for preview and non-destructive edits.
function mixChannels(audio){
  if(audio.numberOfChannels===1)return audio.getChannelData(0).slice();
  const mono=new Float32Array(audio.length);
  for(let c=0;c<audio.numberOfChannels;c++){
    const channel=audio.getChannelData(c);
    for(let i=0;i<mono.length;i++)mono[i]+=channel[i]/audio.numberOfChannels;
  }
  return mono;
}

export async function browserMelody(audio){
  const samples=mixChannels(audio),sampleRate=audio.sampleRate;
  let clip;
  if(typeof Worker==='function'){
    let worker;
    try{
      worker=new Worker(new URL('./audio-pitch-worker.js',import.meta.url),{type:'module'});
      clip=await new Promise((resolve,reject)=>{
        worker.onmessage=event=>resolve(event.data);
        worker.onerror=worker.onmessageerror=reject;
        worker.postMessage({samples,sampleRate},[samples.buffer]);
      });
    }catch{
      // A static host may block module workers. Rebuild a transferred buffer if needed.
      clip=transcribeAudioSamples(samples.length?samples:mixChannels(audio),sampleRate);
    }finally{worker?.terminate()}
  }else clip=transcribeAudioSamples(samples,sampleRate);
  if(!clip.notes.length)throw Error('未识别到稳定的旋律，请选更清晰的独唱或单件乐器录音。');
  return clip;
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=({data:{samples,sampleRate}})=>self.postMessage(transcribeAudioSamples(samples,sampleRate));
}
