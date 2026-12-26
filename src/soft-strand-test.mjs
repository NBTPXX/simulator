import {Vector3 as V} from 'three'
import assert from 'node:assert/strict'
import {softStrand} from './soft-strand.mjs'
const line=softStrand(64,1)
line.reset(new V(-20,10,0))
for(let i=1;i<=40;i++)line.append(new V(i-20,10,0))
const run=n=>{while(n--)line.settle(1/240,false)}
run(6)
assert(Math.abs(line.offset.y+9810*.025**2/2)<1e-8)
run(120)
const hit=()=>line.sweep(new V(0,0,-.5),new V(0,0,.5))
hit();run(1)
assert(line.offset.z>0&&line.points[20].z>0)
assert.equal(line.points[0].z,0)
const saved=line.snapshot()
run(160)
assert.equal(line.points[20].z,0)
const final=line.offset.clone()
assert(final.z>0)
for(const _ of line.restore(saved)){}
run(160)
assert.deepEqual(line.offset,final)
assert.equal(line.points[20].z,0)
console.log('PASS gravity, common impulse, local recovery, replay',final)

const coil=softStrand(400,1)
coil.reset(new V(3,.22,0))
for(let i=1;i<=400;i++)coil.append(new V(3*Math.cos(i*Math.PI/10),.22+i*.022,3*Math.sin(i*Math.PI/10)))
for(let i=0;i<100;i++)coil.settle(1/240,false)
for(let j=-5;j<5;j++){
  coil.sweep(new V(3,8,j*.6),new V(3,8,j*.6+.6))
  coil.settle(1/240,false)
}
const tilted=coil.snapshot()
function land(){
  for(let i=0;i<240;i++)coil.settle(1/240,false)
  const tilt=Math.acos(new V(0,1,0).applyQuaternion(coil.rotation).y)*180/Math.PI
  assert(Math.abs(tilt-90)<5)
  for(let i=0;i<=400;i++)assert(coil.world(i,new V()).y>=.21999)
  return tilt
}
const tilt=land()
for(const _ of coil.restore(tilted)){}
assert.equal(land(),tilt)
console.log('PASS tip over, bed contact, replay',tilt)
