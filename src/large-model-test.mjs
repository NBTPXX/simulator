import fs from 'node:fs'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {parseGCode} from './gcode.mjs'
import {createTrail} from './trail.mjs'

// Pass the original 636-layer Magazine _ABS_3h22m.gcode as argv[2].
const job=await parseGCode(fs.readFileSync(process.argv[2],'utf8'))
assert.equal(job.prints,315498)
assert(job.model,'unexpected fallback to per-move rendering')
const {layers,shell,caps,maxMoves}=job.model
assert.equal(layers.length,636)
let bytes=0
for(const geo of [shell,caps]){
  for(const attr of [geo.index,geo.attributes.normal,geo.attributes.position]){
    assert.equal(attr.array.byteLength,attr.array.buffer.byteLength)
    bytes+=attr.array.byteLength
  }
  for(const idx of geo.index.array)assert(idx<geo.attributes.position.count)
}
assert(bytes<=96*1024*1024)
const trail=createTrail(new Vector3())
trail.load(job)
const [live,body,cap]=trail.solid.children
assert.equal(live.instanceMatrix.count,maxMoves)
for(const i of [0,1,489,490,491,635,300,0,635]){
  const start=layers[i].start,end=layers[i+1]?.start??job.prints
  const complete=Math.floor((start+end)/2)
  trail.show({complete})
  assert.equal(trail.solid.userData.completedLayers,i)
  assert.equal(live.count,complete-start)
  assert.equal(body.visible,i>0);assert.equal(cap.visible,i>0)
  assert.equal(shell.drawRange.count,layers[i-1]?.shellEnd??0)
  if(i)assert.equal(caps.drawRange.start,layers[i-1].capStart)
}
for(const time of [3900,1800,job.duration]){
  const p=job.sample(time)
  trail.show(p,time)
  assert.equal(trail.solid.userData.completedMoves+live.count,p.complete)
  console.log({time,merged:trail.solid.userData.completedLayers,live:live.count,moves:p.complete})
}
assert.equal(live.count,0)
assert.equal(shell.drawRange.count,shell.index.count)
assert.equal(trail.solid.userData.completedLayers,636)
console.log({bytes,maxMoves,triangles:(shell.drawRange.count+caps.drawRange.count)/3,original:job.prints*48})
