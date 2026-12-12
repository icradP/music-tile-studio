import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {defaults as cfg,isAlignedTile,withAccompaniment,simulate,segments,overlaps} from '../src/model.js';
import {autoPlanRoute} from '../src/auto-route.js';
import {pianoRepertoire} from '../src/library-scores.js';
import {pianoSlice} from '../src/piano-score.js';
import {chooseTileKey,fitTileTiming} from '../src/score-fit.js';
import {prepareFull} from '../src/full-score.js';

function verifyPlan(res,c){
 assert.equal(res.feasible,true);
 const events=simulate(res.plan.tiles,segments(res.path),c);
 assert.deepEqual(events,res.plan.events);
 assert.equal(res.plan.report.missing.length+res.plan.report.extra.length+res.plan.report.split.length,0);
 for(const [i,t] of res.plan.tiles.entries()){
  assert.ok(isAlignedTile(t),`tile (${t.x},${t.y}) must be half-brick aligned`);
  assert.ok(!res.plan.tiles.slice(i+1).some(u=>overlaps(u,t)));
 }
}

test('走路可用紧凑共用砖阵，跑步不为省砖接受偏心或多砖转弯',()=>{
 const cases=[
  ['summer',13],
  ['childhood',14],
  ['river',13],
  ['laputa',15]
 ];
 for(const [id,maxTiles] of cases){
  const item=pianoRepertoire.find(r=>r.id===id);
  assert.ok(item,id);
  const [from,to]=item.practiceWindow;
  const c={...cfg,bpm:item.practiceBpm};
  const key=chooseTileKey(item.pianoDocument.notes,item.pianoDocument.tileTranspose??null);
  const raw=pianoSlice(item.pianoDocument,from,to,{key,mode:'playable'});
  const score=fitTileTiming(raw,c);
  const run=autoPlanRoute(score,c,{strategy:'shared'});
  verifyPlan(run,c);
  assert.equal(run.handStats.blockedTurns,0);
  assert.equal(run.handStats.alignedTurns+run.handStats.emptyTurns,run.stats.turns);
  // Preserve the practice phrase's distances to compare the dense layout at walking speed.
  const walk={...c,speed:5.72,bpm:c.bpm*5.72/c.speed};
  const res=autoPlanRoute(score,walk,{strategy:'shared',preference:'route'});
  verifyPlan(res,walk);
  assert.ok(score.notes.length>=30,`${id} note count`);
  assert.ok(res.stats.tiles<=maxTiles,`${id} tiles ${res.stats.tiles} > ${maxTiles}`);
  assert.ok(res.stats.reused>0,`${id} should reuse tiles`);
  assert.ok(Math.max(res.stats.siteWidth,res.stats.siteHeight)<=44,`${id} compact plaza bounds`);
 }
});

const haruhikage=new URL('../.local-scores/haruhikage.json',import.meta.url);
test('多乐句二维方形折叠与四策略差异化：全曲 672 音四种策略产出四种不同最优解',{skip:!existsSync(haruhikage)&&'缺少本地曲谱 haruhikage.json'},()=>{
 const raw=JSON.parse(readFileSync(haruhikage));
 const duet=withAccompaniment(prepareFull(raw,1,136,true),'',true);
 const c={...cfg,bpm:72};
 const plans={};
 for(const strategy of ['balanced','wide','reuse','shared']){
  const res=autoPlanRoute(duet,c,{strategy});
  verifyPlan(res,c);
  assert.equal(res.plan.events.length,672);
  plans[strategy]=res;
 }
 const {balanced,wide,reuse,shared}=plans;

 // 1. balanced: near-1:1 square park within 1 half-brick quantization bound (<52ms)
 const balAspect=Math.max(balanced.stats.siteWidth,balanced.stats.siteHeight)/Math.min(balanced.stats.siteWidth,balanced.stats.siteHeight);
 assert.ok(balAspect<1.35,`balanced aspect ${balAspect}`);
 assert.ok(Math.max(balanced.stats.siteWidth,balanced.stats.siteHeight)<360);
 assert.ok(balanced.handStats.maxMs<52,`balanced maxMs ${balanced.handStats.maxMs}`);

 // 2. wide: minimal turns and generous straight segments
 assert.ok(wide.stats.turns<=12,`wide turns ${wide.stats.turns}`);
 assert.ok(wide.handStats.minRun>=12,`wide minRun ${wide.handStats.minRun}`);

 // 3. reuse: 2D square-folded multi-motif reuse (compact footprint + real tile savings)
 const reuseAspect=Math.max(reuse.stats.siteWidth,reuse.stats.siteHeight)/Math.min(reuse.stats.siteWidth,reuse.stats.siteHeight);
 assert.ok(reuse.stats.tiles<=600,`reuse tiles ${reuse.stats.tiles}`);
 assert.ok(reuseAspect<1.4,`reuse aspect ${reuseAspect}`);
 assert.ok(Math.max(reuse.stats.siteWidth,reuse.stats.siteHeight)<500);

 // 4. shared: deepest tile savings across the four strategies
 assert.ok(shared.stats.tiles<reuse.stats.tiles,`shared (${shared.stats.tiles}) < reuse (${reuse.stats.tiles})`);
 assert.ok(shared.stats.tiles<=585,`shared tiles ${shared.stats.tiles}`);

 // All four strategies must have distinct (tiles, turns, siteWidth) signatures
 const sigs=new Set([balanced,wide,reuse,shared].map(p=>`${p.stats.tiles}:${p.stats.turns}:${p.stats.siteWidth}x${p.stats.siteHeight}`));
 assert.equal(sigs.size,4);
});

test('防反向大跳选调与多音和弦拆奏：高八度音阶整八度下移保轮廓，四音和弦先保外声部与色彩音',()=>{
 const mk=(midi,beat,hand=0,length=.5)=>({midi,beat,hand,length,bar:Math.floor(beat/4),label:String(Math.floor(beat/4)+1)});
 const mkDoc=(notes,bars=2)=>({notes,measures:Array.from({length:bars},(_,i)=>({bar:i+1,label:String(i+1),beat:4*i,end:4*i+4}))});

 // Ascending C5..C6 scale sits one octave above the C4..C5 tile register;
 // -12 shift preserves all 8 ascending degrees without folding D5..B5 below C5.
 const highScale=mkDoc([72,74,76,77,79,81,83,84].map((m,i)=>mk(m,i)),2);
 const key=chooseTileKey(highScale.notes);
 assert.equal(key.shift,-12);
 const sliced=pianoSlice(highScale,1,2,{key,mode:'playable'});
 assert.deepEqual(sliced.notes.map(n=>n.pitch),[0,1,2,3,4,5,6,7]);

 // 4-note chord: bass C3 (48), inner third E4 (64), octave-doubled root C5 (72), top melody G5 (79).
 // Outer shell [C, G] (pitches 0 & 4) stays simultaneous on beat 0;
 // rolled inner tones place harmonic color 3rd E (pitch 2) ahead of doubled root C' (pitch 7).
 const chordDoc=mkDoc([mk(48,0,1,1),mk(64,0,1,1),mk(72,0,0,1),mk(79,0,0,1),mk(62,3,0,1)],1);
 const chordKey=chooseTileKey(chordDoc.notes,0,0);
 const rawChord=pianoSlice(chordDoc,1,1,{key:chordKey,mode:'playable'});
 const timed=fitTileTiming({
  ...rawChord,
  // Force beat=1 so start-position 4-tile special case at d=0 does not bypass 2-voice chord rolling
  notes:rawChord.notes.map(n=>({...n,beat:n.beat+1}))
 },cfg);
 const atBeat1=timed.notes.filter(n=>Math.abs(n.beat-1)<1e-6).map(n=>n.pitch).sort((a,b)=>a-b);
 const rolled=timed.notes.filter(n=>n.beat>1&&n.beat<2.5).sort((a,b)=>a.beat-b.beat).map(n=>n.pitch);
 assert.deepEqual(atBeat1,[0,4]);
 assert.deepEqual(rolled,[2,7]);
});
