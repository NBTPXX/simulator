// Offline only: keep the original STEP/STL exports and the browser loader unchanged.
const {MeshoptEncoder,MeshoptSimplifier}=require('meshoptimizer')
const {Vector3,Triangle}=require('three')
const assert=require('node:assert/strict')

function protectRims(pos,idx){
  const locked=new Uint8Array(pos.length/3),first=new Float32Array(pos.length)
  const tri=new Triangle(),normal=new Vector3(),prior=new Vector3()
  const limit=Math.cos(25*Math.PI/180)
  // Pin creases (including mounting holes) and the six extremal coordinates.
  const lo=[0,1,2],hi=[0,1,2]
  for(let i=0;i<pos.length;i++){
    const axis=i%3
    if(pos[i]<pos[lo[axis]])lo[axis]=i
    if(pos[i]>pos[hi[axis]])hi[axis]=i
  }
  for(const i of [...lo,...hi])locked[Math.floor(i/3)]=1
  for(let i=0;i<idx.length;i+=3){
    tri.a.fromArray(pos,idx[i]*3);tri.b.fromArray(pos,idx[i+1]*3);tri.c.fromArray(pos,idx[i+2]*3)
    tri.getNormal(normal)
    for(let j=i;j<i+3;j++){
      const v=idx[j]
      if(locked[v])continue
      prior.fromArray(first,3*v)
      if(prior.lengthSq()===0)normal.toArray(first,3*v)
      else if(prior.dot(normal)<limit)locked[v]=1
    }
  }
  return locked
}

// Edge collapses can pinch thin details together. Keep the affected patches
// at source resolution and retry from the original mesh, never from a prior LOD.
function simplify(idx,pos,lock,toleranceMM){
  const src=new Uint32Array(idx),n=pos.length/3
  for(let pass=0;pass<5;pass++){
    const [faces]=MeshoptSimplifier.simplifyWithAttributes(src,pos,3,
      pos,3,[],lock,0,toleranceMM/1000,['ErrorAbsolute','LockBorder'])
    const edges=new Map()
    for(let i=0;i<faces.length;i+=3){
      for(let j=0;j<3;j++){
        const a=faces[i+j],b=faces[i+(j+1)%3],key=Math.min(a,b)*n+Math.max(a,b)
        edges.set(key,(edges.get(key)||0)+1)
      }
    }
    const protect=new Set()
    for(const [edge,count] of edges)if(count!==2){
      protect.add(Math.floor(edge/n));protect.add(edge%n)
    }
    if(!protect.size)return faces
    for(let i=0;i<src.length;i+=3){
      if(protect.has(src[i])||protect.has(src[i+1])||protect.has(src[i+2]))
        lock[src[i]]=lock[src[i+1]]=lock[src[i+2]]=1
    }
  }
  throw Error('Wind duct simplification produced non-manifold edges')
}

module.exports=async function optimizeDucts({g,bin},toleranceMM=.015){
  await Promise.all([MeshoptEncoder.ready,MeshoptSimplifier.ready])
  const data=new Map()
  function view(a,Type){
    const v=g.bufferViews[a.bufferView]
    assert(!v.byteStride&&!a.byteOffset)
    return new Type(bin.buffer,bin.byteOffset+(v.byteOffset||0),v.byteLength/Type.BYTES_PER_ELEMENT)
  }
  for(const mesh of g.meshes){
    if(!/^蚊子风道[前后]半$/.test(mesh.name))continue
    for(const p of mesh.primitives){
      const a=g.accessors[p.attributes.POSITION],b=g.accessors[p.indices]
      assert(a.componentType===5126&&[5123,5125].includes(b.componentType))
      const pos=view(a,Float32Array),idx=view(b,b.componentType===5123?Uint16Array:Uint32Array)
      const lock=protectRims(pos,idx)
      const faces=simplify(idx,pos,lock,toleranceMM)
      const [remap,count]=MeshoptEncoder.reorderMesh(faces,true,true)
      assert(count>0&&count<=a.count)
      const points=new Float32Array(count*3)
      for(let i=0;i<remap.length;i++){
        if(remap[i]>=count){assert(!lock[i]);continue}
        points.set(pos.subarray(i*3,i*3+3),remap[i]*3)
      }
      const compact=count<65536?new Uint16Array(faces):faces
      a.count=count
      Object.assign(b,{count:faces.length,componentType:count<65536?5123:5125,min:[0],max:[count-1]})
      data.set(p.attributes.POSITION,Buffer.from(points.buffer))
      data.set(p.indices,Buffer.from(compact.buffer))
    }
  }
  assert.equal(data.size,4)
  return data
}
