import {originalStarts,relativeTimes,sourceTime,degrees} from './recording.js';
const $=id=>document.getElementById(id);
export function createReview({choose,stopAudio,highlight}){
 const video=$('film');let take=null,frame=0,wanted=0;
 function seek(t){wanted=t;if(video.readyState>=1)video.currentTime=t}
 video.onloadedmetadata=()=>{video.currentTime=wanted};
 function paint(){
  if(take===null)return;
  const t=video.currentTime,i=relativeTimes[take].findLastIndex((_,j)=>sourceTime(take,j)<=t+.001);
  $('film-time').textContent='原片 '+t.toFixed(3)+' s';
  document.querySelectorAll('#review-rows tr').forEach((r,j)=>r.classList.toggle('review-current',i===j));
  highlight(i>=0?i+1:null);
  if(!video.paused&&t>=sourceTime(take,7)+.44)video.pause();
 }
 function tick(){paint();if(!video.paused)frame=requestAnimationFrame(tick)}
 video.onseeked=paint;
 video.onplay=()=>{cancelAnimationFrame(frame);$('film-play').textContent='暂停原片';tick()};
 video.onpause=()=>{cancelAnimationFrame(frame);$('film-play').textContent='播放本遍原声'};
 video.onerror=()=>{$('film-time').textContent='原片预览加载失败，请检查本地资源。'};
 $('film-play').onclick=async()=>{
   if(!video.paused){video.pause();return}
   stopAudio();seek(originalStarts[take]-.18);
   try{await video.play()}catch{$('film-time').textContent='浏览器未能播放这段录像。'}
 };
 $('slow').onclick=()=>{video.playbackRate=video.playbackRate===1?.5:1;$('slow').setAttribute('aria-pressed',String(video.playbackRate===.5));$('slow').textContent=video.playbackRate===.5?'半速 ✓':'半速'};
 [0,1].forEach(i=>$('take-'+i).onclick=()=>choose('take'+i));
 $('open-full').onclick=()=>choose('haruhikage');$('open-review').onclick=()=>{choose('take0');$('review').scrollIntoView({block:'start'})};
 return {
  pause:()=>video.pause(),
  render(ex,plan){
   const next=ex?.take??null;$('review').hidden=next===null;
   if(next!==take){video.pause();take=next;if(take!==null){if(!video.getAttribute('src')){video.preload='auto';video.src=new URL('../assets/original-review.mp4',import.meta.url).href;video.load()}seek(originalStarts[take])}}
   if(take===null)return;
   [0,1].forEach(i=>{$('take-'+i).classList.toggle('active',i===take);$('take-'+i).setAttribute('aria-pressed',String(i===take))});
   $('review-rows').innerHTML=relativeTimes[take].map((t,i)=>{
     const e=plan.report.matched.get(i+1),ms=e?Math.round((e.time-t)*1000):null;
     return '<tr><td><button class="inline-action" data-seek="'+i+'">T0'+(i+1)+' · '+degrees[i]+'</button></td><td>'+sourceTime(take,i).toFixed(3)+' s</td><td>'+t.toFixed(3)+' s</td><td>'+(ms===null?'漏音':(ms>0?'+':'')+ms+' ms')+'</td></tr>';
   }).join('');
   $('review-rows').querySelectorAll('button').forEach(b=>b.onclick=()=>{stopAudio();video.pause();seek(sourceTime(take,+b.dataset.seek));paint()});paint();
  }
 };
}
