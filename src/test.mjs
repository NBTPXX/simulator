import * as T from 'three'
import {createTrail,traceAnchor} from './trail.mjs'
import {parseGCode} from './gcode.mjs'
import assert from 'node:assert/strict'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import fs from 'fs'
import mount from './mount-head.cjs'
import {shadeAssembly} from './surfaces.mjs'
import {gunzipSync} from 'three/addons/libs/fflate.module.js'
let html=fs.readFileSync('GantryMotion/Gantry.html','utf8')
const embedded=id=>Buffer.from(html.split('<script id="'+id+'" type="application/octet-stream">')[1].split('</script>')[0],'base64')
let b=embedded('model')
assert.match(embedded('modelWorker').toString('utf8'),/onmessage/)
b=Buffer.from(gunzipSync(b))
console.log('HTML bytes:',Buffer.byteLength(html))
if(!b.equals(await mount(fs.readFileSync('GantryMotion/Gantry.glb')))||html.split('</script>').length!=4) throw Error('embed')
const {scene,animations}=await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),'')
const printhead=scene.getObjectByName('printhead-1'),anchor=traceAnchor(printhead)
let instances=0
scene.traverse(o=>{if(o.isMesh){instances++;assert(o.material.flatShading||o.geometry.attributes.normal)}})
console.log('Model instances:',instances)
assert(Math.abs(anchor.y+.01547528285)<1e-7)
const mounted=printhead.getObjectByName('Stealthburner')
assert.equal(mounted.parent.name,'IDM_carriage_CNC_R19-1')
assert.equal(mounted.children.length,22)
assert.equal(mounted.children.filter(o=>o.position.x!==0).length,9)
const front=mounted.getObjectByName('stealthburner_body')
const back=mounted.children.find(o=>o.name.startsWith('Front_body_LGX_Lite'))
// Match the left/right hole rims on the shared Z=8.2 mm mounting plane.
for(const side of [-1,1])for(const part of [front,back]){
  const pos=part.geometry.attributes.position
  let hits=0
  for(let i=0;i<pos.count;i++){
    if(Math.abs(pos.getZ(i)-.0082)<1e-7&&pos.getY(i)>.068&&pos.getY(i)<.075&&
       Math.abs(pos.getX(i)+part.position.x-side*.0227)<1e-7)hits++
  }
  assert(hits>=2,part.name+' mounting holes not aligned')
}
let ductFaces=0
for(const name of ['蚊子风道前半','蚊子风道后半']){
  const geo=mounted.getObjectByName(name).geometry
  const n=geo.attributes.position.count,idx=geo.index.array,edges=new Map()
  assert(idx instanceof Uint16Array)
  ductFaces+=idx.length/3
  for(let i=0;i<idx.length;i+=3)for(let k=0;k<3;k++){
    const a=idx[i+k],b=idx[i+(k+1)%3]
    assert(a<n&&a!==b)
    const key=Math.min(a,b)*n+Math.max(a,b)
    edges.set(key,(edges.get(key)??0)+(a<b?1:-1))
  }
  assert.equal(edges.size,idx.length/2)
  assert([...edges.values()].every(balance=>balance===0))
  assert.equal(n-edges.size+idx.length/3,name.includes('前')?-26:-48)
}
assert(ductFaces<60000)
console.log('Duct triangles:',ductFaces)
const originals=new Map()
scene.traverse(o=>{if(o.isMesh)originals.set(o.geometry,[o.geometry.attributes.position,o.geometry.index.array])})
console.time('Smooth CAD meshes')
shadeAssembly(scene)
console.timeEnd('Smooth CAD meshes')
const hotend=new Set(['Revo_Heater_and_Nozzle','Revo_Voron_Heatsink','Revo_Spring'])
const flat=new Set()
for(const m of mounted.children){
  const smooth=hotend.has(m.name)
  assert.equal(m.material.flatShading,!smooth,m.name)
  if(!smooth)flat.add(m.geometry)
}
assert.equal(flat.size,19)
for(const [geo,[original,idx]] of originals){
  const {position,normal}=geo.attributes,after=geo.index.array
  if(flat.has(geo)){
    assert(!normal&&position===original&&after===idx)
    continue
  }
  assert.equal(after.length,idx.length)
  assert.equal(normal.count,position.count)
  assert(normal.array.every(Number.isFinite))
  for(let i=0;i<after.length;i++)for(let axis=0;axis<3;axis++){
    assert.equal(position.array[after[i]*3+axis],original.array[idx[i]*3+axis])
  }
}
// Test a welded octadecagonal cylinder: continuous wall, flat cap, sharp rim.
const cyl=new T.CylinderGeometry(1,1,1,18).deleteAttribute('normal').deleteAttribute('uv')
const {mergeVertices}=await import('three/addons/utils/BufferGeometryUtils.js')
const sample=new T.Mesh(mergeVertices(cyl),new T.MeshStandardMaterial({flatShading:true}))
shadeAssembly(sample)
assert(!sample.material.flatShading)
const attrs=sample.geometry.attributes
for(let i=0;i<attrs.normal.count;i++){
  const n=new T.Vector3().fromBufferAttribute(attrs.normal,i)
  const radial=new T.Vector3().fromBufferAttribute(attrs.position,i).setY(0)
  assert(Math.abs(n.y)>.99999||n.dot(radial)>.99999)
}
assert(!mounted.children.some(m=>/ISO_4762|SHCS|Washer|Threaded_Insert/i.test(m.name)))
assert(Math.abs(anchor.x-.23460645)<.000002&&Math.abs(anchor.z-.163)<.000002)
console.log('Trail plane / mm',anchor.y*1000)
const trace=createTrail(anchor)
trace.orbit(8.1);trace.flush()
assert.equal(trace.line.geometry.drawRange.count,600)
const vertices=trace.line.geometry.attributes.position
assert(Math.abs(vertices.getX(0)-.08*Math.cos(3.1*Math.PI/4))<1e-7)
assert(Math.abs(vertices.getZ(599)+.08*Math.sin(.1*Math.PI/4))<1e-7)
for(let i=0;i<4097;i++)trace.emit(i/20,0)
trace.flush();assert.equal(trace.line.geometry.drawRange.count,4097)
trace.flush();assert(!trace.line.visible)
const job=await parseGCode('G1 X10 E1 F600\nG1 Y10\nG1 Z2 E2')
trace.load(job)
const strands=trace.solid.children[0]
assert(strands.isInstancedMesh&&strands.castShadow&&strands.receiveShadow)
trace.show(job.sample(.5))
assert(trace.tip.visible&&trace.tip.castShadow&&trace.tip.receiveShadow)
assert.equal(strands.count,0)
trace.show(job.sample(1.5));assert(!trace.tip.visible);assert.equal(strands.count,1)
trace.show(job.sample(job.duration));assert.equal(strands.count,2)
trace.show(job.sample(0));assert(!trace.tip.visible&&!trace.solid.visible)
const layers=await parseGCode('G0 Z0.2 F600\nG1 X10 E1\nG1 Y10 E2\nG1 X20 Y20 E3\nG0 Z0.4\nG1 X10 E4','center')
trace.load(layers)
trace.show(layers.sample(.5))
const partial=new T.Box3().setFromObject(trace.tip,true).getSize(new T.Vector3())
assert(Math.abs(partial.x-.0004)<1e-8&&Math.abs(partial.y-.0002)<1e-8)
const [mesh,body,cap]=trace.solid.children,matrix=new T.Matrix4(),v=new T.Vector3()
for(let i=0;i<4;i++){
  trace.show({complete:i})
  mesh.getMatrixAt(i===3?0:i,matrix)
  const w=new T.Vector3().setFromMatrixColumn(matrix,0).normalize()
  let lo=Infinity,hi=-Infinity,bottom=Infinity,top=-Infinity
  const p=mesh.geometry.attributes.position
  for(let j=0;j<p.count;j++){
    v.fromBufferAttribute(p,j).applyMatrix4(matrix)
    lo=Math.min(lo,v.dot(w));hi=Math.max(hi,v.dot(w))
    bottom=Math.min(bottom,v.y);top=Math.max(top,v.y)
  }
  assert(Math.abs(hi-lo-.0004)<1e-8&&Math.abs(top-bottom-.0002)<1e-8)
  assert(Math.abs(top-(i===3?.0004:.0002))<1e-8)
}
trace.show(layers.sample(layers.duration))
assert.equal(mesh.count,0);assert.equal(trace.solid.userData.completedMoves,4)
assert(body.visible&&cap.visible&&body.castShadow&&cap.castShadow)
assert.equal(body.geometry.drawRange.count,body.geometry.index.count)
trace.show({complete:3})
assert.equal(mesh.count,0);assert.equal(trace.solid.userData.completedMoves,3)
assert.equal(body.geometry.drawRange.count,layers.model.layers[0].shellEnd)
trace.show({complete:2})
assert.equal(mesh.count,2);assert(!body.visible&&!cap.visible)
// Two independent square tubes. Probe through both holes, the gap and the
// walls; at every seek the only upper surface must be the current cut face.
const tubes=['M83']
for(const z of [.2,.4,.6,.8]){
  tubes.push('G0 Z'+z)
  for(const x of [0,20])tubes.push('G0 X'+x+' Y0','G1 X'+(x+10)+' E1','G1 Y10 E1','G1 X'+x+' E1','G1 Y0 E1')
}
const pair=await parseGCode(tubes.join('\n'),'center')
const probe=createTrail(new T.Vector3())
probe.load(pair)
const [live,wall,lid]=probe.solid.children
assert.equal(pair.model.layers[0].shellEnd,pair.model.layers.at(-1).shellEnd)
for(const done of [9,32,16,24,8,32]){
  probe.show({complete:done});probe.piece.updateMatrixWorld(true)
  const y=Math.floor(done/8)*.0002
  assert.equal(live.count,done%8)
  const hits=x=>new T.Raycaster(new T.Vector3(-.00517,.01,-x*.001),new T.Vector3(0,-1,0)).intersectObjects([wall,lid])
  for(const x of [5,15,25])assert.equal(hits(x).length,0)
  for(const x of [0,20])assert(Math.abs(hits(x)[0].point.y-y)<1e-8)
  const {wallStart,wallEnd}=pair.model.layers[0]
  for(let i=wallStart/3+1;i<wallEnd/3;i+=2)assert(Math.abs(wall.geometry.attributes.position.getY(i)-y)<1e-8)
}
console.log('PASS: separate hollow parts, shared walls and reversible height mask')
// At an inside corner of the first tube, the two flats meet at one point
// but need separate normals. The rounded outside still shares smooth normals.
{
  const {position,normal}=pair.model.shell.attributes
  const {wallStart,wallEnd}=pair.model.layers[0]
  const crease=[]
  let rounded=false
  for(let i=wallStart/3;i<wallEnd/3;i+=2){
    const x=position.getX(i),z=position.getZ(i)
    if(Math.abs(x+.0002)<1e-8&&Math.abs(z+.0002)<1e-8)
      crease.push(new T.Vector3().fromBufferAttribute(normal,i))
    if(x>0&&z>0&&Math.abs(normal.getX(i)*normal.getZ(i))>.1)rounded=true
  }
  assert.equal(crease.length,2)
  assert.equal(crease[0].dot(crease[1]),0)
  assert(rounded)
}
const mixer=new T.AnimationMixer(scene)
const jam=await parseGCode('M83\nG1 X10 E1 F600\nG1 E4 F60\nG4 S1\nG1 X20 E-1 F600')
trace.load(jam)
assert.equal(trace.failure.trigger('stuck',jam,1),1)
const mass=trace.failure.root.children[0]
trace.show(jam.sample(2),2);const firstSize=mass.scale.x
assert(firstSize>0)
const plastic=mass.children[0].children[0]
const firstSkin=plastic.positionArray.slice(0,plastic.count*3)
trace.show(jam.sample(5),5);const finalSize=mass.scale.x
assert(finalSize>firstSize)
assert(plastic.count*3>firstSkin.length)
assert(plastic.count*3<=plastic.positionArray.length)
const finalSkin=plastic.positionArray.slice(0,plastic.count*3)
trace.show(jam.sample(7),7);assert.equal(mass.scale.x,finalSize)
assert.deepEqual(plastic.positionArray.subarray(0,plastic.count*3),finalSkin)
trace.show(jam.sample(2),2)
assert.deepEqual(plastic.positionArray.subarray(0,plastic.count*3),firstSkin)
trace.load(null);assert.equal(trace.failure.root.children.length,0)
console.log('PASS: stationary extrusion, dwell and retraction')
// Same 100 mm/s move for three attached masses. Start after a dwell,
// turn 90 degrees, then brake and hold. Positions in the scene are metres.
// Isolate acceleration-induced twist from the random yaw of a growing lump.
const sway=await parseGCode('M83\nG1 X50 E30 F6000\nG4 S1\nG1 Y100\nG1 X150 E1\nG4 S4','corner')
trace.load(sway);trace.failure.trigger('stuck',sway,1)
const contact=anchor.clone().add(new T.Vector3(.11,0,.06))
const joint=trace.failure.root.children[0],lump=joint.children[0]
let previousPeak=0
for(const ratio of [.25,1,4]){
  trace.failure.massScale=ratio
  let peak=0,initialYaw=0
  for(let i=0;i<=300;i++){
    const t=1.5+i/240,pt=sway.sample(t)
    trace.show(pt,t);trace.piece.updateMatrixWorld(true)
    const tipWorld=anchor.clone().addScaledVector(joint.position,.001)
    const offset=contact.clone().applyMatrix4(trace.piece.matrixWorld).sub(tipWorld)
    assert(Math.abs(offset.y)<1e-9&&offset.length()<.001)
    const dx=joint.position.x+pt.y,dz=joint.position.z+pt.x
    assert(joint.quaternion.equals(trace.piece.quaternion))
    assert.equal(lump.position.x,0);assert.equal(lump.position.z,0)
    assert(Math.abs(dx)+Math.abs(dz)<1e-8)
    if(i<=239){
      if(!i)initialYaw=trace.piece.rotation.y
      const angle=Math.abs(trace.piece.rotation.y-initialYaw)
      assert(angle>=peak-1e-10&&angle<.056);peak=angle
    }
  }
  assert(peak>previousPeak);previousPeak=peak
  trace.show(sway.sample(4),4);const stopped=joint.quaternion.clone()
  trace.show(sway.sample(7),7);assert(!trace.failure.moving)
  assert(stopped.angleTo(joint.quaternion)<1e-6)
  console.log('Adhesion test:',ratio,'×, twist (deg)',(peak*180/Math.PI).toFixed(2))
}
trace.load(null)
const lift=scene.getObjectByName('Gantry'),bed=scene.getObjectByName('Platform')
const bounds=obj=>{obj.updateWorldMatrix(true,true);return new T.Box3().setFromObject(obj,true)}
const box=bounds(bed)
console.log('bed',box,'trace centre',anchor)
assert(Math.abs(box.max.y-anchor.y)<1e-6)
for(const x of [-.11,.11])for(const y of [-.11,.11]){
  assert(box.containsPoint(new T.Vector3(anchor.x-y,box.max.y,anchor.z-x)))
}
assert(scene.getObjectByName('ZDrive')&&scene.getObjectByName('Frame'))
const joints=lift.getObjectByName('ZJoints')
assert.equal(joints.children.length,4)
for(const group of joints.children){
  const names=[]
  group.traverse(o=>{if(o.isMesh)names.push(o.name)})
  for(const prefix of ['MGN9H','Z_Bearing_Block_Top','Z_Bearing_Block_Bottom','Z_Belt_Clamp_Lower']){
    assert.equal(names.filter(n=>n.startsWith(prefix)).length,1,names.join(', '))
  }
  assert(!names.some(n=>/Hall|Magnet/i.test(n)))
}
scene.traverse(o=>{if(o.isMesh)assert.doesNotMatch(o.name,/SHCS|BHCS|FHCS|Washer|Shim|Hex_Nut|Threaded_Insert|Drop-in_T-nut|^Z_Belt(?!_Drive|_Clamp)|GT2_188mm_Belt_Loop/i)})
const initial=joints.children.map(g=>bounds(g).min.y)
lift.position.z=.2
joints.children.forEach((g,i)=>assert(Math.abs(bounds(g).min.y-initial[i]-.2)<1e-6))
assert(Math.abs(bounds(printhead).min.y-anchor.y-.2)<1e-6)
assert(bounds(bed).equals(box));lift.position.z=0;scene.updateMatrixWorld(true)
mixer.clipAction(animations[0]).play()
for(let t of [0,2,4,6,8]){
mixer.setTime(t)
const low=new T.Box3().setFromObject(printhead,true).min.y
assert(Math.abs(low-anchor.y)<1e-7)
const angle=t*Math.PI/4
const tip=traceAnchor(printhead).sub(new T.Vector3(.016096,0,-.014894))
assert(tip.distanceTo(anchor.clone().add(new T.Vector3(.08*Math.cos(angle),0,-.08*Math.sin(angle))))<1e-6)
console.log(t,scene.getObjectByName('linear_motor_x_carriage-1').position.x,scene.getObjectByName('printhead-1').position.y)
}
