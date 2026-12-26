import * as T from 'three'

// Only the extrusion endpoints cross the worker boundary. Keep the original
// toolpath and its sampling functions available for playback and seeking.
export function modelInput(job){
  const total=job.prints-job.primePrints
  if(!total)return null
  const xy=new Int32Array(total*4),layers=[]
  let i=-job.primePrints*2,lastZ,planar=true
  job.deposited((x,y,z)=>{
    const j=i++
    if(j<0)return
    const h=Math.round(z*1000)
    if(j%2===0&&h!==lastZ)layers.push({start:j/2,z:Math.max(200,h)})
    if(j%2&&h!==lastZ)planar=false
    lastZ=h;xy[2*j]=Math.round(x*1000);xy[2*j+1]=Math.round(y*1000)
  })
  // Nonplanar/spiral printing has no finished horizontal slice to mask.
  if(!planar||!layers.length)return null
  return {xy,layers,total}
}

export function toPrintModel(data){
  if(!data)return null
  function geometry({position,normal,index}){
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.BufferAttribute(position,3))
    geo.setAttribute('normal',new T.BufferAttribute(normal,3,true))
    geo.setIndex(new T.BufferAttribute(index,1));geo.setDrawRange(0,0)
    return geo
  }
  return {...data,shell:geometry(data.shell),caps:geometry(data.caps)}
}
