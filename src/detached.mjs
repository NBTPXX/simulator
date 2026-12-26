import * as T from 'three'
import {nozzleContacts,rubChance,rubThreshold} from './nozzle.mjs'

// Local axes are those of the scene (Y up); distances in mm, time in seconds.
const {min,max,abs}=Math
const V=T.Vector3,up=new V(0,1,0),dt=1/240

function printedBody(job,cut,release){
  const surface=nozzleContacts(),total=(release?.cut??cut).filament-job.prime
  const centre=new V(),second=new T.Matrix3().set(0,0,0,0,0,0,0,0,0)
  // Keep a small contact hull, not thousands of individual extrusion meshes.
  // Include diagonal extremes and denser oblique samples for round parts.
  const dirs=[],points=[],support=[]
  for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)for(let z=-1;z<=1;z++){
    if(x||y||z)dirs.push(new V(x,y,z))
  }
  for(let i=0;i<64;i++){
    const y=(i+.5)/32-1,r=Math.sqrt(1-y*y),a=i*2.39996323
    dirs.push(new V(r*Math.cos(a),y,r*Math.sin(a)))
  }
  for(const d of dirs){points.push(new V());support.push(-Infinity)}
  function extreme(p,count){
    for(let i=0;i<count;i++){
      const projection=dirs[i].dot(p)
      if(projection>support[i]){support[i]=projection;points[i].copy(p)}
    }
  }
  const mid=new V(),span=new V(),outer=new T.Matrix3()
  function moment(p,w){
    const {x,y,z}=p
    outer.set(x*x,x*y,x*z,y*x,y*y,y*z,z*x,z*y,z*z)
    for(let i=0;i<9;i++)second.elements[i]+=outer.elements[i]*w
  }
  let index=0
  const stride=max(1,Math.ceil(cut.complete/4096))
  job.printedAt(cut,(a,b,e)=>{
    surface.strand(a,b)
    const count=index++%stride===0?dirs.length:26
    extreme(a,count);extreme(b,count)
    // Integrate a line of uniform density, weighted by its actual E advance.
    const w=e/total
    mid.addVectors(a,b).multiplyScalar(.5);span.subVectors(a,b)
    centre.addScaledVector(mid,w);moment(mid,w);moment(span,w/12)
  })
  if(release?.skin){
    // Frozen folds share the original part's frame and contribute mass and
    // inertia in proportion to the actual E deposited after adhesion.
    const {skin,local}=release,w=(release.cut.filament-cut.filament)/total/skin.count
    for(let i=0;i<skin.count;i++){
      mid.fromArray(skin.positionArray,3*i).applyMatrix4(local)
      extreme(mid,dirs.length);surface.add(mid)
      centre.addScaledVector(mid,w);moment(mid,w)
    }
  }
  moment(centre,-1)
  const m=second.elements,trace=m[0]+m[4]+m[8]
  second.multiplyScalar(-1)
  for(const i of [0,4,8])m[i]+=trace+1 // regularize one-bead, near-zero axes
  const hull=points.filter((p,i)=>points.findIndex(q=>p.equals(q))===i)
  for(const p of hull)p.sub(centre)
  return {centre,hull,invInertia:second.invert(),surface}
}

export function detached(job,start,cut,anchor,baseGrams,release=null){
  const {centre,hull,invInertia,surface}=printedBody(job,cut,release)
  const origin=anchor.clone().addScaledVector(centre,.001)
  const position=centre.clone(),velocity=new V(),omega=new V(),rotation=new T.Quaternion()
  const dq=new T.Quaternion(),inverse=new T.Quaternion(),axis=new V(),arm=new V()
  const dv=new V(),torque=new V(),response=new V(),pointSpeed=new V(),tangent=new V()
  const world=hull.map(()=>new V()),contacts=[]
  const normalTotals=new Float64Array(hull.length),rebounds=new Float64Array(hull.length)
  const hit=new V(-cut.y,cut.z,-cut.x).sub(centre)
  const first=release?.cut??cut,initial=job.sample(start+dt),kick=new V(first.y-initial.y,0,first.x-initial.x)
  const from=new V(),to=new V(),toolSpeed=new V()
  let hits=0,rubTrials=0
  const seed=Math.round(start*1e6)
  const forward=new V()
  function shove(r,speed,grip){
    // A caught edge follows the tool even if an oblique impact would mostly
    // spin it. Do not brake a piece already sliding faster than the nozzle.
    if(speed>0){
      forward.copy(toolSpeed).setY(0).divideScalar(speed)
      const along=velocity.dot(forward),closing=max(0,speed-along)
      // A motor-driven nozzle keeps moving through contact. The light-part
      // vibration gain would make even a 1 g print almost impossible to push.
      const drive=closing*max(min(.85,gain*.55*grip),transfer*grip)
      dv.addScaledVector(forward,max(0,drive-dv.dot(forward)))
      // Only a fast closing strike can lift the part. Bound repeated kicks
      // when several consecutive steps sweep across the same surface.
      // The bed reaction lifts the centre of mass; only the direct impulse
      // acts at the nozzle, otherwise a fast catch just tips the part over.
      const lift=max(0,min(speed,closing)-100)*min(.72,.5*gain)*min(1,gain)*grip
      if(lift>0)velocity.y+=max(0,lift-max(0,velocity.y)-max(0,dv.y))
    }
    push(r,dv);hits++;rest=0
  }
  function rub(gap,r){
    const chance=rubChance(gap)
    if(!chance||(toolSpeed.x===0&&toolSpeed.z===0))return
    if(rubThreshold(seed+(++rubTrials))>=chance)return
    dv.set(0,0,0)
    shove(r,Math.hypot(toolSpeed.x,toolSpeed.z),.5+.5*chance)
  }
  function contact(r,n,depth){
    const approach=pointSpeed.crossVectors(omega,r).add(velocity).sub(toolSpeed).negate().dot(n)
    // A horizontal pass tangent to a flat top is not a lateral strike.
    if(approach<.01||n.dot(toolSpeed)<=0||(n.y<-.65&&toolSpeed.y>=0))return false
    const lever=1+response.crossVectors(angular(torque,r,n),r).dot(n)
    const speed=Math.hypot(toolSpeed.x,toolSpeed.z)
    // A slow pass shoves the part. A fast side strike can flick a light part
    // upward. Bound the impulse from the nozzle and apply it off-centre.
    const impulse=min(approach*(1.02+min(.45,speed/1100))/lever,1200/(1+baseGrams*ratio))
    dv.copy(n).multiplyScalar(impulse)
    shove(r,speed,1)
    position.addScaledVector(n,min(.3,depth*.35))
    return true
  }
  if(kick.lengthSq()<1e-9)kick.set(.8,0,-.6)
  kick.normalize()
  let tick=0,prev=cut,lastX=0,lastZ=0,ratio=1,gain=1,transfer=0,live=false,rest=0

  // Impulse divided by mass. Transform the lever torque through the local
  // inertia tensor, so broad, thin pieces resist tipping about their long base.
  function angular(out,r,impulse){
    return out.crossVectors(r,impulse).applyQuaternion(inverse).applyMatrix3(invInertia).applyQuaternion(rotation)
  }
  function push(r,impulse){
    velocity.add(impulse);omega.add(angular(torque,r,impulse))
  }
  function setMass(scale){
    ratio=scale
    // Extra ballast reduces entrainment, but never weakens the direct hit.
    transfer=min(.98,1.08/(1+.38*Math.sqrt(baseGrams*scale)))/max(1,scale**1.5)
    gain=2/(1+Math.pow(baseGrams*scale/.075,1.12))
  }
  function reset(scale){
    position.copy(centre);velocity.set(0,0,0);omega.set(0,0,0);rotation.identity();inverse.identity()
    tick=rest=hits=rubTrials=0;prev=first;setMass(scale);live=false
    lastX=(first.y-initial.y)/dt;lastZ=(first.x-initial.x)/dt
    if(release){
      position.copy(origin).applyMatrix4(release.matrix).sub(anchor).multiplyScalar(1000)
      rotation.copy(release.rotation);inverse.copy(rotation).invert()
      velocity.copy(origin).applyMatrix4(release.prior).sub(anchor).multiplyScalar(1000)
      velocity.subVectors(position,velocity).multiplyScalar(1/dt).clampLength(0,850)
      omega.copy(release.spin)
      return
    }
    // A finite snag releases at the last printed point. Later tangled strands
    // stay on the bed and never add mass to the detached object.
    push(hit,dv.copy(kick).multiplyScalar(210*gain).setY(28*gain))
    velocity.y+=202*gain // normal release of the compressed base
    omega.clampLength(0,32)
  }
  reset(1)

  function collide(){
    inverse.copy(rotation).invert()
    let low=Infinity,left=Infinity,right=-Infinity,back=Infinity,front=-Infinity
    for(let i=0;i<hull.length;i++){
      const r=world[i].copy(hull[i]).applyQuaternion(rotation)
      low=min(low,r.y);left=min(left,r.x);right=max(right,r.x);back=min(back,r.z);front=max(front,r.z)
    }
    // Soft edge stops keep small parts in the work area. Oversize projections
    // can overhang instead of being squeezed between the two limits.
    if(right-left<220){
      if(position.x+left< -110){position.x=-110-left;velocity.x=abs(velocity.x)*.32}
      if(position.x+right>110){position.x=110-right;velocity.x=-abs(velocity.x)*.32}
    }
    if(front-back<220){
      if(position.z+back< -110){position.z=-110-back;velocity.z=abs(velocity.z)*.32}
      if(position.z+front>110){position.z=110-front;velocity.z=-abs(velocity.z)*.32}
    }
    const margin=.1+.2*Math.sqrt(max(0,1-axis.copy(up).applyQuaternion(inverse).y**2))
    if(position.y+low>margin+.001){rest=0;return}
    position.y=margin-low
    contacts.length=0
    // A wide, thin part can otherwise rock between corners indefinitely.
    // Include points about to touch the bed within one integration step.
    for(const r of world){
      const closing=-velocity.y-omega.z*r.x+omega.x*r.z
      if(r.y<=low+max(.12,min(.35,closing*dt)))contacts.push(r)
    }
    // Accumulate the normal impulse per contact. Allow a later contact to
    // unload a previous one so gravity doesn't pump energy into a flat face.
    normalTotals.fill(0)
    for(let i=0;i<contacts.length;i++){
      const incoming=pointSpeed.crossVectors(omega,contacts[i]).y+velocity.y
      rebounds[i]=contacts[i].y<=low+.12&&incoming< -80?-incoming*.29:0
    }
    for(let pass=0;pass<8;pass++)for(let i=0;i<contacts.length;i++){
      const r=contacts[i]
      const delta=rebounds[i]-velocity.y-pointSpeed.crossVectors(omega,r).y
      angular(torque,r,up)
      const change=max(-normalTotals[i],delta/(1+response.crossVectors(torque,r).y))
      normalTotals[i]+=change;velocity.y+=change;omega.addScaledVector(torque,change)
    }
    for(let i=0;i<contacts.length;i++){
      const r=contacts[i],normal=normalTotals[i]
      tangent.crossVectors(omega,r).add(velocity).setY(0)
      const speed=tangent.length()
      if(speed>1e-6){
        tangent.multiplyScalar(-1/speed)
        angular(torque,r,tangent)
        const drag=min(.32*normal,speed/(1+response.crossVectors(torque,r).dot(tangent)))
        velocity.addScaledVector(tangent,drag);omega.addScaledVector(torque,drag)
      }
    }
    omega.multiplyScalar(.985)
    if(velocity.lengthSq()<36&&omega.lengthSq()<.1){
      if(++rest>=8){velocity.set(0,0,0);omega.set(0,0,0)}
    }else rest=0
  }
  function advance(vx,vz,h){
    // Carriage speed changes shake the bed. Each shock has a bounded impulse,
    // not a prescribed displacement or a frame-rate dependent random walk.
    const dx=vx-lastX,dz=vz-lastZ
    lastX=vx;lastZ=vz
    const change=Math.hypot(dx,dz)
    if(change>.0001){
      rest=0
      const shock=min(change,250)*gain
      dv.set(-dx/change,.92,-dz/change).multiplyScalar(shock)
      arm.copy(hit).applyQuaternion(rotation).multiplyScalar(.52)
      push(arm,dv)
    }
    toolSpeed.subVectors(to,from).divideScalar(h)
    surface.sweep(from,to,centre,position,rotation,inverse,contact,rub)
    if(rest>=8)return
    velocity.y-=9810*h
    velocity.clampLength(0,850);omega.clampLength(0,36)
    position.addScaledVector(velocity,h)
    const spin=omega.length()
    if(spin>1e-8)rotation.premultiply(dq.setFromAxisAngle(axis.copy(omega).divideScalar(spin),spin*h)).normalize()
    collide()
  }
  // Bound the rewind cache. Skip long uniform moves only after the body sleeps.
  const cache=new Map(),interval=480
  function snapshot(){
    return {tick,ratio,p:position.clone(),v:velocity.clone(),w:omega.clone(),q:rotation.clone(),x:lastX,z:lastZ,rest,prev,hits,rubTrials}
  }
  function restore(saved){
    tick=saved.tick;setMass(saved.ratio);live=false
    position.copy(saved.p);velocity.copy(saved.v);omega.copy(saved.w);rotation.copy(saved.q)
    inverse.copy(rotation).invert()
    lastX=saved.x;lastZ=saved.z;rest=saved.rest;prev=saved.prev;hits=saved.hits
    rubTrials=saved.rubTrials
  }
  function sample(time,scale){
    const end=Math.floor((time-start)/dt+1e-8)
    if(live||scale!==ratio||end<tick){
      if(scale!==ratio||live)cache.clear()
      reset(scale)
      for(const key of cache.keys())if(key<=end&&key>tick)tick=key
      if(tick)restore(cache.get(tick))
    }
    while(tick<end){
      if(rest>=8&&end-tick>2&&!lastX&&!lastZ&&prev.startZ===prev.z){
        const skip=min(end,Math.floor((prev.segmentEnd-start)/dt))
        if(skip>tick+1&&job.sample(start+(tick-1)*dt).index===prev.index){
          const prior=job.sample(start+(skip-1)*dt)
          tick=skip;prev=job.sample(start+tick*dt)
          lastX=(prior.y-prev.y)/dt;lastZ=(prior.x-prev.x)/dt
          continue
        }
      }
      const next=job.sample(start+(++tick)*dt)
      from.set(-prev.y,prev.z,-prev.x);to.set(-next.y,next.z,-next.x)
      advance((prev.y-next.y)/dt,(prev.x-next.x)/dt,dt);prev=next
      if(tick%interval===0){
        cache.set(tick,snapshot())
        if(cache.size>512)cache.delete(cache.keys().next().value)
      }
    }
  }
  function jog(vx,vz,h,scale,head){
    if(scale!==ratio)setMass(scale)
    if(!live){live=true;lastX=lastZ=0}
    to.copy(head);from.set(head.x-vx*h,head.y,head.z-vz*h)
    advance(vx,vz,h)
  }
  function pose(piece){
    piece.quaternion.copy(rotation)
    piece.position.copy(anchor).addScaledVector(position,.001).sub(axis.copy(origin).applyQuaternion(rotation))
  }
  function support(x,z,low,high){
    return surface.support(x,z,low,high,centre,position,inverse)
  }
  function nearLink(a,b,ceiling){return surface.nearLink(a,b,ceiling,centre,position,inverse)}
  // Anchors on the released part are stored in its rigid, centre-relative frame.
  function local(p){return p.clone().sub(position).applyQuaternion(inverse)}
  function worldPoint(out,p){return out.copy(p).applyQuaternion(rotation).add(position)}
  return {sample,snapshot,restore,jog,pose,support,nearLink,local,worldPoint,get hits(){return hits},get moving(){return rest<8||lastX!==0||lastZ!==0}}
}
