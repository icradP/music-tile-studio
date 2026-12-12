import {timingAudit,turnClearance,TURN_MARGIN} from './timing.js';
import {compileLand,rasterizeRegion} from './land.js';
import {BODY_SIZE,siteBounds} from './runner.js';
import {complete} from './route-improve.js';
import {handAudit,violations} from './hand-plan.js';
import {controlSheet} from './controls.js';
import {metrics,pressureSpans,routeLength} from './model.js';
import {timeContacts} from './stop-plan.js';
import {usage} from './compact.js';
import {inspectionBars} from './route-view.js';
export function constructionData(title,score,cfg,result){
 const p=result.plan,ms=1000/cfg.speed,controls=controlSheet(result.path,p.tiles,cfg,p.events,p.stops);
 const contacts=pressureSpans(p.tiles,p.segs,cfg);
 const audit=result.hand?handAudit(score,cfg,p):null,issues=audit&&result.limits?violations(audit,result.limits):[];
 const land=result.region?compileLand(result.region.rows?result.region:rasterizeRegion(result.region)):null;
 const bodyInRegion=land?land.legalPath(result.path):null;
 const tilesInRegion=land?p.tiles.every(land.tile):null;
 const turns=turnClearance(p,cfg);
 const pauses=new Set(p.stops?.map(h=>h.d));
 turns.turnsAtStops=p.segs.slice(1).filter(s=>pauses.has(s.at)).length;
 if(!(audit&&result.limits)&&turns.blockedTurns)issues.push('跑步转弯需留空或正对单砖');
 const valid=tilesInRegion!==false&&bodyInRegion!==false&&controls.verified&&complete(p.report,p.goal)&&!issues.length;
 return {title,...(cfg.speed>8.5?{turnClearance:{margin:TURN_MARGIN,...turns}}:{}),physicsVersion:p.stops?4:3,...(result.region?{region:result.region}:{}),runner:{shape:'square',width:BODY_SIZE,height:BODY_SIZE,waypointAnchor:'center',triggerWidth:BODY_SIZE,edgeTolerance:0,contactRule:'positive-area'},
  siteBounds:siteBounds(result.path,p.tiles),solverStatus:valid?(result.feasible===false?'unknown':'feasible'):'unverified',issues,units:'小格（每 4 小格 = 1 砖，地砖坐标按 2 小格 = 半砖步进）；左上角为砖坐标，X 向右、Y 向下',tileStep:2,settings:{...cfg,width:BODY_SIZE,edge:0},...(score.scoreSource?{scoreSource:score.scoreSource}:{}),...(score.tileTranspose?{tileTranspose:score.tileTranspose}:{}),beats:score.beats,...(result.hand?{planningLimits:result.limits,handAudit:audit&&{...audit,phrases:undefined}}:{}),
  ...(score.adaptation?{adaptation:score.adaptation}:{}),planningPreference:result.preference??'timing',timing:timingAudit(p,cfg),stats:usage(p),straightBaseline:result.baseline,previous:result.previous,
  check:{bodyInRegion,tilesInRegion,controlsReplayed:controls.verified,targets:p.goal.length,triggers:p.events.length,missing:p.report.missing.length,extra:p.report.extra.length,split:p.report.split.length,
    meanAbsoluteMs:metrics(p,cfg).mean,maxAbsoluteMs:Math.max(0,...p.goal.map(n=>p.report.matched.has(n.id)?Math.abs(n.d-p.report.matched.get(n.id).d)*ms:0))},
  ...(score.voiceConversion?{voiceConversion:score.voiceConversion}:{}),...(score.arrangement?{arrangement:score.arrangement}:{}),...(score.texture?{texture:score.texture}:{}),
  ...(p.stops?{stops:p.stops,durationSeconds:p.duration}:{}),
  plateContacts:(p.stops?timeContacts(contacts,p.stops,cfg.speed):contacts).map(e=>({tile:e.tile,pitch:e.pitch+1,pressSeconds:e.time,pressDistance:e.d,releaseAfterSeconds:e.endInside&&e.exit===routeLength(p.segs)?null:p.stops?e.time+e.duration:e.exit/cfg.speed,heldAtEnd:e.endInside&&e.exit===routeLength(p.segs)})),
  phrases:result.phrases||[],tiles:p.tiles,path:result.path,
  segments:controls.runs,junctions:controls.junctions,
  measures:inspectionBars(score,p,cfg).map(b=>({bar:b.bar,from:b.d,until:b.until,visits:b.visits.map(e=>e.tile)})),
  onsets:p.goal.map(n=>{const e=p.report.matched.get(n.id);return {note:n.id,beat:n.beat,...(n.sourceBeat!==undefined?{sourceBeat:n.sourceBeat,sourceLength:n.sourceLength}:{}),length:n.length,pitch:n.pitch+1,part:n.part,...(n.parts?{parts:n.parts}:{}),...(n.written?{written:n.written.map(({hand,voice,midi,label,beat,length,tileMidi,alteration})=>({...(tileMidi!==undefined?{tileMidi,alteration}:{}),staff:hand+1,voice,midi,measure:label,beat,length}))}:{}),goalSeconds:n.time,actualSeconds:e?.time??null,tile:e?.tile??null}})};
}
