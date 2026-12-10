import test from 'node:test';
import assert from 'node:assert/strict';
import {P,SIZE,defaults as cfg,parseScore,arrange,simulate,segments,routeLength} from '../src/model.js';
import {
 ensureSkeleton,
 seedSerpentineSkeleton,
 fitSkeletonLength,
 moveSkeletonNode,
 slideSkeletonSegment,
 pullSegmentDetour,
 appendSkeletonPoint,
 removeSkeletonNode
} from '../src/route-skeleton.js';

function assertOrthogonal(path){
 assert.ok(path.length>=2,'skeleton must have at least 2 points');
 const segs=segments(path); // throws if any segment is diagonal
 assert.equal(segs.length,path.length-1);
 for(const s of segs){
  assert.ok((s.dx===0)!==(s.dy===0),'every segment must be strictly horizontal or vertical');
  assert.ok(s.len>0,'zero-length segments must be cleaned');
 }
 return segs;
}

test('正交路线骨架拖拽拐点：任意二维拉拽拐点与起终点均保持严格 90° 正交无斜线',()=>{
 let p=[P(0,0),P(24,0),P(24,16),P(48,16),P(48,32)];
 assertOrthogonal(p);

 // Drag interior elbow index 2 freely in both X and Y
 p=moveSkeletonNode(p,2,P(28,20),SIZE);
 assertOrthogonal(p);
 assert.deepEqual(p[2],P(28,20));
 assert.equal(p[1].x,28);
 assert.equal(p[3].y,20);

 // Drag start and end points
 p=moveSkeletonNode(p,0,P(4,4),SIZE);
 assertOrthogonal(p);
 assert.deepEqual(p[0],P(4,4));

 p=moveSkeletonNode(p,p.length-1,P(52,36),SIZE);
 assertOrthogonal(p);
 assert.deepEqual(p.at(-1),P(52,36));

 // Dragging a 2-point straight line off-axis automatically creates an L-bend
 const bent=moveSkeletonNode([P(0,0),P(20,0)],1,P(24,12),SIZE);
 assertOrthogonal(bent);
 assert.equal(bent.length,3);
 assert.deepEqual(bent,[P(0,0),P(24,0),P(24,12)]);
});

test('走廊平移、中点拉出 U 形绕障弯折与自动重布砖：手拉变形后完整演奏曲目零误触',()=>{
 const score=parseScore('1 2 3 4 | 5 4 3 2');
 const need=80;
 let skel=seedSerpentineSkeleton(need,P(0,2),2,16);
 assertOrthogonal(skel);

 // Pull a U-shaped detour out of the first corridor segment to bypass an obstacle
 skel=pullSegmentDetour(skel,0,P(20,-10),SIZE);
 assertOrthogonal(skel);
 assert.ok(skel.some(pt=>pt.y===-8||pt.y===-12));

 // Slide a corridor segment and auto-fit tail length
 skel=slideSkeletonSegment(skel,1,P(16,-12),SIZE);
 skel=fitSkeletonLength(skel,need);
 const segs=assertOrthogonal(skel);
 assert.ok(routeLength(segs)>=need);

 // Auto-arrange 4×4 musical tiles onto the hand-pulled skeleton and verify physical replay
 const plan=arrange(score,skel,cfg);
 assert.equal(plan.report.missing.length+plan.report.extra.length+plan.report.split.length,0);
 assert.deepEqual(simulate(plan.tiles,segments(skel),cfg),plan.events);

 // Append orthogonal leg and fold corner
 const extended=appendSkeletonPoint(skel,P(skel.at(-1).x+12,skel.at(-1).y+12),SIZE);
 assertOrthogonal(extended);
 const folded=removeSkeletonNode(extended,extended.length-2);
 assertOrthogonal(folded);
 assert.ok(ensureSkeleton([],32).length===2);
});
