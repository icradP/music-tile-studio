import test from 'node:test';
import assert from 'node:assert/strict';
import {searchNetSongs,fetchNetSong} from '../scripts/net-song-service.mjs';
import {parseMidiBuffer} from '../src/song-import.js';
import {readPianoFile} from '../src/piano-score.js';

test('empty searches browse every indexed source offline, across stable pages',async t=>{
  const calls=t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')});
  const first=await searchNetSongs('','all',{pageSize:12});
  const next=await searchNetSongs('','all',{page:2,pageSize:12});
  assert.equal(calls.mock.callCount(),0);
  assert.ok(first.total>17000&&first.hasMore);
  assert.equal(first.total,first.sources.reduce((sum,s)=>sum+s.count,0));
  assert.equal(new Set(first.results.concat(next.results).map(x=>x.source+':'+x.id)).size,24);
  assert.equal(first.results[0].title,'晴天 · 周杰伦');
  const songs=await searchNetSongs('songs','all',{source:'sky'});
  assert.ok(songs.total>0&&songs.total<first.total/2);
  assert.ok(songs.results.every(x=>/songs/i.test(x.title.replace(/[^\p{L}\p{N}]/gu,''))));
  for(const source of ['skycn','skyshared','sky','music21','openscore','musetrainer']){
    const filtered=await searchNetSongs('','all',{source});
    assert.equal(filtered.total,first.sources.find(x=>x.id===source).count);
    assert.ok(filtered.results.length&&filtered.results.every(x=>x.source===source&&x.sourceLabel));
    const last=await searchNetSongs('','all',{source,page:Math.ceil(filtered.total/24)});
    assert.ok(last.results.length&&!last.hasMore);
  }
});

test('Chinese title, composer and game aliases find distinct arrangements, even offline',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')});
  const songs=await searchNetSongs('花海','cn');
  assert.ok(songs.total>10);
  assert.equal(songs.results[0].title,'花海 · 周杰伦');
  for(const source of ['sky','skycn','skyshared','pop909'])assert.ok(songs.results.some(x=>x.source===source));
  assert.ok(songs.results.some(x=>x.badge.includes('秒短谱')));
  const alternate=await searchNetSongs('周杰倫 晴天','cn');
  assert.ok(alternate.results.some(x=>x.id==='516'));
  const game=await searchNetSongs('原神','game',{source:'sky'});
  assert.ok(game.total>20&&game.results.some(x=>/genshin/i.test(x.title)));
  const classical=await searchNetSongs('舒伯特','classical');
  assert.ok(classical.results.some(x=>x.source==='openscore'&&/Schubert/i.test(x.title)));
  assert.ok(classical.results.every(x=>x.melodyOnly));
  const degraded=await searchNetSongs('Zelda','all');
  assert.ok(degraded.warnings.some(s=>s.includes('BitMidi')));
  assert.ok(degraded.results.length);
});

test('BitMidi exact phrases reject irrelevant word matches without inflating counts',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    const q=new URL(url).searchParams.get('q');
    assert.equal(q,'"Floral Sea"');
    const results=[{id:1,name:'Beyond the Sea.mid'},{id:2,name:'Floral_Sea.mid'},{id:2,name:'Floral_Sea.mid'}];
    return Response.json({result:{results,total:3,pageTotal:1}});
  });
  const local=await searchNetSongs('花海','all',{source:'sky'});
  const all=await searchNetSongs('花海','all');
  assert.equal(all.total,local.sources.reduce((sum,x)=>sum+x.count,0)+1);
  assert.equal(all.sources.find(s=>s.id==='bitmidi').count,1);
  assert.deepEqual(all.results.filter(x=>x.source==='bitmidi').map(x=>x.title),['Floral Sea']);
  assert.deepEqual(all.warnings,[]);
});

test('live MIDI pages cross the upstream 15-item boundary and respect its limit',async t=>{
  const pages=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const page=Number(new URL(url).searchParams.get('page'));
    pages.push(page);
    const results=Array.from({length:15},(_,i)=>({id:page*15+i,name:'TestSong_'+(page*15+i)+'.mid'}));
    return Response.json({result:{results,total:600,pageTotal:10}});
  });
  const search=page=>searchNetSongs('TestSong','all',{source:'bitmidi',page,pageSize:24});
  const first=await search(1),next=await search(2);
  assert.equal(first.total,150);
  assert.equal(first.results.length,24);
  assert.equal(next.results[0].id,'24');
  assert.deepEqual(pages,[0,1,2,3]);
  const last=await search(7);
  assert.equal(last.results.length,6);
  assert.equal(last.hasMore,false);
  assert.equal(last.results.at(-1).id,'149');
});

test('catalog downloads accept registered filenames only, handle Sky and reject invalid MXL',async t=>{
  const calls=t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(new URL(url).hostname,'raw.githubusercontent.com');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json([{name:'Fixture',bpm:120,songNotes:[{time:0,key:'1Key0'},{time:500,key:'1Key2'}]}]);
  });
  for(const s of ['sky','skycn','skyshared','music21','openscore','musetrainer']){
    await assert.rejects(()=>fetchNetSong(s,'../../unexpected.mxl'),/未收录/);
  }
  assert.equal(calls.mock.callCount(),0);
  const sky=(await searchNetSongs('花海','cn',{source:'skycn'})).results[0];
  const {bytes,ext}=await fetchNetSong(sky.source,sky.id);
  assert.equal(ext,'mid');
  assert.equal(parseMidiBuffer(bytes.buffer,{whole:true}).pianoDocument.notes.length,2);
  const lied=(await searchNetSongs('','classical',{source:'openscore'})).results[0];
  await assert.rejects(()=>fetchNetSong(lied.source,lied.id),/不是有效 MXL/);
});

// Optional smoke test with a real DOM implementation, e.g. a Node --import preload
// that supplies globalThis.DOMParser. Ordinary Node CI has no browser dependencies.
test('first-part imports are opt-in and do not weaken the standard piano reader',{skip:!globalThis.DOMParser},async()=>{
  const part=step=>'<part><measure number="1"><note><pitch><step>'+step+'</step><octave>4</octave></pitch><duration>1</duration></note></measure></part>';
  const xml='<score-partwise>'+['C','E','G'].map(part).join('')+'</score-partwise>';
  const file={name:'fixture.musicxml',size:xml.length,text:async()=>xml};
  await assert.rejects(()=>readPianoFile(file),/双谱表/);
  const doc=await readPianoFile(file,{melodyOnly:true});
  assert.deepEqual(doc.notes.map(x=>x.midi),[60]);
  assert.ok(doc.warnings.some(x=>x.includes('第一声部')));
});
