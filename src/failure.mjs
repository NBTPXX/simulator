import * as T from 'three'
import {detached} from './detached.mjs'
import {softStrand} from './soft-strand.mjs'
import {MarchingCubes} from 'three/addons/objects/MarchingCubes.js'

// Illustrative failure playback. All local distances here are mm, with Y up.
const up=new T.Vector3(0,1,0)
const {sin,cos,min,max}=Math
const nozzle=(v,p)=>v.set(-p.y,p.z,-p.x)
const ease=x=>1-Math.exp(-Math.max(0,x))
function shadow(mesh){mesh.castShadow=mesh.receiveShadow=true;return mesh}

// 1.24 g/cm³. Keep mass tuning separate from the actual volume of filament.
const density=.00124
const objectVolume=(job,length)=>max(0,length-job.prime)*job.filamentArea
// Plastic deformation at the tip: each change in speed yields a little,
// then friction holds the new angle. No restoring torque or oscillator.
const maxTilt=.042
function adhesion(job,start,cut){
  const bend=new T.Vector2(),target=new T.Vector2(),lever=new T.Vector3(),p=new T.Vector3()
  const prior=new T.Vector2(),jogSpeed=new T.Vector2(),hz=240,cache=new Map()
  nozzle(p,cut)
  let radius=1
  job.printedAt(cut,(a,b,e)=>{
    lever.addScaledVector(a,e/2).addScaledVector(b,e/2)
    radius=max(radius,(a.x-p.x)**2+(a.z-p.z)**2,(b.x-p.x)**2+(b.z-p.z)**2)
  })
  radius=Math.sqrt(radius)+.2
  lever.divideScalar(cut.filament-job.prime).sub(p);lever.y=0
  lever.divideScalar(max(12,lever.length()))
  let lastX=0,lastZ=0,prev=cut,tick=0,scale=1,live=false
  function integrate(vx,vz,mass,h){
    const dx=lastX-vx,dz=lastZ-vz,change=Math.hypot(dx,dz)
    lastX=vx;lastZ=vz;prior.copy(bend)
    if(change>1e-6){
      const slip=(.16+.84*mass/(mass+.18))*1.15/(115+change)
      target.x+=dx*slip;target.y+=dz*slip
      target.clampLength(0,1)
    }
    bend.lerp(target,ease(h/.022))
  }
  function sample(time,ratio){
    const end=Math.floor((time-start)*hz+1e-8)
    if(live||ratio!==scale||end<tick){
      if(ratio!==scale)cache.clear()
      tick=0;lastX=lastZ=0;prev=cut;live=false;scale=ratio
      bend.set(0,0);prior.set(0,0);target.set(0,0)
      for(const k of cache.keys())if(k<=end&&k>tick)tick=k
      if(tick){
        const state=cache.get(tick)
        lastX=state.x;lastZ=state.z;prev=state.prev
        bend.copy(state.bend);prior.copy(state.prior);target.copy(state.target)
      }
    }
    while(tick<end){
      const next=job.sample(start+(++tick)/hz)
      integrate((prev.y-next.y)*hz,(prev.x-next.x)*hz,objectVolume(job,next.filament)*density*scale,1/hz)
      prev=next
      if(tick%1200===0){
        cache.set(tick,{x:lastX,z:lastZ,prev,bend:bend.clone(),prior:prior.clone(),target:target.clone()})
        if(cache.size>1024)cache.delete(cache.keys().next().value)
      }
    }
  }
  function jog(vx,vz,h,grams){
    jogSpeed.set(vx,vz)
    if(!live){lastX=lastZ=0;live=true}
    integrate(vx,vz,grams,h)
  }
  return {sample,jog,bend,prior,jogSpeed,lever,radius,get moving(){return bend.distanceToSquared(target)>1e-9||lastX!==0||lastZ!==0}}
}

// Step independently of render speed, including travel moves with no E.
function spaghetti(root,job,cut,material,start,body){
  const step=max(.046,(job.filament-cut.filament)/32000)
  const limit=Math.ceil((job.filament-cut.filament)/step)+1
  const shape=new T.CylinderGeometry(1,1,1,7,1,true)
  const rope=shadow(new T.InstancedMesh(shape,material,limit))
  rope.frustumCulled=false;rope.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const tint=new T.Color()
  rope.setColorAt(0,tint);rope.instanceColor.setUsage(T.DynamicDrawUsage)
  const live=shadow(new T.InstancedMesh(shape,material,96))
  for(let i=0;i<96;i++)live.setColorAt(i,tint.setRGB(1.6,1.35,1.18))
  live.frustumCulled=false
  root.add(rope,live)
  const a=new T.Vector3(),b=new T.Vector3(),d=new T.Vector3(),mid=new T.Vector3()
  const rotation=new T.Quaternion(),scale=new T.Vector3(),matrix=new T.Matrix4()
  function stretch(m,p,q,r=.22){
    d.subVectors(q,p);const len=d.length()
    rotation.setFromUnitVectors(up,d.normalize())
    return m.compose(mid.lerpVectors(p,q,.5),rotation,scale.set(r,len+.15,r))
  }
  const outlet=new T.Vector3(),priorOutlet=new T.Vector3(),firstOutlet=nozzle(new T.Vector3(),cut)
  const lengthRatio=job.filamentArea/(Math.PI*.22**2)
  const startsStill=!!limit&&job.atFilament&&(
    job.atFilament(min(job.filament,cut.filament+step),priorOutlet),
    priorOutlet.distanceToSquared(firstOutlet)<1e-10)
  // Feed the free neck first. With no XY travel the melt buckles into
  // overlapping turns. Integrate angle by extruded length, not frame count.
  const neck=startsStill?max(0,firstOutlet.y-.22)/lengthRatio:0
  let turn=0,still=false,baseY=.22,spread=1
  const landing=new T.Vector3()
  let phase=0,sliding=false
  function coil(v){
    if(!still){
      turn=0
      baseY=max(.22,line.world(line.count,landing).y)
    }
    still=true
    const room=max(0,outlet.y-baseY-.32)
    const width=min(3.6,1.15+.23*room)*spread
    let radius=0
    const n=Math.ceil(step*lengthRatio/.35)
    for(let k=0;k<n;k++){
      const overflow=max(0,turn*.45-room)
      radius=width*(1+.19*sin(turn*1.73)+.12*cos(turn*2.61)+.055*sin(turn*9.7))
        +Math.sqrt(overflow)*1.6
      turn+=step*lengthRatio/(n*2*Math.PI*radius)
    }
    const angle=turn*2*Math.PI
    v.x+=radius*cos(angle)+.32*sin(turn*1.4)
    v.z+=radius*sin(angle)+.25*sin(turn*2.2)
    v.y=baseY+min(room,turn*.45)
  }
  function curl(i,v){
    const e=i*step+neck
    if(i===0)nozzle(v,cut)
    else job.atFilament(cut.filament+e,v)
    outlet.copy(v)
    if(!i){
      priorOutlet.copy(v);landing.copy(v);phase=0;still=sliding=false;turn=0;spread=1
      if(startsStill)v.y=.22
      return
    }
    // Sample net flow inside the deposited interval, not the following
    // travel/dwell. Visual response normalized at 2 mm/s of 1.75 mm stock.
    const flow=job.sample(job.atFilament(cut.filament+e-step*.5)).flow
    const target=max(.48,min(1.9,Math.pow(flow/4.81056,.36)))
    spread=i===1?target:spread+(target-spread)*ease(step*lengthRatio/5)
    const travel=priorOutlet.distanceTo(v),stationary=travel<1e-5
    priorOutlet.copy(v)
    if(stationary){sliding=false;coil(v);return}
    if(still)landing.copy(outlet)
    still=false
    // Drift the landing centre in bursts. Accumulated slack makes loops;
    // a long travel pulls the neck taut instead of drawing another perimeter.
    const length=step*lengthRatio,height=max(0,outlet.y-.22)
    const loose=ease(height/3),feed=e*lengthRatio
    const drag=.08+.43*(.5+.5*sin(feed*.046+1.2*sin(feed*.021)))**3
    const reach=(1.35+loose*min(5.4,2.2+height*.18))*(.92+.12*sin(feed*.032))
    const lag=Math.hypot(outlet.x-landing.x,outlet.z-landing.z)
    // Break static friction, then feed slack again once the neck shortens.
    if(lag>reach)sliding=true
    const pull=min(lag,max(lag-reach,length*(sliding?4.5:drag)))
    if(lag-pull<reach*.22)sliding=false
    landing.lerp(outlet,pull/(lag||1))
    const slack=max(0,1-pull/length)
    const r=spread*(.62+loose*1.58)*(.82+.27*sin(feed*.077)+.14*cos(feed*.17))
    phase+=length*(.12+.88*slack)/max(.55,r)
    const angle=phase+1.3*sin(phase*.27)
    const curl=ease(e*1.6)*r*(.32+.68*slack)
    v.x=landing.x+curl*cos(angle)+loose*.68*sin(phase*.39)
    v.z=landing.z+curl*sin(angle)+loose*.62*cos(phase*.31)
    // Limit the combined drift and curl smoothly, without clipping the
    // outer turns into a constant-radius arc. Already deposited loops stay free.
    const limitXY=2.2+5.8*loose
    const distance=Math.hypot(v.x-outlet.x,v.z-outlet.z)
    const scale=(1+(distance/limitXY)**4)**(-.25)
    v.x=outlet.x+(v.x-outlet.x)*scale
    v.z=outlet.z+(v.z-outlet.z)*scale
    const pile=min(height*.78,.18*Math.sqrt(feed))
    v.y=.22+pile*(.48+.24*sin(phase*.43)+.17*cos(phase*.76)+.1*sin(angle))
  }
  const line=softStrand(limit,Math.round(start*1e6),body),hz=240
  const from=new T.Vector3(),to=new T.Vector3(),manualFrom=new T.Vector3()
  const cache=new Map(),cacheLimit=24*1024*1024
  const interval=hz*max(4,Math.ceil((job.duration-start)/64))
  let tick=0,ratio=1,bytes=0,rebuild=null,jogged=false
  function save(){
    if(cache.has(tick)||jogged)return
    const state=line.snapshot()
    cache.set(tick,{state,body:body.snapshot(),from:from.clone(),turn,still,baseY,spread,phase,sliding,landing:landing.clone(),prior:priorOutlet.clone()});bytes+=state.bytes
    while(bytes>cacheLimit||cache.size>64){
      const oldest=cache.keys().next().value
      bytes-=cache.get(oldest).state.bytes;cache.delete(oldest)
    }
  }
  function rewind(){
    tick=0;nozzle(from,cut);curl(0,a);line.reset(a,outlet);body.sample(start,ratio)
    rebuild=null;jogged=false
  }
  rewind();rope.count=0;live.visible=false
  function advance(time,scale,deadline){
    const end=max(0,Math.floor((time-start)*hz+1e-8))
    if(ratio!==scale){ratio=scale;cache.clear();bytes=0;rewind()}
    if(end<tick||end-tick>=interval){
      let best=end<tick?0:tick
      for(const k of cache.keys())if(k<=end&&k>best)best=k
      if(best!==tick){
        if(!best)rewind()
        else{
          const saved=cache.get(best)
          tick=best;from.copy(saved.from);body.restore(saved.body);jogged=false
          ;({turn,still,baseY,spread,phase,sliding}=saved);priorOutlet.copy(saved.prior);landing.copy(saved.landing)
          rebuild=line.restore(saved.state)
        }
      }
    }
    while(rebuild){
      if(rebuild.next().done)rebuild=null
      else if(performance.now()>=deadline)return false
    }
    while(tick<end){
      const next=job.sample(min(job.duration,start+(++tick)/hz))
      nozzle(to,next)
      body.sample(start+tick/hz,scale)
      if(from.equals(to)&&!next.flow&&!body.moving&&!line.moving)tick=max(tick,min(end,Math.floor((next.segmentEnd-start)*hz)))
      else line.sweep(from,to)
      from.copy(to)
      const count=min(limit,Math.floor((next.filament-cut.filament-neck)/step))
      while(line.count<count){
        curl(line.count+1,b);line.append(b,outlet)
      }
      line.settle(1/hz,body.moving)
      if(tick%interval===0)save()
      if(tick<end&&deadline!==Infinity&&performance.now()>=deadline)return false
    }
    return true
  }
  // The solver can run ahead of the displayed pose. Keep local-space edits
  // only; a translating/rolling pile does not need 32k matrices per tick.
  const queue=[],edits=new Map(),tipPoint=new T.Vector3()
  const aheadLimit=32*1024*1024
  let shown=-1,front=null,queuedBytes=0,painted=0,coldAtPaint=0
  function capture(){
    for(let i=min(coldAtPaint,line.cold);i<line.count;i++)line.dirty.add(i)
    coldAtPaint=line.cold
    const values=new Float64Array(8*line.dirty.size)
    let k=0
    for(const i of line.dirty){
      values[k]=i;values[k+1]=1-line.hardness(i+1)
      line.points[i].toArray(values,k+2);line.points[i+1].toArray(values,k+5);k+=8
    }
    line.dirty.clear()
    queuedBytes+=values.byteLength+1024
    queue.push({tick,values,body:body.snapshot(),count:line.count,offset:line.offset.clone(),
      rotation:line.rotation.clone(),end:line.world(line.count,new T.Vector3()),hits:line.hits,landings:line.landings})
  }
  function consume(end){
    let n=0
    while(n<queue.length&&queue[n].tick<=end)n++
    if(!n)return
    front=queue[n-1]
    // A seek may span thousands of ticks. Keep only the newest edit per segment.
    for(let j=n-1;j>=0;j--){
      const {values}=queue[j]
      queuedBytes-=values.byteLength+1024
      for(let k=0;k<values.length;k+=8)
        if(!edits.has(values[k]))edits.set(values[k],values.subarray(k+1,k+8))
    }
    front.values=null
    queue.splice(0,n)
  }
  function clearAhead(){
    queue.length=0;edits.clear();queuedBytes=0;front=null;shown=-1;coldAtPaint=0
  }
  function prepare(time,scale,deadline){
    const end=max(0,Math.floor((time-start)*hz+1e-8))
    if(scale!==ratio||end<shown){
      clearAhead()
    }else if(queue.length){
      consume(end)
      if(end<tick)return true
      body.restore(front.body)
    }
    front=null
    return advance(time,scale,deadline)
  }
  function draw(amount,head,time=start,scale=1,deadline=Infinity){
    if(!deadline||!prepare(time,scale,deadline)){
      rope.count=min(painted,Math.floor(amount/step));live.visible=false
      return false
    }
    shown=max(0,Math.floor((time-start)*hz+1e-8))
    if(front)body.restore(front.body)
    else{
      // Refresh the cooling band only. Multipliers decay to white, so a cold
    // segment uses the selected material colour even after a colour change.
    for(let i=min(coldAtPaint,line.cold);i<line.count;i++)line.dirty.add(i)
    coldAtPaint=line.cold
    }
    let first=limit,last=-1
    function paint(i,p,q,heat){
      rope.setMatrixAt(i,stretch(matrix,p,q,.22+.045*heat))
      rope.setColorAt(i,tint.setRGB(1+.6*heat,1+.35*heat,1+.18*heat))
      first=min(first,i);last=max(last,i)
    }
    for(const [i,v] of edits)paint(i,a.fromArray(v,1),b.fromArray(v,4),v[0])
    edits.clear()
    for(const i of line.dirty)paint(i,line.points[i],line.points[i+1],1-line.hardness(i+1))
    if(last>=first){
      for(const attr of [rope.instanceMatrix,rope.instanceColor]){
        const stride=attr.itemSize,old=attr.updateRanges[0]
        const lo=min(first*stride,old?.start??Infinity),hi=max((last+1)*stride,old?old.start+old.count:0)
        attr.clearUpdateRanges();attr.addUpdateRange(lo,hi-lo);attr.needsUpdate=true
      }
      line.dirty.clear()
    }
    painted=rope.count=front?.count??line.count;live.visible=amount>0
    rope.position.copy(front?.offset??line.offset)
    rope.quaternion.copy(front?.rotation??line.rotation)
    const lastPoint=front?outlet.copy(front.end):line.world(line.count,outlet)
    tipPoint.copy(lastPoint)
    if(amount<neck)lastPoint.copy(firstOutlet).setY(firstOutlet.y-amount*lengthRatio)
    const span=lastPoint.distanceTo(head)
    live.count=min(96,max(1,Math.ceil(span/.5)))
    a.copy(lastPoint)
    for(let i=1;i<=live.count;i++){
      const u=i/live.count
      b.lerpVectors(lastPoint,head,u)
      if(amount>=neck)b.y=max(.22,b.y-min(6,span*.19)*4*u*(1-u))
      if(i<live.count)b.y=body.support(b.x,b.z,b.y,max(lastPoint.y,head.y)+.22)
      live.setMatrixAt(i-1,stretch(matrix,a,b,.265-min(.13,span*.008)*4*u*(1-u)));a.copy(b)
    }
    live.instanceMatrix.needsUpdate=true
    return true
  }
  draw.advance=prepare
  draw.buffered=()=>queue.length/hz
  draw.prefetch=(scale,deadline,seconds)=>{
    if(shown<0&&!tick&&!rebuild&&scale===ratio){
      shown=0;line.world(0,tipPoint)
    }
    if(rebuild||jogged||scale!==ratio||shown<0||edits.size||line.dirty.size)return
    const stop=min(Math.floor((job.duration-start)*hz),shown+Math.round(seconds*hz))
    if(tick>=stop||queuedBytes>=aheadLimit)return
    const current=body.snapshot()
    if(queue.length)body.restore(queue.at(-1).body)
    else front={tick:shown,body:current,count:painted,offset:rope.position.clone(),
      rotation:rope.quaternion.clone(),end:tipPoint.clone(),hits:line.hits,landings:line.landings}
    while(tick<stop&&queuedBytes<aheadLimit&&performance.now()<deadline){
      advance(start+(tick+1)/hz,scale,Infinity)
      capture()
    }
    body.restore(current)
  }
  draw.manual=()=>{if(queue.length)clearAhead()}
  draw.progress=time=>min(99,Math.floor(100*tick/max(1,(time-start)*hz)))
  draw.jog=(vx,vz,h,tool)=>{
    jogged=true
    line.sweep(manualFrom.set(tool.x-vx*h,tool.y,tool.z-vz*h),tool)
    line.settle(h,body.moving)
  }
  draw.contacts=()=>({landings:front?.landings??line.landings})
  draw.moving=()=>line.moving
  draw.hits=()=>front?.hits??line.hits
  return draw
}

// Draw one growth plan per attachment. Seek and replay only change how much
// of the plan has been deposited, never the random directions or the bends.
function growthPlan(){
  const range=(a,b)=>a+Math.random()*(b-a),turn=Math.PI*2
  const angle=range(0,turn),hand=Math.random()<.5?-1:1,roll=Math.random()
  const arms=roll<.42?1:roll<.86?2:3
  const deposits=[]
  // A short collar at the outlet gives every branch a common root.
  for(let i=0;i<=32;i++){
    const a=angle+turn*i/32
    deposits.push({x:.39*cos(a),z:.39*sin(a),y:-.14+.046*sin(3*a),r:.31+.04*cos(5*a)})
  }
  const base=deposits.length
  for(let j=0;j<arms;j++){
    const heading=angle+(j?turn*j/arms+range(-.45,.45):0)
    const curl=(j&&Math.random()<.7?-hand:hand)*range(1.45,2.85)
    const length=range(2.05,2.55)*(j?range(.66,1):1)
    const thickness=range(.29,.39)*(j ? .88 : 1),phase=range(0,turn),rangeTurns=range(20,35)
    // Sample elevation as a direction cosine, rather than adding a small
    // height ripple to an always-horizontal arc. Leave the tip sideways
    // before turning up around the heater or drooping towards the bed.
    const elevation=range(-.96,.94),bow=range(-.26,.26),delay=j?range(.04,.37):0
    let px=0,py=-.16,pz=0
    // Sample a bent spine with a curling bead around it. Interleave branches
    // in feed order so two tips can advance together at different rates.
    const steps=Math.ceil(length/.038)
    for(let i=0;i<=steps;i++){
      const t=i/steps,a=heading+curl*t,swirl=phase+t*rangeTurns
      const side=.062*sin(swirl)+.07*sin(7*t+phase)
      if(i){
        const rise=T.MathUtils.clamp(elevation*ease(t*(elevation>0?4:9))+bow*sin(t*2*Math.PI),-.98,.98)
        const horizontal=length/steps*Math.sqrt(1-rise*rise)
        px+=horizontal*cos(a);pz+=horizontal*sin(a);py+=rise*length/steps
      }
      const x=px-side*sin(a),z=pz+side*cos(a),y=py+.065*cos(swirl)
      const r=thickness*(.89+.19*sin(Math.PI*t)+.09*sin(swirl*.7)+.045*cos(39*t+phase)-.23*t**5)
      deposits.push({x,y,z,r,at:delay+t*(1-delay)})
    }
  }
  // Leave an empty border for a closed marching-cubes surface even when a
  // long branch grows straight into a grid boundary.
  let extent=0
  for(const p of deposits)extent=max(extent,Math.hypot(p.x,p.z)+p.r,Math.abs(p.y)+p.r)
  const scale=1.68/extent
  for(const p of deposits){p.x*=scale;p.y*=scale;p.z*=scale;p.r*=scale}
  deposits.sort((a,b)=>(a.at??-1)-(b.at??-1))
  return {deposits,base,scale,heading:angle,curve:hand*range(.45,1.15),spread:range(.31,.5)}
}

function plastic(mass,material,remaining,plan){
  const n=52,span=2,step=2*span/n
  const skin=shadow(new MarchingCubes(n,material,false,false,23000))
  skin.isolation=0;skin.scale.setScalar(span);skin.frustumCulled=false
  mass.add(skin)
  const {deposits,base}=plan
  // Keep the uncut folds. Recut the cavity in physical mm as the lump grows.
  const field=new Float32Array(skin.field.length)
  function deposit({x,y,z,r}){
    const pad=r+.16
    const lo=p=>max(1,Math.floor((p-pad+span)/step)),hi=p=>min(n-2,Math.ceil((p+pad+span)/step))
    const x0=lo(x),x1=hi(x),y0=lo(y),y1=hi(y),z0=lo(z),z1=hi(z)
    for(let k=z0;k<=z1;k++)for(let j=y0;j<=y1;j++){
      const yz=(k*step-span-z)**2+(j*step-span-y)**2
      for(let i=x0,index=(k*n+j)*n+i;i<=x1;i++,index++){
        const v=r-Math.sqrt(yz+(i*step-span-x)**2),old=field[index]
        const blend=max(0,.075-Math.abs(v-old))
        field[index]=max(v,old)+blend*blend/.3
      }
    }
  }
  let built=0,previousSize=-1,previousGap=-1,bottom=0,rawVolume=0
  const size={sy:1,offset:0,volume:0}
  const radii=Float32Array.from({length:n*n},(_,i)=>Math.hypot(i%n*step-span,Math.floor(i/n)*step-span))
  // Swept profile of the visible nozzle. Each section starts at its lower
  // shoulder. Inflate for the maximum tilt and a fraction of a mesh cell.
  function carve(sx,sy,offset){
    skin.field.set(field)
    const pad=.045+step*sx*.52
    for(let j=1;j<n-1;j++){
      const y=(j*step-span)*sy+offset
      if(y< -pad-.6)continue
      for(let k=1;k<n-1;k++)for(let i=1,index=(k*n+j)*n+1;i<n-1;i++,index++){
        if(field[index]<-.16)continue
        const r=radii[k*n+i]*sx,high=y+maxTilt*r+pad,side=r-maxTilt*Math.abs(y)-pad
        const tip=max(-high,side-.55-.24*max(0,high)),flare=max(1.95-high,side-2.32)
        const heater=max(2.4-high,side-min(8,6+.5*max(0,high-2.4)))
        skin.field[index]=min(field[index],min(tip,flare,heater)/sx)
      }
    }
  }
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3()
  // Batch neighbouring deposits. Growth in overall volume and sway stay continuous.
  const stages=min(128,max(12,Math.ceil(remaining*6)))
  const counts=[base]
  for(let i=1;i<=stages;i++){
    let k=counts[i-1]
    while(k<deposits.length&&deposits[k].at<=i/stages)k++
    counts.push(k)
  }
  return (amount,mm3,height)=>{
    const fraction=Math.sqrt(amount/remaining)
    const stage=Math.round(min(1,fraction)*stages)
    const count=counts[stage]
    const bin=Math.floor(Math.log(mm3)/.1),bucket=Math.exp(bin*.1)
    if(built!==count){
      if(!built||built>count){field.fill(-1);built=0}
      while(built<count)deposit(deposits[built++])
      let cells=0
      bottom=0
      for(let i=0;i<field.length;i++)if(field[i]>0){
        cells++;bottom=max(bottom,span-Math.floor(i/n)%n*step)
      }
      rawVolume=cells*step**3
      previousSize=-Infinity
    }
    const r=Math.cbrt(bucket/rawVolume),clearance=min(2.2,Math.floor(height/r*32)/32)
    const free=min(1,clearance/2.2)
    const sx=max(1.9/plan.scale,r/Math.sqrt(.58+.42*free)),sy=r**3/(sx*sx)
    const gap=min(clearance*r/sy,bottom+.4)
    if(previousSize===bin&&previousGap===clearance)return size
    previousSize=bin;previousGap=clearance
    // At very small E, spread the bead around the tip rather than shrinking
    // the metal with it. The bed cuts off the bottom of the available space.
    const offset=max(-.32*r,(bottom+step-gap*.68)*sy)
    carve(sx,sy,offset)
    skin.normal_cache.fill(0);skin.update()
    // Integrate the closed surface once per topology change. Each triangle
    // bounds a signed tetrahedron with the origin. Ignore unused buffer slots.
    const p=skin.positionArray
    let sum=0
    for(let i=0;i<skin.count*3;i+=9){
      a.fromArray(p,i);b.fromArray(p,i+3);c.fromArray(p,i+6)
      sum+=a.dot(b.cross(c))
    }
    size.volume=Math.abs(sum)*span**3/6
    size.sy=sy;size.offset=offset
    for(const a of [skin.geometry.attributes.position,skin.geometry.attributes.normal]){
      a.clearUpdateRanges();a.addUpdateRange(0,skin.count*3)
    }
    return size
  }
}

function buildup(root,job,cut,material,plan){
  const joint=new T.Group(),mass=new T.Group()
  root.add(joint);joint.add(mass)
  const grow=plastic(mass,material,job.filament-cut.filament,plan)
  return (amount,head,rotation)=>{
    joint.visible=amount>0
    joint.position.copy(head)
    joint.quaternion.copy(rotation)
    if(!amount){joint.scale.setScalar(0);return joint.position}
    const mm3=amount*job.filamentArea
    const {volume,sy,offset}=grow(amount,mm3,head.y)
    const r=Math.cbrt(mm3/volume)
    joint.scale.setScalar(r)
    // Replace the displaced volume radially, never by growing up into the
    // heater shoulder. Preserve the physical heights used by the cutter.
    const radial=Math.sqrt(mm3/(volume*sy))/r
    mass.scale.set(radial,sy/r,radial)
    mass.position.set(0,offset/r,0)
    return joint.position
  }
}

export function createFailure(anchor,piece){
  const root=new T.Group(),material=new T.MeshStandardMaterial({color:0xff7026,roughness:.36})
  root.position.copy(anchor);root.scale.setScalar(.001);root.visible=false
  const origin=new T.Vector3(),head=new T.Vector3(),rotatedPivot=new T.Vector3()
  const pivot=new T.Vector3()
  let fault=null,active=null,ratio=1,grams=0,pending=null
  function reset(){
    pending=null
    if(fault){
      root.traverse(o=>{if(o.isMesh)o.geometry.dispose();if(o.isInstancedMesh)o.dispose()})
      root.clear();fault=null
    }
    active=null;grams=0;root.visible=false;piece.position.set(0,0,0);piece.rotation.set(0,0,0)
  }
  const push=new T.Vector3()
  function orient(bond,bend,point,amount){
    point.y=max(point.y,origin.y)
    // Expanding melt pushes the old bond outwards. Use net E, not elapsed
    // time, so a dwell cannot move the part and seeking is reversible.
    const {heading,curve,spread}=bond.plan
    const radius=Math.cbrt(1+amount*fault.job.filamentArea)-1
    const growth=radius/(radius+4),angle=heading+curve*growth
    push.set(cos(angle),0,sin(angle)).multiplyScalar(radius*spread)
    const tilt=min(maxTilt,(point.y-origin.y)/bond.radius)
    const yaw=.055*(bond.lever.z*bend.x-bond.lever.x*bend.y)+curve*.09*growth
    const dx=bend.x+.5*growth*cos(angle),dz=bend.y+.5*growth*sin(angle)
    const lean=tilt/max(1,Math.hypot(dx,dz))
    piece.rotation.set(-lean*dz,yaw,lean*dx,'YXZ')
  }
  function atBond(bond){
    piece.position.copy(anchor).addScaledVector(bond,.001).addScaledVector(push,.001)
      .sub(rotatedPivot.copy(pivot).applyQuaternion(piece.quaternion))
  }
  function trigger(mode,job,time,manualHead=null){
    if(mode==='loose'&&fault?.mode==='stuck'&&fault.job===job&&time>=fault.start&&!fault.release){
      // Preserve the attached interval for rewind. Freeze its actual pose and
      // finite-difference the rigid transform to inherit translation and spin.
      const cut=job.sample(time),before=max(fault.start,time-1/240)
      this.frame(cut,time,manualHead);piece.updateMatrix()
      const rotation=piece.quaternion.clone()
      const joint=root.children[0],mass=joint.children[0],skin=mass.children[0]
      const release={start:time,cut,mode,rotation,matrix:piece.matrix.clone(),
        head:head.clone(),amount:cut.filament-fault.cut.filament,joint}
      if(joint.visible){
        mass.updateMatrix();skin.updateMatrix()
        release.skin=skin
        // The contact is no longer the original pivot after outward growth.
        release.pivot=anchor.clone().addScaledVector(head,.001).applyMatrix4(piece.matrix.clone().invert())
        const localTip=release.pivot.clone().sub(anchor).multiplyScalar(1000)
        release.local=new T.Matrix4().makeTranslation(localTip.x,localTip.y,localTip.z)
          .scale(joint.scale).multiply(mass.matrix).multiply(skin.matrix)
      }
      // Keep the sampled geometry untouched while evaluating the previous pose.
      const bond=fault.body
      const previous=manualHead?new T.Vector3(-bond.jogSpeed.x/240,0,-bond.jogSpeed.y/240).add(manualHead)
        :nozzle(new T.Vector3(),job.sample(before))
      orient(bond,bond.prior,previous,manualHead?release.amount:max(0,job.sample(before).filament-fault.cut.filament))
      atBond(previous);piece.updateMatrix()
      release.prior=piece.matrix.clone()
      const dq=rotation.clone().multiply(piece.quaternion.clone().invert())
      release.spin=new T.Vector3(dq.x,dq.y,dq.z).multiplyScalar(480*Math.sign(dq.w)).clampLength(0,36)
      release.body=detached(job,time,fault.cut,anchor,objectVolume(job,cut.filament)*density,release)
      release.body.pose(piece)
      release.draw=spaghetti(root,job,cut,material,time,release.body)
      fault.release=release;active=release
      return time
    }
    reset()
    if(!job?.prints||!['loose','stuck'].includes(mode))return null
    const now=job.sample(time)
    // At the start, let a recognizable base form first. At the end, replay the same fault.
    const start=now.filament<=job.prime||now.filament>=job.filament?job.atFilament(job.prime+(job.filament-job.prime)*.18):time
    const cut=job.sample(start)
    nozzle(origin,cut)
    pivot.copy(origin).multiplyScalar(.001).add(anchor)
    const body=mode==='stuck'?adhesion(job,start,cut):detached(job,start,cut,anchor,objectVolume(job,cut.filament)*density)
    if(mode==='stuck')body.plan=growthPlan()
    fault={start,mode,job,cut,body,
      draw:mode==='loose'?spaghetti(root,job,cut,material,start,body):buildup(root,job,cut,material,body.plan)}
    active=fault
    return start
  }
  function frame(current,time,manualHead,budget=Infinity){
    pending=null
    grams=current?this.massAt(current.filament):0
    root.visible=false;piece.position.set(0,0,0);piece.rotation.set(0,0,0)
    if(!fault||!current||time<fault.start)return current
    root.visible=true
    const {cut,release}=fault
    active=release&&time>=release.start?release:fault
    const {mode,draw,body}=active,amount=max(0,current.filament-active.cut.filament)
    if(manualHead)head.copy(manualHead);else nozzle(head,current)
    if(mode==='loose'){
      if(manualHead)draw.manual()
      const ready=draw(amount,head,time,ratio,budget&&performance.now()+budget)
      if(!ready)pending={draw,time}
      else if(!manualHead)body.sample(time,ratio)
      body.pose(piece)
      if(release){
        // The original bond point is fixed in the print's local frame. Rebuild
        // the same frozen skin after a seek, never from post-release filament.
        fault.draw(release.amount,release.head,piece.quaternion)
        release.joint.position.copy(release.pivot??pivot).applyQuaternion(piece.quaternion)
          .add(piece.position).sub(anchor).multiplyScalar(1000)
      }
    }else{
      if(!manualHead)body.sample(time,ratio)
      if(release)release.draw(0,head)
      orient(body,body.bend,head,amount)
      const bond=draw(amount,head,piece.quaternion)
      atBond(bond)
    }
    return cut
  }
  return {root,trigger,frame,reset,setColor(color){material.color.copy(color)},
    get buffered(){return active?.draw.buffered?.()??0},
    prefetch(ms,seconds){
      if(!pending&&active?.mode==='loose')
        active.draw.prefetch(ratio,performance.now()+ms,seconds)
    },
    get pending(){return !!pending},
    get progress(){return pending?.draw.progress(pending.time)??100},
    catchUp(budget){
      if(!pending)return true
      return pending.draw.advance(pending.time,ratio,performance.now()+budget)
    },
    set massScale(value){ratio=value},
    massAt(filament){
      const loose=fault?.release??(fault?.mode==='loose'?fault:null)
      return fault?objectVolume(fault.job,loose?min(filament,loose.cut.filament):filament)*density*ratio:0
    },
    buildupAt(filament){return fault?.mode==='stuck'?max(0,min(filament,fault.release?.cut.filament??Infinity)-fault.cut.filament)*fault.job.filamentArea:0},
    get released(){return !!fault?.release},
    get stuck(){return root.visible&&active?.mode==='stuck'},
    get hits(){return active?.body.hits??0},
    get strandHits(){return active?.draw.hits?.()??0},
    get strandContacts(){return active?.draw.contacts?.()},
    get moving(){return root.visible&&!!(active?.body.moving||active?.draw.moving?.())},
    jog(vx,vz,h,tool=head){
      if(!root.visible||!active||pending||this.buffered)return
      active.body.jog(vx,vz,h,active.mode==='loose'?ratio:grams,tool)
      active.draw.jog?.(vx,vz,h,tool)
    }
  }
}
