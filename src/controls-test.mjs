import * as T from 'three'
import {parseGCode,Z_LIMIT} from './toolpath.mjs'
import {modelInput,toPrintModel} from './model-data.mjs'
import {buildMeshData} from './print-model.mjs'
import {createTrail} from './trail.mjs'
import fs from 'fs'
import assert from 'node:assert/strict'
let els={},next,clock=0
const timers=[]
function setTimeout(f){timers.push(f)}
let task
function buildInBackground(input,progress,complete){
  const pending=task={progress,complete,finish:async()=>complete(toPrintModel(await buildMeshData(input)))}
  return ()=>pending.cancelled=true
}
const q=k=>els[k]??={style:{},addEventListener(){},setPointerCapture(){},getBoundingClientRect(){return {width:100,height:100,left:0,top:0}},value:1}
const window=q('window'),document=q('document'),area={},ResizeObserver=class{observe(){}},ctl={addEventListener(){},getPolarAngle:()=>1,getAzimuthalAngle:()=>0,update(){}},performance={now:()=>0},requestAnimationFrame=f=>next=f
const lift={position:{}}
const recording={capture(){},idle(){}}
q('#height').value=60
const beam={position:{}},tool={position:{}},r={render(){}},s={},cam={},mixer={setTime(){}}
const source=fs.readFileSync('src/main.js','utf8')
const trail=createTrail(new T.Vector3()),ring=trail.line
const modes=['normal','loose','stuck'].map(value=>({value,setAttribute(k,v){this[k]=String(v)},getAttribute(k){return this[k]}}))
q('#fault').querySelectorAll=()=>modes
q('#line').setAttribute=(k,v)=>q('#line')[k]=v
q('#printColor').value='#ff621f'
q('#homeSpeed').value=50;q('#backoff').value=0
q('#vMax').value=120;q('#aMax').value=5000
eval(source.slice(source.indexOf('let playing='),source.indexOf('return {toggleTrail,view,showImport}'))+
  "\nq('#line').onclick=toggleTrail;q('#import').onclick=showImport")
function tick(n){while(n--){
  next(clock+=16)
  while(timers.length){
    assert.equal(timers.length,1)
    timers.shift()()
    if(!timers.length)next(clock)
  }
  assert.equal(tool.position.x,beam.position.x)
}}
tick(60);assert.equal(beam.position.x,.08+.016096)
function verifySeek(){
  const seek=q('#seek'),play=q('#play')
  for(const running of [false,true]){
    if(running)play.onclick()
    seek.onpointerdown({isPrimary:true,button:0,pointerId:6})
    seek.value=2;seek.oninput();tick(8);assert.equal(+seek.value,2)
    assert.equal(play.textContent,running?'暂停':'播放')
    seek.onpointerup();tick(4)
    assert(Math.abs(+seek.value-(running?2.064:2))<1e-6)
    if(running)play.onclick()
  }
  seek.value=0;seek.oninput();tick(1)
}
verifySeek()
assert.equal(ring.visible,false)
const pad=q('#pad')
for(const [clientX,clientY] of [[100,50],[0,50],[50,0],[50,100],[100,54],[54,0]]){
const bx=beam.position.x,ty=tool.position.y
pad.onpointerdown({pointerId:4,clientX,clientY});tick(5)
if(Math.abs(clientX-50)>10){assert.equal(beam.position.x,bx);assert.notEqual(tool.position.y,ty)}
else{assert.equal(tool.position.y,ty);assert.notEqual(beam.position.x,bx)}
pad.onpointerup({pointerId:4});tick(5)
}
pad.onpointerdown({pointerId:1,clientX:100,clientY:0});tick(10)
assert(beam.position.x<.078&&tool.position.y>.015)
tick(200);assert.equal(beam.position.x,-.11+.016096)
pad.onpointerup({pointerId:1});tick(3);let pos=tool.position.y;tick(10);assert.equal(pos,tool.position.y)
q('#center').onclick();document.addEventListener=()=>{}
pad.onpointerdown({pointerId:2,clientX:50,clientY:50});tick(1);assert.equal(beam.position.x,+.016096)
q('#play').onclick();tick(8);assert(tool.position.y>.014894)
const paused=q('#seek').value,display=q('output').textContent
for(const [clientX,clientY] of [[100,50],[0,50],[100,100],[0,100],[100,0],[0,0]]){
pad.onpointerdown({pointerId:3,clientX,clientY});tick(200)
pad.onpointerup({pointerId:3});tick(1)
assert.equal(q('#seek').value,paused);assert.equal(q('output').textContent,display)
}
q('#play').onclick();tick(1);assert(Math.abs(q('#seek').value-paused-.016)<1e-6)
q('#play').onclick()
q('#play').onclick();tick(501)
assert.equal(ring.visible,true)
q('#play').onclick();tick(1);assert.equal(ring.visible,false)
q('#center').onclick();tick(1)
q('#vMax').value=1000;q('#aMax').value=100000
pad.onpointerdown({pointerId:5,clientX:100,clientY:50});tick(1)
assert(Math.abs(tool.position.y-.014894-.011)<1e-8)
tick(1);assert(Math.abs(tool.position.y-.014894-.027)<1e-8)
pad.onpointermove({pointerId:5,clientX:0,clientY:50});tick(2)
assert(tool.position.y<.014894+.027)
pad.onpointerup({pointerId:5});tick(5)
const rest=tool.position.y;tick(20);assert.equal(tool.position.y,rest)
// Run the same controls against a real Three.js scene and the bundled sample.
const scene=new T.Scene()
s.add=obj=>scene.add(obj);s.remove=obj=>scene.remove(obj)
document.body={classList:{toggle(){}}}
const dlg=q('#importer')
dlg.showModal=()=>dlg.open=true;dlg.close=()=>dlg.open=false;dlg.querySelectorAll=()=>[]
q('#origin').value='auto';q('#speed').value=1
q('#import').onclick();q('#demo').onclick();await q('#load').onclick();tick(1)
assert.equal(dlg.open,false);assert.equal(q('#program').hidden,false)
verifySeek()
assert.equal(ring.visible,false)
assert.equal(q('#xy').textContent,'X 0.0  Y 0.0 mm')
q('#play').onclick();tick(25);assert.equal(q('#xy').textContent,'X 28.3  Y 28.3 mm')
assert.equal(ring.geometry.drawRange.count,2)
assert(Math.abs(ring.geometry.attributes.position.getX(1)-.081715729)<1e-6)
q('#play').onclick();tick(8);assert.equal(q('#xy').textContent,'X 28.3  Y 28.3 mm')
q('#seek').value=1;q('#seek').oninput();tick(1)
const preview=trail.solid.children[0]
assert(preview.isLineSegments)
assert(!q('#printPanel').hidden)
const blue=ring.material.color.getHexString()
function changeColor(hex){q('#printColor').value='#'+hex;q('#printColor').oninput();tick(1)}
changeColor('20be75')
assert.equal(preview.material.color.getHexString(),'20be75')
q('#line').onclick();tick(1)
assert(!ring.visible&&trail.tip.visible) // The first extrusion is still in progress.
task.progress(40);tick(1)
assert.equal(q('#where').textContent,'建模中 40% · 第 6 行')
await task.finish();tick(1)
assert.equal(preview.parent,null);assert.equal(+q('#seek').value,1)
assert.equal(trail.solid.children[0].material.color.getHexString(),'20be75')
assert.equal(trail.tip.material.color.getHexString(),'20be75')
assert.equal(q('#play').textContent,'播放')
assert.equal(q('#where').textContent,'已合并 0/6 层 · 第 6 行')
assert.equal(q('#xy').textContent,'X 78.3  Y 50.0 mm')
assert(Math.abs(tool.position.y-.014894+.031710678)<1e-6)
assert(Math.abs(lift.position.z-.0002)<1e-9)
assert(Math.abs(beam.position.x-.016096-.06)<1e-6)
q('#play').onclick();tick(2200);assert.equal(q('#play').textContent,'重播')
assert.equal(q('#xy').textContent,'X 110.0  Y 110.0 mm')
assert.equal(lift.position.z,.04);assert(trail.solid.visible)
const fx=trail.failure.root
function choose(mode){
  modes.find(b=>b.value===mode).onclick();tick(1)
  assert.deepEqual(modes.filter(b=>b['aria-pressed']==='true').map(b=>b.value),[mode])
  assert.equal(q('#line')['aria-pressed'],false);assert(!ring.visible)
}
function scrub(time){q('#seek').value=time;q('#seek').oninput();tick(1)}
choose('loose');assert(!fx.visible);assert(q('#faultTime').textContent.startsWith('@ '))
const slider=q('#seek')
slider.onpointerdown({isPrimary:true,button:0,pointerId:8})
for(let i=0;i<80;i++){
  scrub(i%2?12:20)
  assert.equal(fx.children[0].count,0);assert.equal(timers.length,0)
  assert.match(q('#where').textContent,/拖动预览/)
}
slider.onpointerup()
tick(1);assert(!trail.failure.pending);assert.equal(+slider.value,12)
scrub(12);assert(fx.visible&&fx.children[0].count>0&&trail.piece.rotation.y!==0)
assert.equal(fx.children[0].material.color.getHexString(),'20be75')
assert(trail.solid.visible)
const amount=fx.children[0].count,old=trail.piece.position.clone()
scrub(.25);assert(!fx.visible);assert.equal(trail.piece.position.length(),0)
scrub(12);assert.equal(amount,fx.children[0].count);assert(old.equals(trail.piece.position))
const mount=new T.Vector3(beam.position.x-.016096,lift.position.z,-tool.position.y+.014894)
choose('stuck');assert.equal(fx.children.length,1)
scrub(14);const blob=fx.children[0],size=blob.scale.x
changeColor('ba3388')
blob.traverse(o=>{if(o.material)assert.equal(o.material.color.getHexString(),'ba3388')})
assert.equal(ring.material.color.getHexString(),blue)
assert(fx.visible&&trail.solid.visible&&!ring.visible)
assert(size>0&&blob.visible);assert(Math.abs(blob.position.x-(beam.position.x-.016096)*1000)<=.32*size)
assert(blob.quaternion.equals(trail.piece.quaternion))
assert(!q('#flow').hidden);assert.match(q('#flow').textContent,/堆料 .+ mm³ · .+ mm³\/s/)
assert.equal(q('#weightLabel').hidden,false)
const pose14=trail.piece.quaternion.clone()
assert(!pose14.equals(new T.Quaternion()))
tick(30);assert(pose14.equals(trail.piece.quaternion))
scrub(10);scrub(14);assert(pose14.angleTo(trail.piece.quaternion)<1e-7)
q('#weight').value=4;q('#weight').oninput();tick(1)
assert.match(q('#weightText').textContent,/4.00×/)
assert(pose14.angleTo(trail.piece.quaternion)>1e-4)
assert.equal(blob.scale.x,size)
q('#weight').value=1;q('#weight').oninput();tick(1)
assert(pose14.angleTo(trail.piece.quaternion)<1e-7)
const volume14=parseFloat(q('#flow').textContent.split(' ')[1])
scrub(+q('#seek').max)
assert(parseFloat(q('#flow').textContent.split(' ')[1])>volume14)
assert(Math.abs(mount.applyQuaternion(trail.piece.quaternion).add(trail.piece.position).y-.04)<1e-7)
pad.onpointerdown({pointerId:12,clientX:100,clientY:50});tick(2)
const lagZ=()=>blob.position.z+(tool.position.y-.014894)*1000
assert(Math.abs(lagZ())<.001);assert(blob.quaternion.equals(trail.piece.quaternion))
pad.onpointerup({pointerId:12});tick(1);assert(trail.failure.moving)
tick(260);assert(!trail.failure.moving);assert(Math.abs(lagZ())<.001)
scrub(+q('#seek').max-.25);q('#play').onclick();tick(20)
assert(trail.failure.moving);tick(300);assert(!trail.failure.moving)
scrub(14)
const held=trail.piece.position.clone(),heldScale=blob.scale.x
choose('loose')
assert(trail.failure.released&&q('#flow').hidden)
assert(trail.piece.position.distanceTo(held)<1e-9)
q('#play').onclick();tick(70);q('#play').onclick()
assert(fx.children[1].count>0);assert.equal(blob.scale.x,heldScale)
scrub(13);assert(trail.failure.stuck&&!q('#flow').hidden)
scrub(15);assert(!trail.failure.stuck&&q('#flow').hidden)
pad.onpointerdown({pointerId:15,clientX:100,clientY:50});tick(40)
pad.onpointerup({pointerId:15});tick(15);assert(Number.isFinite(trail.piece.position.y))
q('#play').onclick();tick(2);q('#play').onclick()
scrub(+q('#seek').max)
choose('normal');assert.equal(fx.children.length,0);assert.equal(trail.piece.position.length(),0)
assert(q('#flow').hidden)
assert.equal(q('#weightLabel').hidden,true);assert(trail.piece.quaternion.equals(new T.Quaternion()))
assert.equal(trail.piece.rotation.y,0);assert(trail.solid.visible)
q('#line').onclick();tick(1)
console.log('PASS: detachment, deterministic seek, nozzle buildup, normal playback restoration')
q('#height').value=75;q('#height').oninput();tick(1)
assert.equal(lift.position.z,.075);assert(trail.solid.visible)
q('#play').onclick();tick(1);assert(q('#seek').value<.02)
assert.equal(ring.geometry.drawRange.count,2)
q('#import').onclick();q('#file').files=[{name:'test.gcode',text:async()=>'M104 S100 X80\nG1 X10 F600\nG91\nG1 Y-5'}]
q('#file').onchange();await q('#load').onclick();tick(1)
assert.equal(q('#fileTitle').textContent,'test.gcode');assert.match(q('#info').textContent,/跳过 1 行/)
assert(q('#printPanel').hidden)
q('#play').onclick();tick(100);assert.equal(q('#xy').textContent,'X 10.0  Y -5.0 mm')
q('#circle').onclick();tick(1);assert.equal(scene.children.length,0);assert(q('#program').hidden)
q('#play').onclick();tick(1);assert(ring.visible)
console.log('PASS: joystick, orbit, import, playback, pause, seek, replay and file replacement')
q('#import').onclick();await q('#rollDemo').onclick();tick(1)
assert.equal(modes[1]['aria-pressed'],'true');assert.equal(q('#weightLabel').hidden,false)
assert.equal(q('#weightName').textContent,'脱落件质量')
const startDemo=+q('#seek').value
const captured=trail.failure.root.children[0]
q('#play').onclick();tick(1)
await task.finish();tick(1)
assert.equal(trail.failure.root.children[0],captured)
assert.equal(q('#play').textContent,'暂停');assert(+q('#seek').value>startDemo)
assert.match(q('#where').textContent,/已合并/)
for(const ratio of [.25,1,5]){
  if(q('#play').textContent==='暂停')q('#play').onclick()
  q('#weight').value=ratio;q('#weight').oninput();scrub(startDemo)
  const label=q('#weightText').textContent
  q('#play').onclick();let peak=0
  for(let i=0;i<270;i++){
    tick(1);assert.equal(q('#weightText').textContent,label)
    const v=new T.Vector3(0,1,0).applyQuaternion(trail.piece.quaternion)
    peak=Math.max(peak,Math.acos(Math.max(-1,Math.min(1,v.y)))*180/Math.PI)
  }
  if(ratio===.25)assert(peak>150)
  if(ratio===1)assert(peak>90)
  if(ratio===5)assert(peak<20)
  console.log('Demo',ratio,'x peak angle',peak.toFixed(2))
}
await q('#rollDemo').onclick();tick(1)
const obsolete=task
q('#demo').onclick();await q('#load').onclick();tick(1)
assert(obsolete.cancelled)
await obsolete.finish();obsolete.progress(90);tick(1)
assert.match(q('#where').textContent,/建模中 0%/)
assert(trail.solid.children[0].isLineSegments)
task.complete(null);tick(1);assert.match(q('#where').textContent,/轨迹预览/)
scrub(10);assert(trail.solid.children[0].geometry.drawRange.count>0)
q('#circle').onclick();tick(1);assert(task.cancelled)
console.log('PASS: asynchronous preview, paused/playing swap, cancellation and fallback')
