// Only the desktop launcher injects this marker. A web deployment never probes localhost.
export const isLocalStudio=!!globalThis.document?.querySelector('meta[name="tile-desktop"]');

export function studioURL(path){
  if(!isLocalStudio)throw Error('此功能仅在本地软件版提供。');
  if(!path.startsWith('/api/'))throw Error('无效的编配请求。');
  return new URL('../api/studio/'+path.slice(5),import.meta.url).href;
}
