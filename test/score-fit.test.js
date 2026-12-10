import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseTileKey,fitTileTiming,referenceClock} from '../src/score-fit.js';
import {pianoSlice,referenceEvents} from '../src/piano-score.js';
import {defaults,targets,segments,straightPath,simulate,tileMidi} from '../src/model-core.js';
import {freeStraight} from '../src/free-straight.js';
const n=(midi,beat,hand=0,length=.25)=>({midi,beat,hand,length,bar:Math.floor(beat/4),label:String(Math.floor(beat/4)+1)});
const doc=(notes,bars)=>({notes,measures:Array.from({length:bars},(_,i)=>({bar:i+1,label:String(i+1),beat:4*i,end:4*i+4}))});
function verified(s,c=defaults){
 const segs=segments(straightPath(s,c)),p=freeStraight(targets(s,c),segs,c);
 assert.ok(p,'adapted score must actually admit a straight run');assert.deepEqual(simulate(p.tiles,segs,c),p.events);
 assert.equal(p.report.matched.size,s.notes.length);assert.equal(p.report.missing.length+p.report.extra.length+p.report.split.length,0);
 return p;
}
test('D 大调双手一起降两半音，整份谱选调固定，手动调号与只移调模式可重现',()=>{
 const raw=doc([62,64,66,67,69,71,73,74].map((m,i)=>n(m,i,i%2)),2),before=structuredClone(raw);
 const key=chooseTileKey(raw.notes);assert.equal(key.shift,-2);
 const p=pianoSlice(raw,1,2,{key,mode:'transpose'});assert.equal(p.unsupported,0);
 assert.deepEqual(p.notes.map(n=>n.pitch),[0,1,2,3,4,5,6,7]);assert.deepEqual(p.notes.map(n=>n.beat),raw.notes.map(n=>n.beat));
 assert.deepEqual(referenceEvents(p,90).map(n=>n.midi),raw.notes.map(n=>n.midi));assert.deepEqual(raw,before);
 const manual=chooseTileKey(raw.notes,0,0);assert.equal(manual.shift,0);assert.equal(pianoSlice(raw,1,2,{key:manual,mode:'transpose'}).unsupported,2);
 assert.equal(pianoSlice(raw,2,2,{key,mode:'playable'}).tileTranspose,-2);
});
test('完整半音阶：只移调明确报缺，适配模式记录每个替代和同音合并，原谱不变',()=>{
 const raw=doc(Array.from({length:12},(_,i)=>n(60+i,i/4,i%2)),1);
 raw.notes.push(n(48,0,1));raw.notes.sort((a,b)=>a.beat-b.beat);
 const key=chooseTileKey(raw.notes,0,0),strict=pianoSlice(raw,1,1,{key,mode:'transpose'}),p=pianoSlice(raw,1,1,{key,mode:'playable'});
 assert.equal(strict.unsupported,5);assert.equal(strict.errors.length,1);assert.equal(p.unsupported,0);
 assert.equal(p.adaptation.replaced,5);assert.equal(p.merged,1);assert.equal(p.notes.flatMap(n=>n.written).length,13);
 for(const t of p.notes)for(const w of t.written){assert.equal(tileMidi[t.pitch],w.tileMidi);assert.equal((w.midi+w.alteration+120)%12,w.tileMidi%12);assert.ok(Math.abs(w.alteration)<=1)}
 verified(fitTileTiming(p,defaults));
});
test('保持可跑同拍与独立声部，实际起点可压四砖，不必拆和弦',()=>{
 const raw=doc([n(60,0),n(64,0),n(67,0,1),n(71,0,1),n(62,2,1)],1),key=chooseTileKey(raw.notes);
 const p=pianoSlice(raw,1,1,{key,mode:'playable'}),a=fitTileTiming(p,defaults);
 assert.equal(a.adaptation.splitChords,0);assert.equal(a.adaptation.shifted,0);assert.deepEqual(a.notes,p.notes);verified(a);
});
test('内声拆奏保住每个原谱音，放慢只作用于确有拥挤的小节，两轨共用同一时间映射',()=>{
 const notes=[n(60,0),n(67,1,1),n(64,2),n(71,3,1)];
 for(let k=0;k<32;k++)for(const [m,h] of [[60,0],[64,0],[67,1]])notes.push(n(m,4+k/8,h,.125));
 notes.push(n(65,8),n(69,11,1));const raw=doc(notes,3),key=chooseTileKey(notes);
 const p=pianoSlice(raw,1,3,{key,mode:'playable'}),c={...defaults,bpm:120},a=fitTileTiming(p,c);
 assert.equal(a.adaptation.splitChords,32);assert.ok(a.adaptation.shifted>0);
 assert.equal(a.adaptation.slowerBars,1);assert.deepEqual(a.adaptation.tempoSections.map(q=>q.from),['1','2','3']);
 assert.equal(a.adaptation.tempoSections[0].bpm,120);assert.equal(a.adaptation.tempoSections[2].bpm,120);
 assert.deepEqual(a.notes.flatMap(n=>n.written).map(w=>[w.midi,w.hand,w.beat]).sort(),notes.map(w=>[w.midi,w.hand,w.beat]).sort());
 assert.ok(a.notes.every(n=>n.length>0));assert.equal(a.measures.at(-1).end,a.beats);
 assert.ok(Math.abs(referenceClock(a.measures[2].beat*60/c.bpm,a.adaptation)-4)<1e-7);verified(a,c);
});

test('维特比支点折八度：低八度导音上行解决至高音 Do，高八度下行落回低音 Do，弱起跨小节在小节线换位',async()=>{
 const {convertClipToJianpu}=await import('../src/song-import.js');
 // 1. G3 -> A3 -> B3 -> C4 ascending cadence resolves to 4 -> 5 -> 6 -> 7 (C5) instead of dropping to 0 (C4)
 const asc=doc([55,57,59,60].map((m,i)=>n(m,i,0,1)),1);
 const pAsc=pianoSlice(asc,1,1,{key:chooseTileKey(asc.notes,0,0),mode:'playable'});
 assert.deepEqual(pAsc.notes.map(x=>x.pitch),[4,5,6,7]);

 // 2. E5 -> D5 -> C5 descending scale lands on 2 -> 1 -> 0 (C4) instead of leaping up to 7 (C5)
 const desc=doc([76,74,72].map((m,i)=>n(m,i,0,1)),1);
 const pDesc=pianoSlice(desc,1,1,{key:chooseTileKey(desc.notes,0,0),mode:'playable'});
 assert.deepEqual(pDesc.notes.map(x=>x.pitch),[2,1,0]);

 // 3. Weak-beat pickup A3, B3 across barline into main bar C4 -> D4 -> E4 -> G4 places pivot at barline
 const pickup=doc([n(57,3,0,.5),n(59,3.5,0,.5),n(60,4,0,1),n(62,5,0,1),n(64,6,0,1),n(67,7,0,1)],2);
 const pPick=pianoSlice(pickup,1,2,{key:chooseTileKey(pickup.notes,0,0),mode:'playable'});
 assert.deepEqual(pPick.notes.map(x=>x.pitch),[5,6,0,1,2,4]);

 // 4. High-register C5..G5 audio/MIDI clip converts to '1 2 3 5' rather than '1' 2 3 5'
 const clip={duration:2,bpm:120,notes:[72,74,76,79].map((midi,i)=>({startSec:i*0.5,durSec:0.45,midi}))};
 assert.equal(convertClipToJianpu(clip,{bpm:120,grid:1,transpose:0}).text,'1 2 3 5');
});

test('转调曲分段动态规划选调与乐句动态换挡：鸟之诗半音改音率骤降 95%+，Summer 乐句换挡零黑键消断崖',async()=>{
 const {resolveExample}=await import('../src/examples.js');
 const {applyPianoTexture}=await import('../src/melody-guard.js');

 const tori=resolveExample('tori-no-uta').pianoDocument;
 const fixedKey=chooseTileKey(tori.notes,0,-9);
 const fixedSlice=pianoSlice(tori,1,tori.measures.length,{key:fixedKey,mode:'playable'});
 const autoKey=chooseTileKey(tori.notes,0,null,{measures:tori.measures,mode:'playable'});
 const autoSlice=pianoSlice(tori,1,tori.measures.length,{key:autoKey,mode:'playable'});
 assert.ok(autoKey.sections?.length>=4,'should detect multi-section modulations in Tori no Uta');
 assert.ok(fixedSlice.adaptation.replaced>350);
 assert.ok(autoSlice.adaptation.replaced<=20,`expected <=20 replaced notes, got ${autoSlice.adaptation.replaced}`);

 const sum=resolveExample('summer').pianoDocument;
 const pKey=chooseTileKey(sum.notes,0,null,{measures:sum.measures,mode:'phrase'});
 const pSlice=pianoSlice(sum,1,sum.measures.length,{key:pKey,mode:'phrase'});
 assert.equal(pSlice.adaptation.replaced,0);
 assert.ok(pKey.sections?.length>=2);
 const lead=applyPianoTexture(pSlice,'solo').notes;
 let intraInv=0;
 for(let i=1;i<lead.length;i++){
   const wPrev=lead[i-1].written[0],wCur=lead[i].written[0];
   if(wCur.beat-(wPrev.beat+wPrev.length)>1.0)continue;
   if(pKey.barShifts[wCur.bar]!==pKey.barShifts[wPrev.bar])continue;
   const dO=wCur.midi-wPrev.midi,dT=tileMidi[lead[i].pitch]-tileMidi[lead[i-1].pitch];
   if(dO!==0&&dO*dT<=0)intraInv++;
 }
 assert.ok(intraInv<=2,`expected <=2 intra-phrase inversions on Summer, got ${intraInv}`);
});
