import {BufferAttribute,Vector3} from 'three'

// Join triangle corners across shallow edges only, keeping separate normals
// at drilled rims, shoulders and other mechanical creases.
const next=i=>i%3===2?i-2:i+1
function smooth(geo,limit){
  const pos=geo.attributes.position,idx=geo.index.array,n=idx.length
  const first=new Int32Array(pos.count).fill(-1),link=new Int32Array(n)
  const parent=new Uint32Array(n),faces=new Float32Array(n),angles=new Float32Array(n)
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),u=new Vector3(),v=new Vector3(),normal=new Vector3()
  function root(i){
    while(i!==parent[i]){parent[i]=parent[parent[i]];i=parent[i]}
    return i
  }
  for(let i=0;i<n;i+=3){
    a.fromBufferAttribute(pos,idx[i]);b.fromBufferAttribute(pos,idx[i+1]);c.fromBufferAttribute(pos,idx[i+2])
    u.subVectors(b,a);v.subVectors(c,a);normal.crossVectors(u,v)
    const area=normal.length(),ab=u.dot(v)
    normal.normalize().toArray(faces,i)
    // Weight by corner angle so skinny triangles on a fillet aren't drowned
    // out by larger adjoining faces.
    if(area>0){
      angles[i]=Math.atan2(area,ab)
      angles[i+1]=Math.atan2(area,u.lengthSq()-ab)
      angles[i+2]=Math.atan2(area,v.lengthSq()-ab)
    }
    for(let j=i;j<i+3;j++)parent[j]=j
    for(let j=i;j<i+3;j++){
      const x=idx[j],y=idx[next(j)]
      for(let k=first[y];k!==-1;k=link[k]){
        if(idx[next(k)]!==x)continue
        const f=k-k%3
        if(normal.x*faces[f]+normal.y*faces[f+1]+normal.z*faces[f+2]>=limit){
          parent[root(j)]=root(next(k));parent[root(next(j))]=root(k)
        }
        break
      }
      link[j]=first[x];first[x]=j
    }
  }
  const slot=new Int32Array(n).fill(-1)
  let count=0
  for(let i=0;i<n;i++)if(root(i)===i)slot[i]=count++
  const out=count<65536?new Uint16Array(n):new Uint32Array(n)
  const xyz=new Float32Array(count*3),norm=new Float32Array(count*3)
  for(let i=0;i<n;i++){
    const id=slot[root(i)],p=id*3,f=i-i%3
    out[i]=id
    if(parent[i]===i)a.fromBufferAttribute(pos,idx[i]).toArray(xyz,p)
    for(let k=0;k<3;k++)norm[p+k]+=faces[f+k]*angles[i]
  }
  geo.setIndex(new BufferAttribute(out,1))
  geo.setAttribute('position',new BufferAttribute(xyz,3))
  geo.setAttribute('normal',new BufferAttribute(norm,3))
  geo.normalizeNormals()
}

export function shadeAssembly(scene){
  const limit=Math.cos(24*Math.PI/180)
  scene.traverse(m=>{
    if(!m.isMesh)return
    // Imported covers, ducts and fans retain their original facets. Some
    // bearings and magnets share the hotend's material in the source GLB.
    if(m.parent?.name==='Stealthburner'){
      if(!m.name.startsWith('Revo_'))return
      if(m.material.flatShading)m.material=m.material.clone()
    }
    const geo=m.geometry
    if(!geo.attributes.normal&&geo.index&&Object.keys(geo.attributes).length===1)smooth(geo,limit)
    if(geo.attributes.normal)m.material.flatShading=false
  })
}
