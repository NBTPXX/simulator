import * as T from 'three'
import {headVolume} from './head-volume.mjs'

// A fresh reproducible draw per sweep and object, not per geometry sample.
export function rubThreshold(pass){
  let h=Math.imul(pass,0x9e3779b1)
  h=Math.imul(h^(h>>>16),0x7feb352d)
  h=Math.imul(h^(h>>>15),0x846ca68b)
  return ((h^(h>>>16))>>>0)/4294967296
}
export const rubChance=gap=>Math.max(0,Math.min(1,1-gap)) // gap in mm
export const nozzleProfile=[[.55,.55],[1.8,1.25],[4.1,2.35]]

// Sparse surface samples in the original print's frame, millimetres. Unlike a
// bounding box this leaves the centre of a tube and the gap under a bridge open.
export function nozzleContacts(){
  const V=T.Vector3,grid=new Map(),occupied=new Map(),cell=4
  const key=(x,y,z)=>(x*4096+y)*4096+z
  const min=new V(Infinity,Infinity,Infinity),max=min.clone().negate()
  const p=new V(),local=new V(),nearest=new V(),sample=new V(),normal=new V()
  let resolution=2
  function add(v,bead=0){
    // Coarsen large jobs instead of dropping all later layers and the lump.
    if(occupied.size>=180000){
      const previous=[...grid.values()],point=new V()
      resolution/=2;occupied.clear();grid.clear()
      for(const points of previous)for(let i=0;i<points.length;i+=4)add(point.fromArray(points,i),points[i+3])
    }
    const id=key(Math.round(v.x*resolution),Math.floor(v.y*resolution),Math.round(v.z*resolution))
    // Prefer the upper surface in a shared voxel: otherwise thin layers
    // disappear and the calculated clearance is up to a voxel too large.
    const saved=occupied.get(id)
    if(saved){
      const [points,i]=saved
      if(v.y+bead>points[i+1]+points[i+3]){
        points[i+1]=v.y;points[i+3]=bead;max.y=Math.max(max.y,v.y)
      }
      return
    }
    min.min(v);max.max(v)
    const k=key(Math.floor(v.x/cell),Math.floor(v.y/cell),Math.floor(v.z/cell))
    if(!grid.has(k)){
      const bucket=[]
      bucket.mid=new V(Math.floor(v.x/cell)+.5,Math.floor(v.y/cell)+.5,Math.floor(v.z/cell)+.5).multiplyScalar(cell)
      grid.set(k,bucket)
    }
    const points=grid.get(k)
    occupied.set(id,[points,points.length]);points.push(v.x,v.y,v.z,bead)
  }
  function strand(a,b){
    const n=Math.max(1,Math.ceil(p.subVectors(a,b).length()*resolution/.9))
    for(let i=0;i<=n;i++)add(p.lerpVectors(a,b,i/n),.1)
  }
  // Rounded tip and two widening sections of the nozzle above it.
  const profile=nozzleProfile
  const vertical=new V(),rubPoint=new V(),delta=new V()
  function sweep(from,to,centre,position,rotation,inverse,impact,rub){
    const travel=from.distanceTo(to)
    if(travel<1e-7)return
    const steps=Math.min(32,Math.ceil(travel/.48))
    let clearance=1
    vertical.set(0,1,0).applyQuaternion(inverse)
    const thickness=Math.hypot(vertical.y,2*vertical.x,2*vertical.z)
    for(let i=0;i<=steps;i++){
      sample.lerpVectors(from,to,i/steps)
      for(const [height,radius] of profile){
        local.copy(sample);local.y+=height
        local.sub(position).applyQuaternion(inverse).add(centre)
        const solid=radius+.26,tip=height===profile[0][0],r=tip?1.95:solid
        if(local.x<min.x-r||local.x>max.x+r||local.y<min.y-r||local.y>max.y+r||local.z<min.z-r||local.z>max.z+r)continue
        let best=solid*solid
        for(let x=Math.floor((local.x-r)/cell);x<=Math.floor((local.x+r)/cell);x++)
        for(let y=Math.floor((local.y-r)/cell);y<=Math.floor((local.y+r)/cell);y++)
        for(let z=Math.floor((local.z-r)/cell);z<=Math.floor((local.z+r)/cell);z++){
          const points=grid.get(key(x,y,z))
          if(!points)continue
          for(let j=0;j<points.length;j+=4){
            const d=p.fromArray(points,j).distanceToSquared(local)
            if(d<best){nearest.copy(p);best=d}
            if(tip){
              const drop=delta.subVectors(local,p).dot(vertical)
              const gap=drop-height-points[j+3]*thickness
              if(gap<clearance&&drop>=height-.001&&d-drop*drop<=.75*.75){
                clearance=Math.max(0,gap);rubPoint.copy(p)
              }
            }
          }
        }
        if(best>=solid*solid||best<1e-12)continue
        normal.subVectors(nearest,local).normalize().applyQuaternion(rotation)
        nearest.sub(centre).applyQuaternion(rotation)
        if(impact(nearest,normal,solid-Math.sqrt(best)))return
      }
    }
    if(headVolume){
      const sweep=headVolume.sweep(from,to)
      const top=position.y-centre.dot(vertical)+
        (vertical.x>0?max.x:min.x)*vertical.x+(vertical.y>0?max.y:min.y)*vertical.y+
        (vertical.z>0?max.z:min.z)*vertical.z
      if(top>=sweep.minY)for(const bucket of grid.values()){
        if(position.y+delta.subVectors(bucket.mid,centre).dot(vertical)+cell*.87<sweep.minY)continue
        for(let j=0;j<bucket.length;j+=4){
          nearest.fromArray(bucket,j).sub(centre).applyQuaternion(rotation)
          if(sweep.touches(p.copy(nearest).add(position))&&impact(nearest,sweep.normal,.4))return
        }
      }
    }
    rub(clearance,rubPoint.sub(centre).applyQuaternion(rotation))
  }
  // Cast a falling strand along world Y through the local material samples.
  // Walk top to bottom in short slabs, including neighbouring cells at seams.
  // No convex hull: a ray through a hollow print can still reach the bed.
  const ray=new V(),end=new V()
  // Reject a whole link in part coordinates before doing the more expensive
  // per-sample support casts. This box is only a broad phase, not a floor.
  function nearLink(a,b,ceiling,centre,position,inverse){
    const pad=.22+Math.max(.22,.62/resolution)
    ray.copy(a).sub(position).applyQuaternion(inverse).add(centre)
    end.copy(b).sub(position).applyQuaternion(inverse).add(centre)
    vertical.set(0,1,0).applyQuaternion(inverse)
    for(const k of ['x','y','z']){
      const u=ray[k],v=end[k],s=u+vertical[k]*(ceiling-a.y),t=v+vertical[k]*(ceiling-b.y)
      if(Math.max(u,v,s,t)<min[k]-pad||Math.min(u,v,s,t)>max[k]+pad)return false
    }
    return true
  }
  function support(x,z,low,high,centre,position,inverse){
    if(high<=low)return low
    vertical.set(0,1,0).applyQuaternion(inverse)
    ray.set(x,high,z).sub(position).applyQuaternion(inverse).add(centre)
    const pad=.22+Math.max(.22,.62/resolution),pad2=pad*pad
    const depth=high-low
    let first=0,last=depth,best=depth
    for(const k of ['x','y','z']){
      const d=vertical[k],a=ray[k]-max[k]-pad,b=ray[k]-min[k]+pad
      if(Math.abs(d)<1e-8){if(a>0||b<0)return low;continue}
      first=Math.max(first,(d>0?a:b)/d);last=Math.min(last,(d>0?b:a)/d)
      if(first>last)return low
    }
    const width=Math.hypot(vertical.y,2*vertical.x,2*vertical.z)
    for(let s=first;s<=last&&s<best;s+=cell){
      sample.copy(ray).addScaledVector(vertical,-s)
      end.copy(ray).addScaledVector(vertical,-Math.min(last,s+cell))
      const lx=Math.floor((Math.min(sample.x,end.x)-pad)/cell),hx=Math.floor((Math.max(sample.x,end.x)+pad)/cell)
      const ly=Math.floor((Math.min(sample.y,end.y)-pad)/cell),hy=Math.floor((Math.max(sample.y,end.y)+pad)/cell)
      const lz=Math.floor((Math.min(sample.z,end.z)-pad)/cell),hz=Math.floor((Math.max(sample.z,end.z)+pad)/cell)
      for(let i=lx;i<=hx;i++)for(let j=ly;j<=hy;j++)for(let k=lz;k<=hz;k++){
        const bucket=grid.get(key(i,j,k));if(!bucket)continue
        for(let l=0;l<bucket.length;l+=4){
          const dx=ray.x-bucket[l],dy=ray.y-bucket[l+1],dz=ray.z-bucket[l+2]
          const along=dx*vertical.x+dy*vertical.y+dz*vertical.z
          if(along< -pad||along>best+pad)continue
          const side=dx*dx+dy*dy+dz*dz-along*along
          if(side>pad2)continue
          const thickness=.22+bucket[l+3]*width
          if(along>=-thickness)best=Math.min(best,along-thickness*Math.sqrt(1-Math.max(0,side)/pad2))
        }
      }
    }
    // Preserve the exact input on a miss: a roundoff-sized lift is not a bond.
    return best>=depth?low:high-best
  }
  return {add,strand,sweep,support,nearLink}
}
