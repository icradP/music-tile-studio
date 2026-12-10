#!/usr/bin/env node
// Pure JS + HiGHS WebAssembly region solver CLI (zero Python dependencies).
// Drop-in replacement for scripts/plan-region.py.
import {readFileSync,writeFileSync} from 'node:fs';
import {solveRegionJob} from '../src/region-solver.js';

function parseArgs(argv){
 const opts={input:null,out:null,seconds:10,iterations:20,seed:42};
 for(let i=0;i<argv.length;i++){
  const a=argv[i];
  if(a==='--out')opts.out=argv[++i];
  else if(a==='--seconds')opts.seconds=Number(argv[++i]);
  else if(a==='--iterations')opts.iterations=Number(argv[++i]);
  else if(a==='--seed')opts.seed=Number(argv[++i]);
  else if(!a.startsWith('-')&&!opts.input)opts.input=a;
  else throw Error('未知参数：'+a);
 }
 if(!opts.input)throw Error('用法：node scripts/plan-region.mjs <input.json> [--out <out.json>] [--seconds 10] [--iterations 20] [--seed 42]');
 return opts;
}

try{
 const opts=parseArgs(process.argv.slice(2));
 const job=JSON.parse(readFileSync(opts.input,'utf8'));
 const out=await solveRegionJob(job,{seed:opts.seed,seconds:opts.seconds,iterations:opts.iterations});
 const text=JSON.stringify(out,null,2);
 if(opts.out){
  writeFileSync(opts.out,text+'\n');
  console.log(JSON.stringify({
   solverStatus:out.solverStatus,
   stats:out.stats,
   check:out.check,
   pipeline:out.pipeline
  }));
 }else{
  console.log(text);
 }
 process.exit(out.solverStatus==='feasible'?0:2);
}catch(err){
 console.error(err.message);
 process.exit(2);
}
