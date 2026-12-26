import fs from 'node:fs'
import assert from 'node:assert/strict'
import * as T from 'three'
import {parseGCode} from './gcode.mjs'
import {createTrail} from './trail.mjs'

// Cura cylinder fixture, including startup purge, final homing and dwell.
const source=fs.readFileSync(process.argv[2],'utf8'),job=await parseGCode(source)
const area=Math.PI*1.75**2/4,total=1897.72522,cut=.18*total,prime=25
const close=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' vs '+b)
close(job.prime,prime);close(job.filament,total+prime)
const trail=createTrail(new T.Vector3(.238856,-.015475,.163)),fx=trail.failure
trail.load(job)
const {layers,shell,caps}=job.model
const final=layers.at(-1),triangles=(final.shellEnd+final.capEnd-final.capStart)/3
const originalTriangles=(job.prints-job.primePrints)*48
console.log({layers:layers.length,runs:new Set(layers.map(l=>l.shellEnd)).size,triangles,originalTriangles})
assert.equal(layers.length,153);assert(triangles<originalTriangles*.1)
for(const layer of layers){
  trail.show({complete:layer.start+job.primePrints+1})
  assert.equal(trail.solid.children[0].count,1)
  assert.equal(trail.solid.userData.completedMoves,layer.start)
}
trail.show(job.sample(job.duration))
assert.equal(shell.drawRange.count,shell.index.count)
assert.equal(caps.drawRange.start,final.capStart)
assert.equal(trail.solid.children[0].count,0)
const start=fx.trigger('stuck',job,0),finish=job.atFilament(job.filament)
const show=t=>{const p=job.sample(t);trail.show(p,t);return p}
const cutPt=show(start)
close(cutPt.filament,prime+cut)
console.log({start,finish,duration:job.duration,prints:job.prints,cut,initialGrams:fx.massAt(prime+cut)})
// Measure rendered triangles in mm using surface flux along X.
const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),o=new T.Vector3()
function measure(){
  const joint=fx.root.children[0],skin=joint.children[0].children[0]
  if(!joint.visible)return 0
  skin.updateWorldMatrix(true,false);o.setFromMatrixPosition(skin.matrixWorld)
  const positions=skin.geometry.getAttribute('position'),n=skin.geometry.drawRange.count
  assert(n>0&&n<=positions.count&&n%3===0)
  const vertex=(v,i)=>v.fromBufferAttribute(positions,i).applyMatrix4(skin.matrixWorld).sub(o).multiplyScalar(1000)
  let result=0
  for(let i=0;i<n;i+=3){
    vertex(a,i);vertex(b,i+1);vertex(c,i+2)
    result+=(a.x+b.x+c.x)*((b.y-a.y)*(c.z-a.z)-(b.z-a.z)*(c.y-a.y))
  }
  return Math.abs(result)/6
}
function play(check){
  for(let i=0;i<=Math.ceil(job.duration*60);i++){
    const t=Math.min(job.duration,i/60),p=show(t)
    if(t<start){assert(!fx.root.visible);continue}
    assert.equal(trail.purge.children[0].count,1)
    assert.equal(trail.solid.userData.completedMoves+trail.solid.children[0].count,cutPt.complete-1)
    trail.piece.updateMatrixWorld(true)
    assert(fx.root.visible&&trail.piece.matrixWorld.elements.every(Number.isFinite))
    check(t,p,i)
  }
}
let err=0,flowErr=0,checks=0,prev=0,prevT=start,prevVol=0
const bond=trail.purge.position.clone().add(new T.Vector3(-cutPt.y,cutPt.z,-cutPt.x).multiplyScalar(.001))
const pos=new T.Vector3(),rot=new T.Quaternion(),contact=new T.Vector3()
let extension=0,angleError=0,peakSwing=0,frames=0
play((t,p,i)=>{
  const joint=fx.root.children[0],skin=joint.children[0].children[0]
  if(joint.visible){
    joint.getWorldPosition(pos);skin.getWorldQuaternion(rot)
    const offset=contact.copy(bond).applyMatrix4(trail.piece.matrixWorld).sub(pos).multiplyScalar(1000)
    const reach=offset.length(),expected=Math.cbrt(1+fx.buildupAt(p.filament))-1
    assert(Math.abs(offset.y)<1e-8&&reach>=extension-1e-8)
    assert(reach>=expected*.31-1e-8&&reach<=expected*.5+1e-8)
    extension=reach
    angleError=Math.max(angleError,rot.angleTo(trail.piece.quaternion))
    peakSwing=Math.max(peakSwing,rot.angleTo(new T.Quaternion()))
    frames++
  }
  if(i%15&&t!==job.duration)return
  if(joint.visible&&i%60===0){
    const verts=skin.geometry.attributes.position
    for(let j=0;j<skin.count;j++){
      a.fromBufferAttribute(verts,j).applyMatrix4(skin.matrixWorld).sub(pos).multiplyScalar(1000)
      if(a.y<0)continue
      const metal=a.y>=6.9?8:a.y>=2.4?6+.375*(a.y-2.4):a.y>=2.225?2.07:.46+.27*a.y
      assert(Math.hypot(a.x,a.z)>=metal,'plastic entered nozzle at '+t+' s')
    }
  }
  const expected=(p.filament-prime-cut)*area,value=measure()
  err=Math.max(err,Math.abs(value-expected));checks++
  flowErr=Math.max(flowErr,Math.abs((value-prevVol-(expected-prev))/(t-prevT)))
  prevVol=value;prev=expected;prevT=t
  close(value,expected);close(fx.buildupAt(p.filament),value)
})
console.log('BOND',{frames,extension,angleError,peakSwing})
assert(frames>1000&&peakSwing>.01&&extension>4&&angleError<1e-7)
for(const pct of [18,25,50,75,100]){
  const t=job.atFilament(prime+total*pct/100),p=show(t)
  console.log('model %',pct,'time',t.toFixed(3),'actual mm3',measure().toFixed(4),'flow',p.flow.toFixed(2))
  close(measure(),area*total*(pct/100-.18))
}
// Recompute wall flow from successive absolute XY/E commands, independently
// of the player's interpolation, then measure a central slice of each move.
const found=new Set()
let feed=0,x=0,y=0,e=0
for(const line of source.split(/\r?\n/)){
  if(!/^G[01] /.test(line))continue
  const w=Object.fromEntries([...line.matchAll(/([XYEF])(-?[\d.]+)/g)].map(m=>[m[1],Number(m[2])]))
  feed=w.F??feed
  const d=Math.hypot((w.X??x)-x,(w.Y??y)-y)
  if(w.E>e&&e>cut&&d>0&&!found.has(feed)&&[24000,27372.3].includes(feed)){
    const target=area*(w.E-e)*feed/(60*d)
    const t1=job.atFilament(prime+e+.2*(w.E-e)),t2=job.atFilament(prime+e+.8*(w.E-e))
    show(t1);const before=measure();const p=show(t2)
    const rate=(measure()-before)/(t2-t1)
    close(rate,target);close(p.flow,target);found.add(feed)
    console.log('wall',feed/60,'mm/s, predicted vs rendered mm3/s',target,rate)
  }
  x=w.X??x;y=w.Y??y;e=w.E??e
  if(found.size===2)break
}
assert.equal(found.size,2)
for(const ratio of [.25,1,5]){
  fx.massScale=ratio
  for(const t of [finish,finish+2,finish+11,job.duration]){show(t);close(measure(),area*(total-cut))}
}
console.log('STUCK', {checks,err,flowErr,final:measure(),meanFlow:measure()/(finish-start)})
fx.massScale=1
close(fx.trigger('loose',job,0),start)
const centre=new T.Vector3()
job.printedAt(cutPt,(a,b,e)=>{centre.addScaledVector(a,e/2/cut);centre.addScaledVector(b,e/2/cut)})
centre.multiplyScalar(.001).add(trail.purge.position)
let angle=0,travel=0
play((t,p)=>{
  close(fx.massAt(p.filament),cut*area*.00124)
  const piece=trail.piece
  angle=Math.max(angle,new T.Vector3(0,1,0).angleTo(new T.Vector3(0,1,0).applyQuaternion(piece.quaternion))*180/Math.PI)
  travel=Math.max(travel,centre.clone().applyMatrix4(piece.matrixWorld).distanceTo(centre)*1000)
})
const rope=fx.root.children[0]
assert(rope.count>=31999&&travel>0&&angle>0&&rope.instanceMatrix.array.every(Number.isFinite))
assert(fx.strandHits>0)
assert(rope.position.toArray().every(Number.isFinite))
console.log('LOOSE',{angle,travel,grams:fx.massAt(job.filament),strands:rope.count,strandHits:fx.strandHits,...fx.strandContacts})
// Mid-job release. Compare the same part and skin in world coordinates before
// and after switching; the next net E must form spaghetti, not a new cylinder.
fx.trigger('stuck',job,0)
const release=job.atFilament(prime+total*.50)
const snap=t=>{
  show(t);trail.piece.updateMatrixWorld(true);fx.root.updateMatrixWorld(true)
  return [trail.piece.matrixWorld.clone(),fx.root.children[0].children[0].children[0].matrixWorld.clone()]
}
const diff=(m,n)=>Math.max(...m.elements.map((x,i)=>Math.abs(n.elements[i]-x)))
const before=snap(release),frozen=measure(),mass=fx.massAt(job.sample(release).filament)
fx.trigger('loose',job,release)
const after=snap(release),shift=Math.max(...after.map((m,i)=>diff(m,before[i])))
assert(shift<1e-10);assert(fx.released&&!fx.stuck);close(measure(),frozen)
const local=before[0].clone().invert().multiply(before[1])
let slipAfter=0
for(let i=1;i<=600;i++){
  const [body,mesh]=snap(release+i/60)
  slipAfter=Math.max(slipAfter,diff(body.invert().multiply(mesh),local))
  assert.equal(trail.solid.userData.completedMoves+trail.solid.children[0].count,cutPt.complete-1)
}
assert(slipAfter<1e-9);close(measure(),frozen);close(fx.massAt(job.filament),mass)
const later=snap(release+10),hits=fx.hits
const strands=fx.root.children[1],lineHits=fx.strandHits
const matrices=()=>strands.instanceMatrix.array.slice(0,strands.count*16)
const original=matrices()
assert(fx.root.children[1].count>0)
snap(release-1);assert(fx.stuck);assert(measure()<frozen);assert.equal(fx.root.children[1].count,0)
const replay=snap(release+10)
assert(replay.every((m,i)=>diff(m,later[i])<1e-8));assert.equal(fx.hits,hits)
assert.deepEqual(matrices(),original);assert.equal(fx.strandHits,lineHits)
// Jog across an old segment. Move the pile and bend only nearby vertices.
const target=Math.floor(strands.count/3),tool=new T.Vector3(),m=new T.Matrix4()
const initialOffset=strands.position.clone()
strands.getMatrixAt(target,m);tool.setFromMatrixPosition(m).applyQuaternion(strands.quaternion).add(initialOffset)
tool.y=Math.max(0,tool.y-.45);tool.z-=3
for(let i=0;i<30;i++){tool.z+=.2;fx.jog(0,100,.002,tool)}
trail.show(job.sample(release+10),release+10,tool)
const dragged=matrices();let changed=0
for(let i=0;i<strands.count;i++)if(dragged[i*16+14]!==original[i*16+14])changed++
assert(strands.position.distanceTo(initialOffset)>0);assert(changed>1&&changed<strands.count)
console.log('STRAND',{lineHits,changed,total:strands.count})
console.log('RELEASE',{shift,slipAfter,hits,mass,frozen})
