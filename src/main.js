import * as T from 'three'
import {shadeAssembly} from './surfaces.mjs'
import {createRecording} from './recording.mjs'
import {parseGCode,Z_LIMIT} from './toolpath.mjs'
import {modelInput} from './model-data.mjs'
import {buildInBackground} from './background-model.mjs'
import {createTrail,traceAnchor,nozzleOrigin} from './trail.mjs'
import {buildHeadVolume} from './head-volume.mjs'
import {gunzipSync} from 'three/addons/libs/fflate.module.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
const q=s=>document.querySelector(s)
export async function start(){
const r=new T.WebGLRenderer({antialias:true,alpha:true})
const area=q('main')
area.append(r.domElement)
const s=new T.Scene(),cam=new T.PerspectiveCamera(35,1,.005,12),ctl=new OrbitControls(cam,r.domElement)
const bytes=gunzipSync(Uint8Array.from(atob(q('#model').textContent),c=>c.charCodeAt(0)))
q('#model').remove()
const glb=await new GLTFLoader().parseAsync(bytes.buffer,'')
shadeAssembly(glb.scene)
s.add(glb.scene)
const mixer=new T.AnimationMixer(glb.scene)
mixer.clipAction(glb.animations[0]).play()
const beam=glb.scene.getObjectByName('linear_motor_x_carriage-1'),tool=glb.scene.getObjectByName('printhead-1')
const lift=glb.scene.getObjectByName('Gantry')
if(!beam||!tool||!lift)throw Error('找不到运动组件')
const head=tool.getObjectByName('Stealthburner')
function paint(group,color){
// Preserve the separate fan, heat sink, nozzle and duct materials.
if(group===head)return
if(group.isMesh){group.material=group.material.clone();group.material.color.set(color);group.material.roughness=.55}
for(const child of group.children)paint(child,color)
}
paint(glb.scene,0x90a5b7);paint(beam,0x33969f);paint(tool,0xf59639)
paint(glb.scene.getObjectByName('Frame'),0x41586a)
paint(glb.scene.getObjectByName('ZDrive'),0x273b48)
const joints=glb.scene.getObjectByName('ZJoints'),platform=glb.scene.getObjectByName('Platform')
paint(joints,0x337d85)
joints.traverse(o=>{if(o.isMesh&&o.name.startsWith('MGN9H'))o.material.color.set(0xacc5d0)})
paint(platform,0x6a8290)
platform.traverse(o=>{if(o.isMesh)o.receiveShadow=true})
r.shadowMap.enabled=true;r.shadowMap.type=T.PCFSoftShadowMap
const anchor=traceAnchor(tool)
buildHeadVolume(tool,nozzleOrigin(tool))
s.add(new T.HemisphereLight(0xf5faff,0xadbdd3,1.65))
for(const [x,y,z,i] of [[2,4,1,2.1],[-3,1,-2,1.3]]){
const light=new T.DirectionalLight(0xffffff,i);light.position.set(x,y,z);s.add(light)
if(x>0){
  light.target.position.copy(anchor);light.target.position.y+=.08;s.add(light.target)
  light.position.normalize().add(light.target.position)
  light.castShadow=true;light.shadow.mapSize.set(1024,1024)
  Object.assign(light.shadow.camera,{left:-.2,right:.2,bottom:-.2,top:.2,near:.68,far:1.32})
  light.shadow.camera.updateProjectionMatrix();light.shadow.bias=-.00008
  light.shadow.normalBias=.00008
}}
const trail=createTrail(anchor)
s.add(trail.line,trail.piece,trail.purge,trail.failure.root)
ctl.minDistance=.05;ctl.maxDistance=6;ctl.enableDamping=true
function view(top){
ctl.target.set(.1825,.099,.163)
cam.position.copy(ctl.target).addScaledVector((top?new T.Vector3(.0001,1,0):new T.Vector3(1,.76,.39)).normalize(),(top?1.04:1.49)/Math.min(1,cam.aspect))
ctl.update()
}
function resize(){
const w=Math.max(1,area.clientWidth),h=Math.max(1,area.clientHeight),aspect=w/h
cam.position.sub(ctl.target).multiplyScalar(Math.min(1,cam.aspect)/Math.min(1,aspect)).add(ctl.target)
r.setPixelRatio(Math.min(devicePixelRatio,2));r.setSize(w,h,false);cam.aspect=aspect;cam.updateProjectionMatrix()
}
resize();view(false);new ResizeObserver(resize).observe(area)
const recording=createRecording(r.domElement,q('#record'))
let playing=false,t=0,last=performance.now(),scrubbing=false
let showTrail=true
function toggleTrail(){
  q('#line').setAttribute('aria-pressed',showTrail=!showTrail)
  dirty=true
}
const velocity=new T.Vector2(),delta=new T.Vector2()
const vmax=q('#vMax'),amax=q('#aMax')
vmax.oninput=()=>q('#vText').textContent=vmax.value+' mm/s'
amax.oninput=()=>q('#aText').textContent=amax.value+' mm/s²'
const play=q('#play'),seek=q('#seek')
const pad=q('#pad'),knob=q('#knob'),stick=new T.Vector2()
let active=null,manual=false,x=0,y=0
const height=q('#height')
height.max=Z_LIMIT
let z=+height.value
height.oninput=()=>{cancelJog();stop();manual=true;z=+height.value}
function stop(){playing=false;play.textContent='播放'}
function release(){active=null;stick.set(0,0);knob.style.transform='none'}
function move(e){
if(e.pointerId!==active)return
const b=pad.getBoundingClientRect(),range=b.width*.31
stick.set((e.clientX-b.left-b.width/2)/range,(e.clientY-b.top-b.height/2)/range).clampLength(0,1)
// Snap within about 10 degrees of either rail to suppress thumb drift.
if(Math.abs(stick.x)<.18*Math.abs(stick.y))stick.x=0
if(Math.abs(stick.y)<.18*Math.abs(stick.x))stick.y=0
knob.style.transform='translate('+stick.x*range+'px,'+stick.y*range+'px)'
if(stick.length()<.06)stick.set(0,0)
}
pad.onpointerdown=e=>{
if(active!==null)return
stop();manual=true;active=e.pointerId;pad.setPointerCapture(active);move(e)
}
pad.onpointermove=move
pad.onpointercancel=pad.onpointerup=pad.onlostpointercapture=e=>{if(active===e.pointerId)release()}
window.addEventListener('blur',release)
document.addEventListener('visibilitychange',release)
function cancelJog(){release();velocity.set(0,0);dirty=true}
q('#center').onclick=()=>{cancelJog();stop();manual=true;x=y=0}
let program=null,orbitTime=0
const modes=q('#fault').querySelectorAll('button'),faultTime=q('#faultTime'),manualHead=new T.Vector3()
const printColor=q('#printColor')
printColor.oninput=()=>{trail.setColor(printColor.value);dirty=true}
trail.setColor(printColor.value)
const weight=q('#weight'),weightLabel=q('#weightLabel'),weightText=q('#weightText')
const flow=q('#flow')
let settle=0
weight.oninput=()=>{trail.failure.massScale=+weight.value;dirty=true}
function displayMode(mode,start){
  for(const button of modes)button.setAttribute('aria-pressed',button.value===mode)
  weightLabel.hidden=start==null
  q('#weightName').textContent=mode==='loose'?'脱落件质量':'粘附质量'
  faultTime.textContent=start==null?'':'@ '+clockText(start)
}
for(const button of modes)button.onclick=()=>{
  if(button.getAttribute('aria-pressed')!=='true')setFault(button.value)
}
function setFault(mode){
  settle=0
  const start=trail.failure.trigger(mode,program,t,manual?manualHead.set(x*1000,z,-y*1000):null)
  displayMode(mode,start)
  if(start!=null){
    if(trail.failure.released){
      if(t>=program.duration&&!manual)settle=1/240
    }else{
      if(t>=program.duration)t=0
      cancelJog();manual=false
    }
  }
  dirty=true
}
const dialog=q('#importer'),code=q('#code'),file=q('#file'),status=q('#status')
let pending=null,loading=false
function showImport(){
  stop();cancelJog();status.textContent=''
  if(!dialog.open)dialog.showModal()
}
function selectFile(f){
  pending=f;status.textContent='';q('#fileName').textContent=f?.name||''
  if(f)code.value=''
}
q('#close').onclick=()=>dialog.close()
q('#choose').onclick=()=>{file.value='';file.click()}
file.onchange=()=>{if(file.files.length)selectFile(file.files[0])}
code.oninput=()=>selectFile(null)
q('#demo').onclick=()=>{
  selectFile(null)
  const demo=['G21','G90','G0 X50 Y50 F6000','M83']
  for(let i=1;i<=6;i++){
    demo.push('G0 Z'+(i*.2).toFixed(1)+' F1200','G1 X150 E4 F6000','G3 X150 Y170 I0 J60 E8','G1 X50 E4','G1 Y50 E5')
  }
  demo.push('G0 Z40 F1800','G0 X110 Y110 F6000')
  code.value=demo.join('\n')
}
q('#rollDemo').onclick=async()=>{
  // Pause just before a small hollow print comes loose, with real extrusion
  // geometry already in view. Preserve the user's import text and file choice.
  const lines=['M83','G0 X103 Y103 F12000']
  for(let i=1;i<=90;i++){
    lines.push('G0 Z'+(i*.2).toFixed(1),'G1 X117 E0.1','G1 Y117 E0.1','G1 X103 E0.1','G1 Y103 E0.1')
  }
  lines.push('G4 P300','G1 Y175 E4 F18000','G1 X175 E4','G1 Y45 E6','G1 X45 E6','G1 Y175 E6','G1 X110 Y110 E5','G4 S2')
  const demo=await parseGCode(lines.join('\n'),'corner')
  setProgram(demo,'脱落 · 翻滚演示')
  t=demo.atFilament(36-1e-7)+.29
  setFault('loose');t-=.25
  dialog.close()
}
window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()})
window.addEventListener('drop',e=>{
  if(!e.dataTransfer.files.length)return
  e.preventDefault()
  if(!loading){showImport();selectFile(e.dataTransfer.files[0])}
})
let cancelBuild,buildStatus=''
function setProgram(next,name){
  cancelBuild?.();cancelBuild=null;buildStatus=''
  cancelJog();stop();manual=false;t=0
  orbitTime=0
  program=next
  const input=next?.prints?modelInput(next):null
  trail.load(program,!!input)
  settle=0
  q('#printPanel').hidden=!next?.prints
  displayMode('normal',null)
  seek.max=next?.duration??8
  seek.step=next?'any':'.001'
  document.body.classList.toggle('loaded',!!next)
  q('#program').hidden=!next
  if(!next)return
  q('#fileTitle').textContent=name
  const origin={corner:'左下原点',center:'中心原点',fit:'居中'}[next.origin]
  const scale=next.scale<1?' · 缩放 '+(next.scale*100).toFixed(1)+'%':''
  q('#info').textContent=origin+scale+' · '+next.moves+' 段'+(next.skipped?' · 跳过 '+next.skipped+' 行':'')
  q('#info').title=q('#info').textContent
  if(input){
    buildStatus='建模中 0% · '
    cancelBuild=buildInBackground(input,p=>{
      if(program!==next)return
      buildStatus='建模中 '+p+'% · '
      dirty=true
    },model=>{
      if(program!==next)return
      buildStatus=model?'':'轨迹预览 · '
      if(model){next.model=model;trail.replaceModel(model)}
      dirty=true
    })
  }
}
q('#circle').onclick=()=>setProgram(null)
dialog.oncancel=e=>{if(loading)e.preventDefault()}
q('#load').onclick=async()=>{
  if(loading)return
  const controls=dialog.querySelectorAll('button,select,textarea')
  loading=true;controls.forEach(el=>el.disabled=true)
  try{
    status.textContent='正在解析…'
    const text=pending?await pending.text():code.value
    const home={speed:+q('#homeSpeed').value,backoff:+q('#backoff').value,
      maxX:q('#homeX').value==='max',maxY:q('#homeY').value==='max'}
    const result=await parseGCode(text,q('#origin').value,(p,step='正在解析')=>status.textContent=step+' '+p+'%',home)
    setProgram(result,pending?.name||'G-code 预览')
    dialog.close()
  }catch(e){status.textContent=e.message}
  finally{loading=false;controls.forEach(el=>el.disabled=false)}
}
play.onclick=()=>{
  cancelJog();manual=false;settle=0
  if(program&&t>=program.duration)t=0
  playing=!playing;play.textContent=playing?'暂停':'播放'
}
seek.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return
  scrubbing=true
  seek.setPointerCapture(e.pointerId)
}
function finishSeek(){if(scrubbing){scrubbing=false;dirty=true}}
seek.onpointerup=seek.onpointercancel=seek.onlostpointercapture=finishSeek
window.addEventListener('blur',finishSeek)
seek.oninput=()=>{
  cancelJog();manual=false;settle=0;t=+seek.value;orbitTime=t
  if(!playing)play.textContent=program&&t>=program.duration?'重播':'播放'
}
window.onkeydown=e=>{if(!dialog.open&&e.code==='Space'&&!e.target.matches('button,select,input,textarea')){e.preventDefault();play.click()}}
let dirty=true,queued=false,lastPreview=0
let idleJob=false
function bufferLoose(){
  if(idleJob||manual||scrubbing||!program||weightLabel.hidden||
    trail.failure.stuck||trail.failure.pending||settle||t>=program.duration)return
  const ahead=Math.min(program.duration-t,Math.max(10,+q('#speed').value*2))
  if(trail.failure.buffered>=ahead-.005)return
  idleJob=true
  const fill=idle=>{
    idleJob=false
    if(manual||scrubbing||!program||settle||trail.failure.pending)return
    const ms=idle&&!idle.didTimeout?Math.min(5,idle.timeRemaining()-1):2
    if(ms>0){
      const before=trail.failure.buffered
      trail.failure.prefetch(ms,ahead)
      if(trail.failure.buffered>before){
        if(!playing)dirty=true
        if(idle&&idle.timeRemaining()>2)bufferLoose()
      }
    }
  }
  if(window.requestIdleCallback)window.requestIdleCallback(fill,{timeout:25})
  else fill()
}
// One outstanding slice only. The next render replaces the destination;
// never enqueue a separate replay for each pointermove or keyboard repeat.
function scheduleReplay(){
  if(queued||scrubbing||!trail.failure.pending)return
  queued=true
  setTimeout(()=>{
    queued=false
    if(dirty||scrubbing||!trail.failure.pending)return
    if(trail.failure.catchUp(6))dirty=true
    else{
      if(performance.now()-lastPreview>160)dirty=true
      scheduleReplay()
    }
  },0)
}
ctl.addEventListener('change',()=>dirty=true)
const mark=()=>dirty=true
document.addEventListener('click',mark);seek.addEventListener('input',mark)
new ResizeObserver(mark).observe(area)
function frame(now){
const dt=Math.min(100,now-last)*.001
last=now;ctl.update();requestAnimationFrame(frame)
bufferLoose()
const coasting=!trail.failure.pending&&(manual?trail.failure.moving:settle>0&&settle<5&&trail.failure.moving)
const advancing=playing&&!scrubbing&&!trail.failure.pending
if(!dirty&&!advancing&&!coasting&&active===null&&!velocity.lengthSq()){
  recording.idle(now)
  return
}
dirty=false
let current=null
if(manual){
// CAD X is gantry travel; CAD Y is carriage travel.
const speed=+vmax.value*.001,accel=+amax.value*.001
const steps=Math.max(1,Math.ceil(dt/.002)),h=dt/steps
for(let i=0;i<steps;i++){
const oldX=velocity.x,oldY=velocity.y,oldPosX=x,oldPosY=y
delta.copy(stick).multiplyScalar(speed).sub(velocity)
if(delta.length()<=accel*h)velocity.copy(stick).multiplyScalar(speed)
else velocity.add(delta.setLength(accel*h))
x=T.MathUtils.clamp(x+h*(oldY+velocity.y)/2,-.11,.11)
y=T.MathUtils.clamp(y+h*(oldX+velocity.x)/2,-.11,.11)
if(Math.abs(x)>=.11&&x*velocity.y>0)velocity.y=0
if(Math.abs(y)>=.11&&y*velocity.x>0)velocity.x=0
if(h>0)trail.failure.jog((x-oldPosX)*1000/h,-(y-oldPosY)*1000/h,h,manualHead.set(x*1000,z,-y*1000))
}
beam.position.x=x+.016096;tool.position.y=y+.014894
}else if(program){
if(advancing){
  t=Math.min(program.duration,t+dt*q('#speed').value)
  if(t===program.duration){stop();play.textContent='重播';settle=1/240}
}else if(coasting)settle=Math.min(5,settle+dt*q('#speed').value)
current=program.sample(t)
if(showTrail)program.trail(t,trail.emit)
x=-current.y*.001;y=current.x*.001
z=current.z
beam.position.x=x+.016096;tool.position.y=y+.014894
}else{
if(advancing){
  orbitTime+=dt*q('#speed').value
  t=orbitTime%8
}
if(playing&&showTrail)trail.orbit(orbitTime,z)
// Restore tracked channels even if the clip time did not change.
beam.position.x=.016096+.08*Math.cos(t*Math.PI/4)
tool.position.y=.014894+.08*Math.sin(t*Math.PI/4)
mixer.setTime(Math.min(t,7.999999))
x=beam.position.x-.016096;y=tool.position.y-.014894
}
// Sibling nodes in the assembly: only travel along the rail is independent.
tool.position.x=beam.position.x
lift.position.z=z*.001
height.value=z
q('#zText').textContent=(current?.pz??z).toFixed(2)+' mm'
const pose=program?(current??program.sample(t)):null
trail.show(pose,t+(manual?0:settle),manual?manualHead.set(x*1000,z,-y*1000):null,scrubbing?0:5)
if(trail.failure.pending){lastPreview=performance.now();scheduleReplay()}
if(pose&&!weightLabel.hidden)weightText.textContent=(+weight.value).toFixed(2)+'× · '+trail.failure.massAt(pose.filament).toFixed(3)+' g'
if(trail.failure.released)q('#weightName').textContent=trail.failure.stuck?'粘附质量':'脱落件质量'
flow.hidden=!trail.failure.stuck
if(!flow.hidden){
  const volume=trail.failure.buildupAt(pose.filament)
  flow.textContent='堆料 '+volume.toFixed(1)+' mm³ · '+(manual?0:pose.flow).toFixed(1)+' mm³/s'
}
trail.flush()
if(!manual){
  if(!scrubbing)seek.value=t
  q('output').textContent=program?clockText(t)+' / '+clockText(program.duration):t.toFixed(2)+' s'
}
if(program){
  const merged=program.model?'已合并 '+trail.solid.userData.completedLayers+'/'+program.model.layers.length+' 层 · ':''
  const replay=trail.failure.pending?(scrubbing?'拖动预览':'料丝回放 '+trail.failure.progress+'%')+' · ':''
  const buffered=!replay&&trail.failure.buffered>=.05?'已缓冲 '+trail.failure.buffered.toFixed(1)+' s · ':''
  q('#where').textContent=replay+buffered+buildStatus+merged+(manual?'手动':'第 '+current.line+' 行')
}
q('#xy').textContent='X '+(current?.px??y*1000).toFixed(1)+'  Y '+(current?.py??-x*1000).toFixed(1)+' mm'
r.render(s,cam)
recording.capture(now)
}
function clockText(seconds){
  if(program.duration<60)return seconds.toFixed(2)+' s'
  const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,sec=Math.floor(seconds%60)
  return (h?h+':':'')+String(m).padStart(2,'0')+':'+String(sec).padStart(2,'0')
}
frame(last)
return {toggleTrail,view,showImport}
}
