import * as T from 'three'
import assert from 'node:assert/strict'
import {nozzleContacts} from './nozzle.mjs'
import {softStrand} from './soft-strand.mjs'
const v=(...args)=>new T.Vector3(...args),origin=v(),centre=v(),q=new T.Quaternion(),inv=new T.Quaternion()
const wall=nozzleContacts()
for(let y=.1;y<5;y+=.2)for(let i=0;i<4;i++){
  const p=[-5,5,5,-5],z=[-5,-5,5,5],j=(i+1)%4
  wall.strand(v(p[i],y,z[i]),v(p[j],y,z[j]))
}
const body={support:(x,z,low,high)=>wall.support(x,z,low,high,centre,origin,inv),
  local:p=>p.clone().sub(origin).applyQuaternion(inv),worldPoint:(out,p)=>out.copy(p).applyQuaternion(q).add(origin)}
assert.equal(body.support(0,0,.22,10),.22)
assert(body.support(5,0,.22,10)>5)

const line=softStrand(2,1,body)
line.reset(v(3,8,0));line.append(v(7,8,0))
const run=n=>{while(n--)line.settle(1/240,true)}
run(120)
assert(line.landings>0)
assert(line.offset.y+8>5&&line.offset.y+8<6)
assert.equal(line.points[0].y,line.points[1].y)
origin.x=30
run(120)
assert(Math.abs(line.offset.y+8-.22)<1e-6)
console.log('PASS whole strand supported by rim, released onto bed')

// Feeding the bottom of a vertical wall must never turn it into a staircase.
origin.setScalar(0)
const pile=softStrand(128,3,body)
pile.reset(v(-10,.22,0));pile.append(v(-8,.22,0))
pile.settle(1/240,false)
for(let i=0;i<120;i++){
  pile.append(v(-5,.22,i%2))
  pile.settle(1/240,false)
  assert(Math.abs(pile.world(0,v()).y-.22)<1e-8)
}
assert.equal(pile.landings,0)
console.log('PASS low extrusion against a side wall, no cumulative lift')
