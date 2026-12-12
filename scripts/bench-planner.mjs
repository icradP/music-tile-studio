// Usage: node scripts/bench-planner.mjs [--baseline previous-checkout] [--runs 3] [--out report.json]
import {BODY_SIZE} from '../src/runner.js';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const opt=k=>{const i=process.argv.indexOf(k);return i<0?null:process.argv[i+1]};
const root=fileURLToPath(new URL('../',import.meta.url)),count=Number(opt('--runs')||3);
if(!Number.isInteger(count)||count<1||count>20)throw Error('runs 取值 1 至 20');
const raw=await readFile(resolve(root,'.local-scores/haruhikage.json'),'utf8'),sha=x=>createHash('sha256').update(x).digest('hex');
async function run(dir){
 const dirURL=pathToFileURL(resolve(dir)+'/'),use=n=>import(new URL('src/'+n+'.js',dirURL));
 const {autoPlanRoute}=await use('auto-route'),{defaults,parseScore,simulate,segments}=await use('model'),
       {prepareFull}=await use('full-score'),{buildDualTrack}=await use('chord-track');
 const score=buildDualTrack(prepareFull(JSON.parse(raw),1,136,true),'',{thirds:true}),cases=[
   ...['balanced','wide','reuse','shared'].map(strategy=>({name:'春日影全曲',strategy,score,cfg:{...defaults,bpm:72}})),
   {name:'两圈后退出',score:parseScore('0/2 1 2 3 4 | 1 2 3 4 | 5')},
   {name:'连续四分之一拍',score:parseScore("1/4 2/4 3/4 4/4 5/4 6/4 7/4 1'/4")},
   {name:'无法满足的一砖上限',score:parseScore('1 2 3'),limits:{maxTiles:1,minBars:0}}
 ];
 const rows=[];
 for(const c of cases){
   const times=[];let r;for(let i=0;i<count;i++){const t=performance.now();
     r=autoPlanRoute(c.score,c.cfg||defaults,{strategy:c.strategy||'balanced',useLimits:!!c.limits,limits:c.limits});times.push(performance.now()-t)}
   const sim=simulate(r.plan.tiles,segments(r.path),c.cfg||defaults);
   if(JSON.stringify(sim)!==JSON.stringify(r.plan.events))throw Error('独立几何回放不同');
   const {missing,extra,split}=r.plan.report,peak=Math.abs(r.handStats?.maxMs||0);
   rows.push({case:c.name,strategy:r.strategy,tiles:r.stats.tiles,turns:r.stats.turns,site:r.stats.siteArea,
     width:r.stats.siteWidth,height:r.stats.siteHeight,minRun:r.handStats?.minRun??null,targets:r.plan.goal.length,
     onsets:sim.length,missing:missing.length,extra:extra.length,split:split.length,maxMs:+peak.toFixed(3),
     feasible:r.feasible,msMedian:+times.sort((a,b)=>a-b)[Math.floor(count/2)].toFixed(1)});
 }
 return {autoRouteSHA256:sha(await readFile(new URL('src/auto-route.js',dirURL))),rows};
}
const report={physicsVersion:3,runnerSize:BODY_SIZE,defaultTriggerWidth:BODY_SIZE,node:process.version,repetitions:count,scoreSHA256:sha(raw),speed:19.4,fullSongBPM:72};
if(opt('--baseline'))report.before=await run(opt('--baseline'));
report.after=await run(root);
console.table(report.after.rows);
if(opt('--out'))await writeFile(opt('--out'),JSON.stringify(report,null,2)+'\n');
