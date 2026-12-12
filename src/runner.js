// World coordinates measure small cells. Movement waypoints are the centre of
// a fixed axis-aligned square; walking along a floor tile is allowed.
export const TILE_SIZE=4;
export const BODY_SIZE=2;
export const BODY_HALF=BODY_SIZE/2;
export function sweptBody(a,b=a){
 if(a.x!==b.x&&a.y!==b.y)throw Error('人物轨迹只支持四向移动');
 return {x:Math.min(a.x,b.x)-BODY_HALF,y:Math.min(a.y,b.y)-BODY_HALF,
         X:Math.max(a.x,b.x)+BODY_HALF,Y:Math.max(a.y,b.y)+BODY_HALF};
}
// For a rectilinear path the extrema of the swept square occur at its vertices.
export function siteBounds(points,tiles=[]){
 let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
 for(const p of points){x=Math.min(x,p.x-BODY_HALF);y=Math.min(y,p.y-BODY_HALF);X=Math.max(X,p.x+BODY_HALF);Y=Math.max(Y,p.y+BODY_HALF)}
 for(const t of tiles){x=Math.min(x,t.x);y=Math.min(y,t.y);X=Math.max(X,t.x+TILE_SIZE);Y=Math.max(Y,t.y+TILE_SIZE)}
 if(x===Infinity)x=y=X=Y=0;
 return {x,y,X,Y,area:(X-x)*(Y-y),span:Math.max(X-x,Y-y)};
}

// A shared edge or corner has no area. The contact clock measures the
// boundary crossing immediately followed by overlap, never a touch alone.
export function bodyOnPlate(x,y,t){
 return x>t.x-BODY_HALF&&x<t.x+TILE_SIZE+BODY_HALF&&y>t.y-BODY_HALF&&y<t.y+TILE_SIZE+BODY_HALF;
}
