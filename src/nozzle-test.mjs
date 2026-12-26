import * as T from 'three'
import assert from 'node:assert/strict'
import {detached} from './detached.mjs'
import {parseGCode} from './gcode.mjs'
import {rubChance,rubThreshold} from './nozzle.mjs'

// Constant speed so a hit can be distinguished from vibration at corners.
async function pass(speed,z,ratio=1,offset=0,inner=false,dwell=1,grams=.045){
  const path=['M83','G0 X-10 Y-10 F6000']
  for(let i=1;i<=25;i++)path.push('G0 Z'+i*.2,'G1 X10 E.15','G1 Y10 E.15','G1 X-10 E.15','G1 Y-10 E.15')
  const x=inner?3:30
  path.push('G0 X'+(-x)+' Y'+offset+' Z'+z,'G4 S'+dwell,'G1 X'+x+' F'+speed*60)
  const job=await parseGCode(path.join('\n'),'center'),t=job.duration-2*x/speed,cut=job.sample(t)
  const release={cut,matrix:new T.Matrix4(),prior:new T.Matrix4(),rotation:new T.Quaternion(),spin:new T.Vector3()}
  const part=new T.Group(),body=detached(job,t,cut,new T.Vector3(),grams,release)
  let peak=0,travel=0,twist=0,air=0
  const up=new T.Vector3()
  for(let i=0;i<=Math.floor((job.duration-t)*240);i++){
    body.sample(t+i/240,ratio);body.pose(part)
    const centre=new T.Vector3(0,.0025,0).applyQuaternion(part.quaternion).add(part.position).multiplyScalar(1000)
    up.set(0,1,0).applyQuaternion(part.quaternion.clone().invert())
    air=Math.max(air,centre.y-2.4*Math.abs(up.y)-10*(Math.abs(up.x)+Math.abs(up.z))-.2)
    travel=Math.max(travel,-centre.z);peak=Math.max(peak,centre.y-2.5);twist=Math.max(twist,Math.abs(part.rotation.y))
  }
  console.log(speed,z,offset,ratio,'hits',body.hits,'travel',travel,'peak',peak,'air',air)
  return {travel,peak,twist,air,hits:body.hits}
}
const slow=await pass(50,.4),fast=await pass(650,.4),heavy=await pass(650,.4,5)
const high=await pass(650,6),hollow=await pass(100,.4,1,0,true),graze=await pass(500,.5,1,11.2)
assert(slow.hits&&slow.travel>5)
assert(fast.hits&&fast.peak>1&&fast.peak>heavy.peak&&fast.peak>slow.peak)
assert(!high.hits&&!hollow.hits)
assert(graze.hits&&graze.twist>.01)
const flush=await pass(100,5)
assert(flush.hits&&flush.travel>5&&flush.peak<1)
// Clear the solid tip, so only a successful probabilistic catch can push.
const skim=await pass(50,5.35)
assert(skim.hits&&skim.travel>1&&skim.air<.1)
// Even gram-scale prints should slide visibly, without losing mass response.
const slides=[]
for(const grams of [.25,1,5])slides.push(await pass(50,5.35,1,0,false,1,grams))
assert(slides[0].travel>slides[1].travel&&slides[1].travel>slides[2].travel)
assert(slides[1].travel>2&&slides.every(s=>s.air<.1))
let caught=0,launched=0
for(let i=0;i<10;i++){
  const flick=await pass(650,5.35,1,0,false,1+i*.01)
  if(!flick.hits){assert(flick.travel<.001);continue}
  caught++
  assert(flick.travel>1)
  if(flick.air>.1)launched++
}
assert(caught>0&&launched>0)
for(const gap of [0,.25,.5,.75,1,1.5]){
  let count=0
  for(let i=1;i<=100000;i++)if(rubThreshold(i)<rubChance(gap))count++
  console.log('Gap mm',gap,'contact %',count/1000)
  assert(Math.abs(count/100000-Math.max(0,1-gap))<.005)
}
