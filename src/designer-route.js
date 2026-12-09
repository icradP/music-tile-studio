// Read the local geometry of McMusicMaker's v1 custom-waypoint export.
// Absolute Minecraft world placement, machine tracks and music ticks are not game inputs.
export function designerRoute(layout,origin={x:0,y:0},scale=1){
 if(layout?.schema_version!==1||layout.form!=='custom'||!Array.isArray(layout.waypoints)||layout.waypoints.length<2)throw Error('需要 v1 custom 路点 JSON');
 if(!Number.isSafeInteger(scale)||scale<=0||!Number.isSafeInteger(origin.x)||!Number.isSafeInteger(origin.y))throw Error('坐标映射需使用整数原点和正整数比例');
 const g=layout.waypoints;if(g.some(v=>!Array.isArray(v)||v.length!==2||v.some(x=>!Number.isSafeInteger(x))))throw Error('路点必须是整数 [x,z]');
 if(layout.cells!==undefined&&(!Number.isSafeInteger(layout.cells)||layout.cells<1))throw Error('无效的 cells');
 const out=[{...origin}];let left=layout.cells===undefined?Infinity:layout.cells-1;
 for(let i=1;i<g.length&&left>0;i++){
   for(const [axis,key] of [[0,'x'],[1,'y']]){
     const diff=g[i][axis]-g[i-1][axis],n=Math.min(Math.abs(diff),left);if(!n)continue;
     const p={...out.at(-1)};p[key]+=Math.sign(diff)*scale*n;out.push(p);left-=n;
   }
 }
 return out;
}
