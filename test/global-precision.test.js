import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,parseScore,withAccompaniment,targets,straightPath,segments,arrange,simulate,routeLength} from '../src/model.js';
import {buildDualTrack,parseChordTrack} from '../src/chord-track.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {planPaintedArea} from '../src/area-plan.js';
import {timingAudit} from '../src/timing.js';
import {pianoSlice} from '../src/piano-score.js';
import {resolveExample} from '../src/examples.js';
import {convertClipToJianpu} from '../src/song-import.js';
import {fitIntegerRoute} from '../src/precision-layout.js';
import {constructionData} from '../src/plan-export.js';
import {usage} from '../src/compact.js';

const score=buildDualTrack(parseScore('1*3/10 2*4/5 3*13/10 4/2'),'0/10 5/2 6/2 7*7/10 1');
const expect=[0,1,3,6,11,11,18,24];
function verify(p,cfg){
 assert.deepEqual(p.events.map(e=>e.d),expect);
 assert.equal(p.report.missing.length+p.report.extra.length+p.report.split.length,0);
 assert.deepEqual(simulate(p.tiles,p.segs,cfg),p.events);
 for(const t of p.tiles)assert.ok(Number.isInteger(t.x)&&Number.isInteger(t.y));
 const a=timingAudit(p,cfg);assert.deepEqual(a.gaps,[1,2,3,5,6,7]);assert.equal(a.sameBeatGroups,1);assert.ok(a.maxMs<1e-7);
}
test('arbitrary cross-staff spacings survive straight, bends, four strategies, region, locks and export',()=>{
 assert.deepEqual(score.errors,[]);const cfg=defaults,straight=straightPath(score,cfg);
 const area=Array.from({length:15*5},(_,i)=>({x:i%15-5,y:Math.floor(i/15)-2}));
 for(const strategy of ['balanced','wide','reuse','shared']){
   const r=autoPlanRoute(score,cfg,{strategy});assert.ok(r.feasible);verify(r.plan,cfg);
 }
 verify(arrange(score,straight,cfg),cfg);
 const bent=[{x:-7,y:3},{x:8,y:3},{x:8,y:19}];
 const f=fitIntegerRoute(targets(score,cfg),segments(bent),cfg,{tolerance:0});assert.ok(f);verify(f,cfg);
 const board=planPaintedArea(score,cfg,area,{strategy:'balanced'});assert.ok(board.feasible);verify(board.plan,cfg);
 const fixed=arrange(score,bent,cfg,{lockedTiles:[f.tiles[0]]});assert.ok(fixed.feasible);verify(fixed,cfg);
 const out=constructionData('间距',score,cfg,{path:bent,plan:f,baseline:usage(f)});assert.deepEqual(out.timing.gaps,[1,2,3,5,6,7]);
 assert.equal(out.timing.parts['主轨'].count,4);assert.equal(out.timing.parts['副轨'].count,4);
});
test('Summer excerpt retains the written chord tones and refuses false three-lane geometry',()=>{
 const ex=resolveExample('summer'),cfg={...defaults,bpm:ex.bpm},s=pianoSlice(ex.pianoDocument,...ex.window);
 assert.equal(cfg.bpm,90);assert.notEqual(ex.practiceBpm,cfg.bpm);assert.ok(ex.compact);
 const r=autoPlanRoute(s,cfg,{strategy:'balanced'}),p=r.plan;
 assert.equal(p.goal.length,144);assert.equal(r.feasible,false);assert.ok(p.report.missing.length>=8);
 assert.deepEqual(simulate(p.tiles,p.segs,cfg),p.events);
 assert.equal(p.report.matched.size+p.report.missing.length,144);
 assert.equal(constructionData('原谱',s,cfg,r).solverStatus,'unverified');
});
test('manual parts accept fractional beats; fine clip conversion preserves leading and intervening rests',()=>{
 assert.deepEqual(parseScore('1/3 0/8 1+3*5/12 -/6').notes.map(n=>n.length),[1/3,5/12+1/6,5/12+1/6]);
 for(const t of ['1/0','0*-2/3','3*/2','-/8','3/NaN'])assert.ok(parseScore(t).errors.length);
 const h=parseChordTrack('C/8 G*3/8',parseScore('1'));assert.deepEqual(h.spans.map(c=>[c.beat,c.length]),[[0,.125],[.125,.375]]);
 const clip={bpm:60,duration:1,notes:[{midi:60,startSec:.125,durSec:.125},{midi:62,startSec:.3125,durSec:.25},{midi:64,startSec:.875,durSec:.125}]};
 const m=parseScore(convertClipToJianpu(clip,{grid:'source',bpm:60,transpose:0}).text);
 assert.deepEqual(m.errors,[]);assert.deepEqual(m.notes.map(n=>n.beat),[.125,.3125,.875]);assert.deepEqual(m.notes.map(n=>n.length),[.125,.25,.125]);assert.equal(m.beats,1);
});
import {arrangeDuet} from '../src/duet.js';
test('a custom fractional echo or arpeggio retains its requested offset rather than silently selecting a preset',()=>{
 const m=parseScore('1 2');
 const echo=arrangeDuet(m,m,'echo',{delay:'3/10'});assert.deepEqual(echo.backing.map(n=>n.beat),[.3,1.3]);
 const plan=arrange(echo.score,straightPath(echo.score,defaults),defaults);assert.deepEqual(plan.events.map(e=>e.d),[0,3,10,13]);
 const arp=arrangeDuet(m,m,'arpeggio',{step:'1/3'});assert.equal(arp.backing.length,6);assert.ok(Math.abs(arp.backing[5].beat-5/3)<1e-7);
 for(const delay of ['','-1','1/0'])assert.ok(arrangeDuet(m,m,'echo',{delay}).score.errors.length);
});
