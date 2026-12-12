// Distance is measured along the actual route. Waiting never moves the runner.
import {SIZE,BODY_SIZE,EPS,groupOnsets,pressedAt,locate,routeLength,targets,straightPath,arrange,simulate,compare} from './model.js';
import {autoPlanRoute,serpentinePaths} from './auto-route.js';
import {runFolds} from './run-folds.js';
import {complete} from './route-improve.js';
import {usage} from './compact.js';
import {runningCornerAudit,timingAudit} from './timing.js';

export function distanceAt(seconds,stops,speed){
  let elapsed=0;
  for(const stop of stops){
    if(seconds<stop.start)break;
    if(seconds<=stop.end)return stop.d;
    elapsed+=stop.seconds;
  }
  return Math.max(0,(seconds-elapsed)*speed);
}

export function timeAt(d,stops,speed){
  let t=d/speed;
  for(const s of stops){
    if(s.d>=d-EPS)break;
    t+=s.seconds;
  }
  return t;
}

export function timeContacts(events,stops,speed){
  return events.map(e=>{
    const time=timeAt(e.d,stops,speed);
    return {...e,time,duration:timeAt(e.exit,stops,speed)-time};
  });
}

// Reserve enough travel for the full body to clear a plate. Only an isolated
// long note (or an equal-length chord) can become a hands-free pause.
function movementScore(score,cfg){
  const unit=60/cfg.bpm,contact=(SIZE+BODY_SIZE)/cfg.speed;
  const groups=groupOnsets(score.notes),notes=[],holds=[];
  let removed=0;
  for(const [i,group] of groups.entries()){
    const first=group[0],next=groups[i+1]?.[0].beat??score.beats;
    const duration=Math.min(first.length,next-first.beat)*unit;
    const pause=duration-contact;
    const wait=pause>=.18&&group.every(n=>Math.abs(n.length-first.length)<EPS)?pause:0;
    for(const n of group)notes.push({...n,beat:n.beat-removed,length:n.length-wait/unit});
    if(wait){
      holds.push({ids:group.map(n=>n.id),seconds:wait,beat:first.beat});
      removed+=wait/unit;
    }
  }
  const measures=score.measures?.map(m=>{
    const moveBeat=b=>b-holds.reduce((s,h)=>s+Math.max(0,Math.min(h.seconds/unit,b-h.beat-contact/(2*unit))),0);
    return {...m,beat:moveBeat(m.beat),end:moveBeat(m.end)};
  });
  return {moving:{...score,notes,beats:score.beats-removed,measures},holds};
}

function restoreClock(base,score,cfg,holds){
  if(!complete(base.report,base.goal))return null;
  const windows=[],stops=[];
  for(const h of holds){
    const hits=h.ids.map(id=>base.report.matched.get(id));
    const tiles=hits.map(e=>e.tile);
    let lo=Math.max(...hits.map(e=>e.d)),hi=Math.min(...hits.map(e=>e.exit));
    // A short approach note can still sound when the long note starts.
    // Wait only after it releases, and away from any graze at a corner.
    for(const e of base.events){
      if(hits.includes(e)||e.exit<=lo||e.d>=hi)continue;
      if(e.d<lo)lo=Math.max(lo,e.exit);
      else hi=Math.min(hi,e.d);
    }
    if(hi-lo<1-EPS||hits.some(e=>e.endInside||Math.abs(e.duration-(SIZE+BODY_SIZE)/cfg.speed)>.08))return null;
    windows.push({lo,hi,tiles,h,latest:hi-.5});
  }
  // Reserve room from the end backwards as well. Otherwise the last few
  // consecutive holds can leave just three cells for the final key press.
  const minLeg=cfg.speed>8.5?Math.ceil(.25*cfg.speed):0;
  let latest=routeLength(base.segs);
  for(let i=windows.length-1;i>=0;i--){
    const w=windows[i];
    w.latest=Math.max(w.lo+.5,Math.min(w.latest,latest-minLeg));
    latest=w.latest;
  }
  let elapsed=0;
  for(const {lo,hi,tiles,h,latest} of windows){
    let d=(lo+hi)/2;
    if(minLeg){
      const from=Math.max(lo+.5,(stops.at(-1)?.d??0)+minLeg);
      if(from<=latest){
        d=Math.max(from,Math.min(latest,d));
        for(const turn of base.segs.slice(1)){
          const gap=Math.abs(turn.at-d);
          if(gap<=EPS||gap>=minLeg)continue;
          const pick=[turn.at,turn.at-minLeg,turn.at+minLeg]
            .filter(v=>v>=from&&v<=latest)
            .sort((a,b)=>Math.abs(a-d)-Math.abs(b-d))[0];
          if(pick!==undefined)d=pick;
        }
      }
    }
    const pressed=pressedAt(base.events,d);
    if(pressed.length!==tiles.length||!tiles.every(t=>pressed.includes(t)))return null;
    const {x,y}=locate(base.segs,d),start=d/cfg.speed+elapsed;
    stops.push({d,x,y,tiles,beat:h.beat,seconds:h.seconds,start,end:start+h.seconds});
    elapsed+=h.seconds;
  }
  const events=timeContacts(base.events,stops,cfg.speed);
  const written=new Map(targets(score,cfg).map(n=>[n.id,n]));
  const goal=base.goal.map(n=>({...written.get(n.id),d:n.d}));
  const report=compare(goal,events,routeLength(base.segs));
  if(!complete(report,goal))return null;
  const duration=timeAt(routeLength(base.segs),stops,cfg.speed);
  return {...base,events,goal,report,stops,duration};
}

// Splitting a good continuous run at a hold can create a very short tap.
// Try folding the same music around those holds without trading off accuracy.
function improveHolds(result,score,moving,cfg,holds){
  const initial=result.plan,len=routeLength(initial.segs);
  const minGap=p=>{
    const cuts=[...p.segs.map(s=>s.at),...p.stops.map(s=>s.d),routeLength(p.segs)].sort((a,b)=>a-b);
    return Math.min(...cuts.slice(1).map((d,i)=>d-cuts[i]).filter(x=>x>EPS));
  };
  const limit=cfg.speed*.25;
  const maxMs=timingAudit(initial,cfg).maxMs,original=usage(initial);
  // A straight fallback may play well but require hundreds of tiles in one row.
  const stretched=Math.max(original.siteWidth,original.siteHeight)>40*SIZE;
  if(cfg.speed<=8.5||(!stretched&&minGap(initial)>=limit))return result;
  const pauses=initial.stops.map(s=>s.d),base=arrange(moving,straightPath(moving,cfg),cfg);
  const candidates=[...runFolds(base,len,cfg,8,pauses),...serpentinePaths(groupOnsets(initial.goal),len,8,'wide',null,true,pauses)];
  let best=result,cost=Infinity,aligned=runningCornerAudit(initial,cfg).alignedTurns;
  for(const {path,plan:folded} of candidates){
    const raw=folded??arrange(moving,path,cfg,{probe:true});
    if(!raw||!complete(raw.report,raw.goal)||timingAudit(raw,cfg).maxMs>maxMs+EPS)continue;
    const corners=runningCornerAudit(raw,cfg);
    if(corners.blockedTurns||corners.cornerDuals||corners.cornerRapid||corners.cornerBursts)continue;
    const plan=restoreClock(raw,score,cfg,holds);
    if(!plan||minGap(plan)<limit)continue;
    const stats=usage(plan);
    if(stats.tiles>original.tiles)continue;
    if(stretched?Math.max(stats.siteWidth,stats.siteHeight)>=Math.max(original.siteWidth,original.siteHeight)
                :stats.siteArea>original.siteArea*1.15)continue;
    const rank=stats.siteArea+stats.turns*SIZE*SIZE*4+Math.max(stats.siteWidth,stats.siteHeight)**2*.09;
    if(corners.alignedTurns<aligned||(corners.alignedTurns===aligned&&rank<cost)){
      aligned=corners.alignedTurns;
      cost=rank;
      best={...result,name:'停步折返路线',plan,path,stats};
    }
  }
  return best;
}

export function planStops(score,cfg,options={},lockedTiles=null){
  const {moving,holds}=movementScore(score,cfg);
  if(!holds.length)return null;
  if(lockedTiles){
    // A manual edit keeps the selected folds. Recheck the physical contacts
    // before assigning the clock, including release of the previous note.
    const selected=planStops(score,cfg,options);
    if(!selected)return null;
    const raw=selected.plan,events=simulate(lockedTiles,raw.segs,cfg);
    const plan=restoreClock({...raw,events,tiles:lockedTiles,report:compare(raw.goal,events)},score,cfg,holds);
    return plan?{...selected,plan,feasible:!runningCornerAudit(plan,cfg).blockedTurns,stats:usage(plan)}:null;
  }
  const straight=straightPath(moving,cfg);
  const base=arrange(moving,straight,cfg);
  const direct={plan:base,path:straight,baseline:usage(base),feasible:true,name:'直线跑砖'};
  const directPlan=restoreClock(base,score,cfg,holds);
  const pauses=directPlan?.stops.map(s=>s.d)??[];
  // Switching direction at a scheduled pause is fine. Avoid a separate
  // short tap next to a pause, including after placement refinements.
  const safeGaps=plan=>plan&&!plan.segs.slice(1).some(s=>plan.stops.some(h=>{
      const gap=Math.abs(h.d-s.at);
      return gap>EPS&&gap<cfg.speed*.25-EPS;
  }));
  const canStop=raw=>safeGaps(restoreClock(raw,score,cfg,holds));
  const tries=options.straight?[direct]:[autoPlanRoute(moving,cfg,{...options,base,pauses,canStop}),direct];
  for(const result of tries){
    if(!result.feasible)continue;
    const plan=result===direct?directPlan:restoreClock(result.plan,score,cfg,holds);
    if(plan){
      if(cfg.speed>8.5&&!safeGaps(plan))continue;
      const timed={...result,name:result.name+' · 自动停步',plan,shared:usage(plan).reused>0,hand:false,handStats:null};
      return options.straight?timed:improveHolds(timed,score,moving,cfg,holds);
    }
  }
  return null;
}
