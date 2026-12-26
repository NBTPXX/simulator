import {Vector3,Box3} from 'three'

// The unanimated assembly is not centred at the machine origin. All distances
// here are millimetres relative to the actual nozzle, in world-axis order.
export let headVolume=null
export function buildHeadVolume(tool,origin){
  tool.updateWorldMatrix(true,true)
  const bounds=new Box3(),meshes=[]
  tool.traverseVisible(o=>{
    if(!o.isMesh)return
    meshes.push(o)
    const box=new Box3().copy(o.geometry.boundingBox??(o.geometry.computeBoundingBox(),o.geometry.boundingBox))
    bounds.union(box.applyMatrix4(o.matrixWorld))
  })
  const pitch=.75
  const lo=bounds.min.sub(origin).multiplyScalar(1000).floor()
  const hi=bounds.max.sub(origin).multiplyScalar(1000).ceil()
  const nx=Math.ceil((hi.x-lo.x)/pitch),ny=Math.ceil((hi.y-lo.y)/pitch)
  const nz=Math.ceil((hi.z-lo.z)/pitch),plane=nx*nz
  const data=new Uint8Array(plane*ny)
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  let bottom=Infinity
  // Rasterize vertical ray intersections per part. Union the resulting
  // intervals, not their bounding boxes: ducts and mounting gaps stay open.
  for(const mesh of meshes){
    const {index,attributes:{position}}=mesh.geometry
    const columns=new Map()
    const read=(p,i)=>p.fromBufferAttribute(position,index?index.getX(i):i)
      .applyMatrix4(mesh.matrixWorld).sub(origin).multiplyScalar(1000)
    for(let i=0;i<(index||position).count;i+=3){
      read(a,i);read(b,i+1);read(c,i+2)
      const bx=b.x-a.x,bz=b.z-a.z,cx=c.x-a.x,cz=c.z-a.z,det=bx*cz-bz*cx
      if(Math.abs(det)<1e-9)continue
      const x0=Math.ceil((Math.min(a.x,b.x,c.x)-lo.x)/pitch-.5)
      const x1=Math.floor((Math.max(a.x,b.x,c.x)-lo.x)/pitch-.5)
      const z0=Math.ceil((Math.min(a.z,b.z,c.z)-lo.z)/pitch-.5)
      const z1=Math.floor((Math.max(a.z,b.z,c.z)-lo.z)/pitch-.5)
      for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
        const dx=lo.x+(x+.5)*pitch-a.x,dz=lo.z+(z+.5)*pitch-a.z
        const u=(dx*cz-dz*cx)/det,v=(dz*bx-dx*bz)/det
        if(u<0||v<0||u+v>1)continue
        const key=x+nx*z
        if(!columns.has(key))columns.set(key,[])
        columns.get(key).push(a.y+u*(b.y-a.y)+v*(c.y-a.y))
      }
    }
    for(const [key,ys] of columns){
      ys.sort((a,b)=>a-b)
      for(let i=0;i<ys.length;){
        const low=ys[i++],high=ys.length%2===0?ys[i++]:low
        // Keep the existing finely sampled nozzle tip / graze logic.
        const start=mesh.name==='Revo_Heater_and_Nozzle'?Math.max(4.5,low):low
        if(start>high)continue
        const y0=Math.max(0,Math.floor((start-lo.y)/pitch)),y1=Math.min(ny-1,Math.floor((high-lo.y)/pitch))
        bottom=Math.min(bottom,start)
        for(let y=y0;y<=y1;y++)data[key+plane*y]=1
      }
    }
  }
  function inside(x,y,z){
    if(y<bottom||y>hi.y||x<lo.x||x>hi.x||z<lo.z||z>hi.z)return false
    const i=Math.floor((x-lo.x)/pitch),j=Math.floor((y-lo.y)/pitch),k=Math.floor((z-lo.z)/pitch)
    return i<nx&&j<ny&&k<nz&&data[i+nx*k+plane*j]===1
  }
  const dir=new Vector3(),normal=new Vector3()
  function sweep(from,to){
    dir.subVectors(to,from)
    const n=Math.max(1,Math.ceil(dir.length()/(pitch*.65)))
    normal.copy(dir).normalize()
    dir.divideScalar(n)
    const minY=Math.min(from.y,to.y)+bottom
    const minX=Math.min(from.x,to.x)+lo.x,maxX=Math.max(from.x,to.x)+hi.x
    const minZ=Math.min(from.z,to.z)+lo.z,maxZ=Math.max(from.z,to.z)+hi.z
    function touches(p){
      if(p.y<minY||p.x<minX||p.x>maxX||p.z<minZ||p.z>maxZ)return false
      let x=p.x-from.x,y=p.y-from.y,z=p.z-from.z
      for(let i=0;i<=n;i++,x-=dir.x,y-=dir.y,z-=dir.z)if(inside(x,y,z))return true
      return false
    }
    return {minY,normal,touches}
  }
  return headVolume={inside,sweep,bottom}
}
