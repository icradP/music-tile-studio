# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["w9-pathfinding==0.1.4", "ortools==9.15.6755", "alns==7.0.0"]
# ///
"""Optional local region solver. The normal web app does not invoke Python."""
import argparse
from collections import defaultdict
from dataclasses import dataclass
import json
import math
from pathlib import Path
import subprocess
import sys
import time

import numpy as np
from alns import ALNS
from alns.accept import HillClimbing
from alns.select import RouletteWheel
from ortools.sat.python import cp_model
from w9_pathfinding.envs import Grid
from w9_pathfinding.mapf import SpaceTimeAStar

def xy(q):
    return (q['x'], q['y'])

def point(p):
    return dict(x=int(p[0]), y=int(p[1]))

def distance(a, b):
    return abs(a[0]-b[0]) + abs(a[1]-b[1])

def expand(path):
    pts = [xy(p) for p in path]
    out = pts[:1]
    for a, b in zip(pts, pts[1:]):
        dx, dy = b[0]-a[0], b[1]-a[1]
        if dx and dy:
            raise ValueError('手绘路线仅支持四向长按')
        for _ in range(abs(dx)+abs(dy)):
            x,y=out[-1]; out.append((x+int(np.sign(dx)), y+int(np.sign(dy))))
    return out

def waypoints(path):
    out = [path[0]]
    for a,b,c in zip(path,path[1:],path[2:]):
        if (b[0]-a[0],b[1]-a[1]) != (c[0]-b[0],c[1]-b[1]):
            out.append(b)
    if len(path)>1: out.append(path[-1])
    return [point(p) for p in out]

class Oracle:
    def __enter__(self):
        self.proc=subprocess.Popen(['node',str(Path(__file__).with_name('region-bridge.mjs'))],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        return self
    def __exit__(self,*args):
        self.proc.stdin.close()
        self.proc.wait()
        self.proc.stdout.close()
    def ask(self,op,**kwargs):
        self.proc.stdin.write(json.dumps(dict(op=op,**kwargs))+'\n')
        self.proc.stdin.flush()
        ans=json.loads(self.proc.stdout.readline())
        if 'error' in ans: raise ValueError(ans['error'])
        return ans['data']

@dataclass
class Solution:
    path: list
    plan: dict
    value: float
    def objective(self):
        return self.value

def solve(job,oracle,seed,seconds,iterations):
    info=oracle.ask('init',job=job)
    job={**job,**info['spec']}
    r=info['region']; rows=info['centerRows']; ox,oy=xy(r['origin'])
    walk=Grid(weights=[[-1 if c=='#' else 1 for c in row] for row in rows],
              pause_weights=[[-1]*len(row) for row in rows])
    astar=SpaceTimeAStar(walk)
    cells=[(i+ox,j+oy) for j,row in enumerate(rows) for i,c in enumerate(row) if c!='#']
    start,end,steps=xy(job['start']),xy(job['end']),job['distance']
    rng=np.random.default_rng(seed)
    deadline=time.monotonic()+seconds
    counts=dict(w9Calls=0,layouts=0,verified=0,repairs=0)
    locked={(t['x'],t['y']):t for t in job.get('lockedTiles',[])}
    need=info['goal']; groups=info['groups']; tol=job.get('tolerance',1)
    memo={}; cp_statuses=defaultdict(int)

    def exact(a,b,n):
        if time.monotonic()>=deadline or distance(a,b)>n or (n-distance(a,b))%2:return []
        if not n:return [a] if a==b else []
        counts['w9Calls']+=1
        p=astar.find_path_with_exact_length((a[0]-ox,a[1]-oy),(b[0]-ox,b[1]-oy),length=n)
        ans=[(x+ox,y+oy) for x,y in p]
        return ans if len(ans)==n+1 and all(distance(x,y)==1 for x,y in zip(ans,ans[1:])) else []

    def guided(stops):
        out=[start]
        for n,b in stops:
            q=exact(out[-1],b,n-len(out)+1)
            if not q:return []
            out.extend(q[1:])
        return out

    dirs={'D':(1,0),'A':(-1,0),'W':(0,-1),'S':(0,1)}
    heading=dirs.get(job.get('heading'))
    def valid_start(p):
        return p and len(p)==steps+1 and p[0]==start and p[-1]==end and (
            not heading or (p[1][0]-p[0][0],p[1][1]-p[0][1])==heading)
    def relay(a,b,n):
        k=int(rng.integers(1,n)) if n>1 else 0
        eligible=[c for c in cells if distance(a,c)<=k and (k-distance(a,c))%2==0
                  and distance(c,b)<=n-k and (n-k-distance(c,b))%2==0]
        if not eligible:return []
        v=eligible[int(rng.integers(len(eligible)))]
        p=exact(a,v,k);q=exact(v,b,n-k) if p else []
        return p+q[1:] if q else []

    def laying(path):
        if not valid_start(path) or time.monotonic()>=deadline:return None
        key=tuple(path)
        if key in memo:return memo[key]
        bends=waypoints(path);problem=oracle.ask('prepare',path=bends)
        table=problem['rows'];counts['layouts']+=1
        model=cp_model.CpModel()
        x=[model.new_bool_var('') for _ in table]
        covers=defaultdict(list);space=defaultdict(list);locks=defaultdict(list)
        times={g['id']:model.new_int_var(max(0,math.floor((g['d']-tol)*1e6)-1),min(steps*10**6,math.ceil((g['d']+tol)*1e6)+1),'') for g in need}
        for i,row in enumerate(table):
            for note,tick in row['hits']:
                covers[note].append(x[i]);model.add(times[note]==tick).only_enforce_if(x[i])
            for cx in range(row['x'],row['x']+4):
                for cy in range(row['y'],row['y']+4):space[cx,cy].append(x[i])
            locks[row['x'],row['y']].append(x[i])
        if any(not covers[g['id']] or g['d']>steps+1e-7 for g in need):
            cp_statuses['UNCOVERED']+=1;return None
        for g in need:model.add_exactly_one(covers[g['id']])
        for vs in space.values():
            if len(vs)>1:model.add_at_most_one(vs)
        for pos in locked:model.add_exactly_one(locks[pos])
        prev=None
        for group in groups:
            t=times[group[0]]
            for j in group[1:]:model.add(t==times[j])
            if prev is not None:model.add(t>prev)
            prev=t
        lim=job.get('limits',{})
        if 'maxTiles' in lim:model.add(sum(x)<=lim['maxTiles'])
        # Onset precision precedes material cost. The multiplier bounds the full tile count.
        upper=math.ceil(tol*1e6)+2
        peak=model.new_int_var(0,upper,'max_error')
        for g in need:
            diff=times[g['id']]-round(g['d']*1e6);model.add(peak>=diff);model.add(peak>=-diff)
        model.minimize((len(need)+len(locked)+1)*peak+sum(x))
        solver=cp_model.CpSolver()
        if time.monotonic()>=deadline:return None
        solver.parameters.max_time_in_seconds=min(1.0,deadline-time.monotonic())
        solver.parameters.num_search_workers=1;solver.parameters.random_seed=seed
        status=solver.solve(model);name=solver.status_name(status);cp_statuses[name]+=1
        if status not in (cp_model.OPTIMAL,cp_model.FEASIBLE):return None
        tiles=[];next_id=1+max([0]+[t['id'] for t in locked.values()])
        for i,row in enumerate(table):
            if not solver.value(x[i]):continue
            pos=(row['x'],row['y']);tid=locked[pos]['id'] if pos in locked else next_id
            if pos not in locked:next_id+=1
            tiles.append(dict(id=tid,pitch=row['p'],x=pos[0],y=pos[1]))
        result=oracle.ask('verify',path=bends,tiles=tiles)
        if result is None:return None
        counts['verified']+=1
        result['layoutStatus']=name
        result['layoutScope']='本候选路线、当前匹配域内的整数模型'
        result['assignmentEnumerationTruncated']=problem['truncated']
        m=result['stats'];e=round(result['check']['maxAbsoluteMs']*1000)
        # Compare verified maximum onset error first. User-selected route or tile
        # preference breaks ties within one microsecond.
        tile_bound=len(need)+len(locked)+1
        if job.get('priority')=='turns':
            tie=m['turns']*tile_bound+m['tiles']
        else:
            tie=m['tiles']*(steps+1)+m['turns']
        v=e*(tile_bound+1)*(steps+1)+tie
        sol=Solution(path,result,v);memo[key]=sol;return sol

    started=[]
    if job.get('path'):
        p=expand(job['path']);sol=laying(p)
        if sol:started.append(sol)
    else:
        checkpoints=[]
        if heading:checkpoints.append((1,(start[0]+heading[0],start[1]+heading[1])))
        if not checkpoints or checkpoints[0][1] in cells:
            sol=laying(guided(checkpoints+[(steps,end)]))
            if sol:started.append(sol)
        for hint in info['hints']:
            if time.monotonic()>=deadline:break
            stops=[];t=0;points=[xy(p) for p in hint]
            for a,b in zip(points,points[1:]):t+=distance(a,b);stops.append((t,b))
            sol=laying(guided(stops))
            if sol:started.append(sol)
        for _ in range(12):
            if time.monotonic()>=deadline:break
            a=checkpoints[0][1] if checkpoints else start
            if a not in cells:break
            p=relay(a,end,steps-len(checkpoints));sol=laying(([start]+p if checkpoints else p)) if p else None
            if sol:started.append(sol)

    weights=None
    if started:
        best=min(started,key=lambda s:s.value); initial=(best.plan['stats']['tiles'],best.plan['stats']['turns'])
        if not job.get('path') and iterations and time.monotonic()<deadline:
            search=ALNS(rng)
            def cut(state,rng,near_turn):
                p=state.path;ds=[(b[0]-a[0],b[1]-a[1]) for a,b in zip(p,p[1:])]
                turns=[i for i in range(1,len(ds)) if ds[i]!=ds[i-1]]
                i=int(rng.choice(turns)) if near_turn and turns else int(rng.integers(max(1,steps)))
                length=int(rng.integers(3,min(36,steps)+1)) if steps>=3 else steps
                a=max(0,min(steps-length,i-length//2));return (state,a,a+length)
            search.add_destroy_operator(lambda s,rng:cut(s,rng,True),name='turn_cluster')
            search.add_destroy_operator(lambda s,rng:cut(s,rng,False),name='random_span')
            def repair(d,rng,split):
                state,a,b=d;p=state.path;counts['repairs']+=1
                seg=relay(p[a],p[b],b-a) if split else exact(p[a],p[b],b-a)
                trial=laying(p[:a]+seg+p[b+1:]) if seg else None
                return trial or Solution(p,state.plan,float('inf'))
            search.add_repair_operator(lambda d,rng:repair(d,rng,False),name='exact_walk')
            search.add_repair_operator(lambda d,rng:repair(d,rng,True),name='relay_walk')
            select=RouletteWheel([8,4,1,0],0.75,2,2)
            result=search.iterate(best,select,HillClimbing(),lambda *_:counts['repairs']>=iterations or time.monotonic()>=deadline)
            best=result.best_state
            weights={'destroy':select.destroy_weights.tolist(),'repair':select.repair_weights.tolist()}
        out=best.plan
        out['initialCandidate']={'tiles':initial[0],'turns':initial[1]}
    else:out={'solverStatus':'unknown','message':'预算和候选范围内未找到通过整曲回放的施工方案'}
    out['pipeline']={**counts,'cpSatStatuses':dict(cp_statuses),'alnsWeights':weights,'seed':seed,'elapsedSeconds':round(seconds-(deadline-time.monotonic()),3)}
    return out

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('input',type=Path);ap.add_argument('--out',type=Path)
    ap.add_argument('--seconds',type=float,default=10);ap.add_argument('--iterations',type=int,default=20);ap.add_argument('--seed',type=int,default=42)
    args=ap.parse_args()
    if not math.isfinite(args.seconds) or args.seconds<=0 or args.iterations<0 or not 0<=args.seed<=2147483647:ap.error('无效预算或种子')
    try:
        with Oracle() as oracle:out=solve(json.loads(args.input.read_text()),oracle,args.seed,args.seconds,args.iterations)
    except ValueError as exc:
        out={'solverStatus':'invalid','message':str(exc)}
    data=json.dumps(out,ensure_ascii=False,indent=2)
    if args.out:args.out.write_text(data+'\n');print(json.dumps({k:out.get(k) for k in ('solverStatus','stats','check','pipeline')},ensure_ascii=False))
    else:print(data)
    sys.exit(0 if out.get('solverStatus')=='feasible' else 2)
