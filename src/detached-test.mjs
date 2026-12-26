import * as T from 'three'
import {parseGCode} from './gcode.mjs'
import {createTrail} from './trail.mjs'
import assert from 'node:assert/strict'
const anchor=new T.Vector3(.23,-.015,.16),trail=createTrail(anchor),piece=trail.piece
const up=new T.Vector3(0,1,0)
async function caseOf(side,height,ratio){
  const r=side/2,lines=['M83','G0 X'+(-r)+' Y'+(-r)+' F6000']
  const layers=Math.round(height/.2)
  for(let j=1;j<=layers;j++){
    lines.push('G0 Z'+(j*.2))
    for(const [x,y] of [[r,-r],[r,r],[-r,r],[-r,-r]])lines.push('G1 X'+x+' Y'+y+' E'+6/layers)
  }
  lines.push('G1 Y80 E1','G1 X80 E1','G4 S4')
  const job=await parseGCode(lines.join('\n'),'center')
  const time=job.atFilament(24-1e-7)
  trail.load(job);trail.failure.massScale=ratio
  trail.failure.trigger('loose',job,time)
  const centre=anchor.clone().add(new T.Vector3(0,height/2000,0))
  let tilt=0,peak=0,slide=0,angle=0,lowest=Infinity
  for(let i=0;i<=6*240;i++){
    const t=time+i/240
    trail.show(job.sample(t),t);piece.updateMatrixWorld(true)
    const pos=centre.clone().applyMatrix4(piece.matrixWorld).sub(anchor).multiplyScalar(1000)
    const normal=up.clone().applyQuaternion(piece.quaternion)
    angle=Math.acos(Math.min(1,Math.max(-1,normal.y)))*180/Math.PI
    const localUp=up.clone().applyQuaternion(piece.quaternion.clone().invert())
    const clearance=pos.y-Math.abs(localUp.y)*(height-.2)/2-r*(Math.abs(localUp.x)+Math.abs(localUp.z))-.1
    lowest=Math.min(lowest,clearance)
    tilt=Math.max(tilt,angle);peak=Math.max(peak,clearance);slide=Math.max(slide,Math.hypot(pos.x,pos.z))
  }
  console.log(side,height,ratio,'peak',peak.toFixed(2),'tilt',tilt.toFixed(2),'final angle',angle.toFixed(2),'slide',slide.toFixed(2),'lowest',lowest.toFixed(2),'moving',trail.failure.moving)
  assert(lowest>-.01,'part below platform')
  assert(!trail.failure.moving,'part did not settle')
  const atRest=piece.matrixWorld.clone()
  for(const offset of [2.3,6]){
    trail.show(job.sample(time+offset),time+offset);piece.updateMatrixWorld(true)
  }
  assert(piece.matrixWorld.elements.every((v,i)=>Math.abs(atRest.elements[i]-v)<1e-8),'seek changed resting pose')
  return {tilt,peak,angle,slide}
}
for(const [s,h] of [[60,1],[10,36],[24,24]]){
  const light=await caseOf(s,h,.25),normal=await caseOf(s,h,1),heavy=await caseOf(s,h,5)
  assert(light.slide>normal.slide&&normal.slide>heavy.slide)
  assert(light.peak>normal.peak&&normal.peak>heavy.peak)
  if(s===60)assert(light.tilt<20&&normal.tilt<light.tilt&&heavy.tilt<normal.tilt)
  if(s===10)assert(Math.abs(normal.angle-90)<1)
  if(s===24)assert(light.tilt>90&&heavy.tilt<10)
}
