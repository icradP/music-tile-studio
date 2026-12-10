// Singleton loader for the HiGHS WebAssembly MILP solver.
// Works seamlessly in both Node.js (unit tests / CLI) and Browser Web Workers
// (including reverse-proxied prefixes such as /star-tile/).
let highsPromise=null;

export function getHighs(){
 if(!highsPromise){
  highsPromise=(async()=>{
   const isNode=Boolean(globalThis.process?.versions?.node&&globalThis.process?.type!=='renderer');
   if(isNode){
    const mod=await import('highs');
    const loader=mod.default||mod;
    return loader();
   }
   const modUrl=new URL('../vendor/highs.mjs',import.meta.url).href;
   const wasmUrl=new URL('../vendor/highs.wasm',import.meta.url).href;
   const mod=await import(modUrl);
   const loader=mod.default||mod;
   return loader({locateFile:f=>f.endsWith('.wasm')?wasmUrl:new URL(f,modUrl).href});
  })().catch(err=>{
   highsPromise=null;
   throw err;
  });
 }
 return highsPromise;
}
