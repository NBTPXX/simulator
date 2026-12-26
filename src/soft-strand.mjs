import {Vector3 as V,Quaternion,Box3} from 'three'
import {nozzleProfile} from './nozzle.mjs'
import {headVolume} from './head-volume.mjs'

// One rigid body in bed coordinates (mm). Samples are immutable in
// its local frame; only a short-lived contact displacement changes the mesh.
export function softStrand(limit,seed,body=null){
  const points=[],rest=[],born=new Float64Array(limit+1),dirty=new Set()
  const offset=new V(),velocity=new V(),bend=new Map(),grid=new Map(),samples=[]
  const radius=.22,cell=4,key=(x,z)=>x*65536+z
  const rotation=new Quaternion(),inverse=new Quaternion(),stepQ=new Quaternion()
  const omega=new V(),centre=new V(),lever=new V(),axis=new V(),up=new V(0,1,0)
  const normal=new V(0,1,0),worldCentre=new V(),surface=new V(),blocks=[]
  let moment=0
  function world(i,out){return out.copy(points[i]).applyQuaternion(rotation).add(offset)}
  // Block bounds reject most of a long strand without skipping any low tip.
  function supportHeight(){
    normal.copy(up).applyQuaternion(inverse)
    lowest=Infinity
    for(let k=0;k<blocks.length;k++){
      const {min:a,max:b}=blocks[k],{x,y,z}=normal
      if(x*(x>0?a.x:b.x)+y*(y>0?a.y:b.y)+z*(z>0?a.z:b.z)>=lowest)continue
      for(let i=k*64;i<=Math.min(count,k*64+63);i++){
        const d=rest[i].dot(normal)
        if(d<lowest){lowest=d;lowestIndex=i}
      }
    }
  }
  let time=0,count=0,cold=0,hits=0,landings=0,lowest=0,contact=-1,probe=0,grounded=false
  function hardness(i){
    const t=Math.min(1,Math.max(0,(time-born[i])/.15))
    return t*t*(3-2*t)
  }
  function reset(first){
    fresh=time=count=cold=hits=landings=probe=0;contact=-1;grounded=false
    offset.setScalar(0);velocity.setScalar(0);dirty.clear();bend.clear();grid.clear();samples.length=0
    lowestIndex=0;lowest=first.y;rest[0]=first.clone();points[0]=first.clone();born[0]=0
    rotation.identity();inverse.identity();omega.setScalar(0);normal.copy(up)
    centre.copy(first);moment=0;blocks.length=0;blocks.push(new Box3().expandByPoint(first))
  }
  function index(i){
    const a=rest[i-1],b=rest[i],n=Math.max(1,Math.ceil(a.distanceTo(b)/.65))
    for(let j=i===1?0:1;j<=n;j++){
      const p=new V().lerpVectors(a,b,j/n)
      const k=key(Math.floor(p.x/cell),Math.floor(p.z/cell))
      if(!grid.has(k))grid.set(k,[])
      grid.get(k).push(samples.length);samples.push({p,i:j*2<n?i-1:i})
    }
    const block=blocks[i>>6]??=new Box3()
    block.expandByPoint(a).expandByPoint(b)
    block.first??=samples.length-n-(i===1?1:0)
    block.end=samples.length
    moment+=centre.distanceToSquared(b)*i/(i+1)
    centre.lerp(b,1/(i+1))
    const y=b.dot(normal)
    if(y<lowest){lowest=y;lowestIndex=i}dirty.add(i-1)
  }
  let fresh=0,lowestIndex=0
  function append(v){
    const i=++count
    // A new soft strand cannot jack the existing pile off the bed.
    rest[i]=v.clone().setY(Math.max(radius,v.y)).sub(offset).applyQuaternion(inverse)
    points[i]=rest[i].clone();born[i]=time;index(i)
  }
  function update(i){
    points[i].copy(rest[i])
    if(bend.has(i))points[i].add(bend.get(i))
    if(i)dirty.add(i-1)
    if(i<count)dirty.add(i)
  }
  // One spatial footprint, independent of vertex spacing and path order.
  const nearby=new Set()
  function deform(p,d){
    nearby.clear()
    const x=Math.floor(p.x/cell),z=Math.floor(p.z/cell)
    for(let u=x-2;u<=x+2;u++)for(let v=z-2;v<=z+2;v++){
      const list=grid.get(key(u,v))
      if(list)for(const j of list)nearby.add(samples[j].i)
    }
    for(const i of nearby){
      const w=1-rest[i].distanceToSquared(p)/36
      if(w<=0)continue
      const b=bend.get(i)??new V()
      b.addScaledVector(d,w*w).clampLength(0,1.6)
      b.addScaledVector(normal,Math.max(0,radius-rest[i].dot(normal)-offset.y-b.dot(normal)))
      bend.set(i,b);update(i)
    }
  }
  const motion=new V(),tip=new V(),impulse=new V()
  function sweep(from,to){
    const travel=motion.subVectors(to,from).length()
    if(!count||travel<1e-7)return
    let nearest=null,best=1
    const steps=Math.ceil(travel/.55)
    for(let s=0;s<=steps;s++){
      tip.lerpVectors(from,to,s/steps).sub(offset).applyQuaternion(inverse)
      const x=Math.floor(tip.x/cell),z=Math.floor(tip.z/cell)
      for(let u=x-1;u<=x+1;u++)for(let v=z-1;v<=z+1;v++){
        const list=grid.get(key(u,v))
        if(!list)continue
        for(const j of list){
          const {p,i}=samples[j]
          if(time-born[i]<.04)continue // don't hit the molten neck
          const dx=p.x-tip.x,dy=p.y-tip.y,dz=p.z-tip.z
          const length2=dx*dx+dy*dy+dz*dz
          if(length2>49)continue
          const vertical=dx*normal.x+dy*normal.y+dz*normal.z
          for(const [height,width] of nozzleProfile){
            const score=(length2+height*(height-2*vertical))/(width+radius)**2
            if(score<best){best=score;nearest=p}
          }
        }
      }
    }
    if(!nearest&&headVolume){
      const sweep=headVolume.sweep(from,to)
      for(const block of blocks){
        const {min:a,max:b}=block,{x,y,z}=normal
        if(offset.y+x*(x>0?b.x:a.x)+y*(y>0?b.y:a.y)+z*(z>0?b.z:a.z)<sweep.minY)continue
        for(let j=block.first;j<block.end;j++){
          const {p}=samples[j]
          if(sweep.touches(surface.copy(p).applyQuaternion(rotation).add(offset))){
            nearest=p;best=.2;break
          }
        }
        if(nearest)break
      }
    }
    if(!nearest)return
    hits++
    const grip=(1-.65*best)/(1+count/1800)
    impulse.copy(motion).clampLength(0,2)
    velocity.x+=impulse.x*grip*38;velocity.z+=impulse.z*grip*38
    velocity.clampLength(0,180)
    lever.subVectors(nearest,centre).applyQuaternion(rotation)
    omega.addScaledVector(axis.crossVectors(lever,impulse),grip*38/(1+moment/(count+1))).clampLength(0,30)
    deform(nearest,impulse.applyQuaternion(inverse).multiplyScalar(.8))
  }
  function settle(h,moving){
    time+=h
    if(!count)return
    while(cold<count&&hardness(cold+1)===1)cold++
    for(const [i,b] of bend){
      b.multiplyScalar(Math.exp(-18*h))
      if(b.lengthSq()<1e-7)bend.delete(i)
      update(i)
    }
    if(omega.lengthSq()>1e-6){
      // A grounded pile pivots about its supporting extremity. Gravity
      // resists climbing the rim and tips the pile once its centre crosses it.
      worldCentre.copy(centre).applyQuaternion(rotation)
      if(grounded){
        lever.subVectors(contact>=0?samples[contact].p:rest[lowestIndex],centre).applyQuaternion(rotation)
        axis.crossVectors(lever,up)
        const gain=9810*h/(1+moment/(count+1)+lever.lengthSq())
        if(axis.dot(omega)<0&&-axis.dot(omega)*gain>=omega.lengthSq())omega.setScalar(0)
        else omega.addScaledVector(axis,gain).clampLength(0,30)
      }
      if(omega.lengthSq()>1e-6){
        stepQ.setFromAxisAngle(axis.copy(omega).normalize(),omega.length()*h)
        rotation.premultiply(stepQ).normalize();inverse.copy(rotation).invert()
        offset.add(worldCentre).sub(surface.copy(centre).applyQuaternion(rotation))
        supportHeight()
        omega.multiplyScalar(Math.exp(-(grounded?4:.4)*h))
      }
    }
    const old=offset.y
    offset.addScaledVector(velocity,h);offset.y-=4905*h*h;velocity.y-=9810*h
    let floor=radius-lowest,next=-1
    // Reduce surface candidates to a single supporting contact. Recheck
    // the previous support and new material first, then rotate older samples.
    function test(j){
      const p=surface.copy(samples[j].p).applyQuaternion(rotation),x=p.x+offset.x,z=p.z+offset.z
      // support() includes the contact radius already. A side wall can
      // return a surface ABOVE the ray origin, even on every following tick.
      // Only catch a downward crossing; never climb to that higher surface.
      const low=p.y+Math.max(floor,offset.y),high=p.y+old
      if(high<=low)return
      const y=body.support(x,z,low,high+radius)
      if(y>low&&y<=high+1e-6){floor=Math.min(y,high)-p.y;next=j}
    }
    if(body){
      if(contact>=0)test(contact)
      for(let j=fresh;j<samples.length;j++)test(j)
      if(moving||!grounded||velocity.lengthSq()>1+9810**2*h*h)
        for(let n=0;n<Math.min(32,fresh);n++){test(probe%fresh);probe=(probe+1)%fresh}
    }
    fresh=samples.length
    if(offset.y<=floor){
      const impact=-velocity.y-9810*h
      offset.y=floor;velocity.y=0
      if(next>=0&&contact<0)landings++
      if(!grounded&&impact>5){
        const p=next>=0?samples[next].p:rest[lowestIndex]
        deform(p,impulse.copy(normal).multiplyScalar(Math.min(1,impact*.004)))
      }
      contact=next;grounded=true
      velocity.multiplyScalar(Math.exp(-9*h))
      if(velocity.lengthSq()<.001)velocity.setScalar(0)
    }else{grounded=false;contact=-1}
  }
  function snapshot(){
    const xyz=new Float64Array(3*(count+1))
    for(let i=0;i<=count;i++)rest[i].toArray(xyz,3*i)
    return {xyz,born:born.slice(0,count+1),time,count,cold,hits,landings,contact,probe,grounded,
      offset:offset.clone(),velocity:velocity.clone(),rotation:rotation.clone(),omega:omega.clone(),bend:[...bend].map(([i,b])=>[i,b.clone()]),
      bytes:xyz.byteLength+8*(count+1)+bend.size*96+256}
  }
  function* restore(s){
    reset(new V().fromArray(s.xyz))
    ;({time,count,cold,hits,landings,contact,probe,grounded}=s)
    offset.copy(s.offset);velocity.copy(s.velocity);born.set(s.born)
    for(let i=1;i<=count;i++){
      rest[i]=new V().fromArray(s.xyz,i*3);points[i]=rest[i].clone();index(i)
      if(i%256===0)yield
    }
    fresh=samples.length
    rotation.copy(s.rotation);inverse.copy(rotation).invert();omega.copy(s.omega);supportHeight()
    for(const [i,b] of s.bend){bend.set(i,b.clone());update(i)}
  }
  return {points,offset,rotation,world,dirty,reset,snapshot,restore,append,sweep,settle,hardness,
    get count(){return count},get hits(){return hits},get cold(){return cold},
    get landings(){return landings},get moving(){return !grounded||omega.lengthSq()>1e-6||velocity.lengthSq()>0||bend.size>0||cold<count}}
}
