import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {defaults,simulate,compare,straightPath,arrange,segments,groupOnsets,withAccompaniment,parseScore,overlaps} from '../src/model.js';
import {prepareFull} from '../src/full-score.js';
import {planHand,handDefaults} from '../src/hand-plan.js';
import {compactPlan} from '../src/compact.js';
import {inspectionBars,sliceRoute} from '../src/route-view.js';
import {phraseIndex} from '../src/phrase-index.js';
import {constructionData} from '../src/plan-export.js';
const haruhikage=new URL('../.local-scores/haruhikage.json',import.meta.url);
const localScore={skip:!existsSync(haruhikage)&&'缺少本地曲谱 haruhikage.json'};
const cfg={...defaults,bpm:72};
const score=localScore.skip?null:withAccompaniment(prepareFull(JSON.parse(readFileSync(haruhikage)),1,136,true),'',true);
let result;
test('4×4 实体压板：全曲 672 个目标沿同一条连通路线触发，实体不重叠且和音严格同时到达',localScore,()=>{
 result=planHand(score,cfg,{...handDefaults,maxTiles:650,maxArea:150000});const {path,plan}=result;
 assert.ok(result.feasible);assert.ok(plan.tiles.length<=650&&result.handStats.siteArea<=150000);
 for(let i=1;i<path.length;i++){const a=path[i-1],b=path[i];assert.ok(Number.isInteger(b.x)&&Number.isInteger(b.y));assert.ok((a.x===b.x)!==(a.y===b.y))}
 for(let i=0;i<plan.tiles.length;i++)assert.ok(!plan.tiles.slice(i+1).some(t=>overlaps(plan.tiles[i],t)));
 const events=simulate(plan.tiles,segments(path),cfg);assert.deepEqual(events,plan.events);const r=compare(plan.goal,events);
 assert.equal(r.matched.size,672);assert.equal(r.missing.length+r.extra.length+r.split.length,0);
 for(const g of groupOnsets(plan.goal)){assert.equal(new Set(g.map(n=>r.matched.get(n.id).d)).size,1);assert.ok(Math.abs(r.matched.get(g[0].id).d-g[0].d)<=1.5+1e-7)}
});
test('4×4 实体压板：跨小节复奏的节奏、和音、时值和逐音实体砖号全部相同',localScore,()=>{
 const {plan}=result;const phrase=result.phrases[0];assert.ok(phrase.bars>=result.limits.minBars);const rows=(bar)=>plan.goal.filter(n=>n.bar>=bar&&n.bar<bar+phrase.bars).map(n=>[n.beat-(bar-1)*3,n.pitch,n.length,plan.report.matched.get(n.id).tile]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 assert.ok(rows(phrase.from).length>0);assert.deepEqual(rows(phrase.from),rows(phrase.to));
 const bars=inspectionBars(score,plan,cfg);assert.equal(bars.length,136);
 assert.equal(bars.reduce((n,b)=>n+b.visits.length,0),672);
 for(const b of bars)for(const e of b.visits)assert.ok(e.d>=b.d-1e-7&&e.d<b.until+1e-7);
 const segs=sliceRoute(plan.segs,bars[117].d,bars[117].until);
 assert.ok(Math.abs(segs.reduce((a,s)=>a+s.len,0)-(bars[117].until-bars[117].d))<1e-6);
 const out=constructionData('验证',score,cfg,result);assert.equal(out.onsets.length,672);assert.equal(out.path.length,out.segments.length+1);
});
test('通用乐句索引处理显式小节线、休止和时值，改变后半的节奏不能冒认完全复奏',()=>{
 const s=parseScore('1+3 0 2 | 4 5 | 1+3 0 2 | 4 5');let p=phraseIndex(s,groupOnsets(s.notes));assert.ok(p.runs.some(r=>r.from===1&&r.to===3&&r.bars===2));
 const alt=parseScore('1+3 0 2 | 4 5 | 1+3/2 0 2 | 4 5');assert.ok(!phraseIndex(alt,groupOnsets(alt.notes)).runs.some(r=>r.to===3&&r.bars===2));
});
test('独立自编的多小节乐句也能共享砖，改变判定后重新检查',()=>{
 const s=parseScore('1+3 2 4 2 | 1 3 4 2 | 1+3 2 4 2 | 1 3 4 2'),c={...defaults,bpm:90};
 const walking=compactPlan(s,{...c,speed:5.72,bpm:34.32});
 assert.equal(walking.shared,true);assert.ok(walking.stats.tiles<=6);
 const a=compactPlan(s,c);assert.ok(a.stats.tiles<=9);assert.equal(a.plan.report.missing.length+a.plan.report.extra.length+a.plan.report.split.length,0);
 for(const changed of [{retrigger:false},{voices:1},{width:.4,cooldown:2200}]){
   const cc={...c,...changed},p=compactPlan(s,cc),real=simulate(p.plan.tiles,segments(p.path),cc);assert.deepEqual(real,p.plan.events);
   if(changed.retrigger===false)assert.ok(!p.shared);
   if(changed.voices===1)assert.ok(p.plan.report.missing.length>0);
 }
});
