import {BODY_HALF} from './runner.js';
// Positive depth is distance from the bridge towards the snow. The map uses +Y down.
export const originalStarts=[2.205,8.967];
export const relativeTimes=[[0,.301,.580,.920,1.153,1.333,1.579,1.859],[0,.315,.613,.932,1.131,1.329,1.579,1.859]];
export const depths=[0,6,12,18,22,26,30,36],side=[0,0,0,0,2,-2,2,0],degrees=[3,2,1,2,3,4,3,2];
export const recordingTiles=depths.map((d,i)=>({id:i+1,pitch:degrees[i]-1,x:side[i],y:-d-4}));
// The front of the runner reaches the first plate at the first recorded attack.
export const recordingPath=[{x:2,y:BODY_HALF},{x:2,y:-39}];
export function sourceTime(take,i){return +(originalStarts[take]+relativeTimes[take][i]).toFixed(3)}
