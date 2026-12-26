import * as T from 'three'
import {createFailure} from './failure.mjs'

// Use the centre of the actual nozzle outlet before applying the animation.
export function nozzleOrigin(tool){
  const nozzle=tool.getObjectByName('Revo_Heater_and_Nozzle')
  if(!nozzle)throw Error('找不到喷嘴')
  nozzle.updateWorldMatrix(true,false)
  const bottom=new T.Box3().setFromObject(nozzle,true).min.y
  const base=new T.Box3(),v=new T.Vector3()
  const p=nozzle.geometry.attributes.position
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i).applyMatrix4(nozzle.matrixWorld)
    if(v.y<=bottom+.000001)base.expandByPoint(v)
  }
  const anchor=base.getCenter(new T.Vector3())
  anchor.y=bottom
  return anchor
}
export function traceAnchor(tool){
  const anchor=nozzleOrigin(tool)
  // Machine offsets at the centre of the 220 mm work area.
  anchor.x+=.016096;anchor.z-=.014894
  return anchor
}

export function createTrail(anchor){
  const line=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x158ade}))
  line.position.copy(anchor)
  line.position.y+=.00012
  line.frustumCulled=false
  line.visible=false
  let count=0,position
  function allocate(size){
    const next=new T.BufferAttribute(new Float32Array(size*3),3).setUsage(T.DynamicDrawUsage)
    if(position){
      next.array.set(position.array)
      line.geometry.dispose()
      line.geometry=new T.BufferGeometry()
    }
    position=next
    line.geometry.setAttribute('position',position)
  }
  allocate(1024)
  function emit(x,y,z=0){
    if(count===position.count)allocate(count*2)
    position.setXYZ(count++,-y*.001,z*.001,-x*.001)
  }
  function flush(){
    line.geometry.setDrawRange(0,count)
    line.visible=count>=2
    if(line.visible){
      position.clearUpdateRanges()
      position.addUpdateRange(0,count*3)
      position.needsUpdate=true
    }
    count=0
  }
  function orbit(t,z=0){
    const start=Math.max(0,t-5),steps=Math.ceil((t-start)*60)
    for(let j=0;j<=steps&&steps>0;j++){
      const theta=(start+(t-start)*j/steps)*Math.PI/4
      emit(80*Math.sin(theta),-80*Math.cos(theta),z)
      if(j>0&&j<steps)emit(80*Math.sin(theta),-80*Math.cos(theta),z)
    }
  }
  // Shared strand geometry: only the partially printed move changes per frame.
  const halfWidth=.0002,halfHeight=.0001,up=new T.Vector3(0,1,0)
  const shape=new T.CylinderGeometry(1,1,1,12)
  const mat=new T.MeshStandardMaterial({color:0xff621f,roughness:.52})
  const solid=new T.Group(),tip=new T.Mesh(shape,mat)
  const piece=new T.Group(),failure=createFailure(anchor,piece)
  piece.add(solid,tip)
  tip.matrixAutoUpdate=false;tip.castShadow=tip.receiveShadow=true
  for(const obj of [solid,tip]){
    obj.visible=false;obj.position.copy(anchor)
  }
  const start=new T.Vector3(),end=new T.Vector3(),direction=new T.Vector3()
  const across=new T.Vector3(),normal=new T.Vector3(),size=new T.Vector3(),mid=new T.Vector3(),matrix=new T.Matrix4()
  // Z specifies the nozzle height (top of the bead). Keep Z0 previews on the bed.
  function point(out,x,y,z){return out.set(-y*.001,Math.max(halfHeight,z*.001-halfHeight),-x*.001)}
  const purge=new T.Group()
  purge.position.copy(anchor)
  let strands,purgeLines,preview,primePrints=0
  const previewMat=new T.LineBasicMaterial({color:mat.color})
  let model,shell,cap,source,activeLayer=-1
  // A straight wall can span many layers. Move only its top ring to the
  // cut height, then restore that ring when the mask leaves the run.
  function cutWall(layer,z){
    if(!layer||layer.z===layer.high)return
    const p=shell.geometry.attributes.position
    for(let i=layer.wallStart+4;i<layer.wallEnd;i+=6)p.array[i]=z*1e-6
    p.addUpdateRange(layer.wallStart,layer.wallEnd-layer.wallStart);p.needsUpdate=true
  }
  function strand(a,b){
    direction.subVectors(b,a)
    const len=direction.length()
    if(!len)return matrix.makeScale(0,0,0).setPosition(mid.copy(a))
    direction.normalize()
    // Orient local X across travel, local Y along it, and local Z toward bed normal.
    across.crossVectors(direction,up)
    if(across.lengthSq()<1e-16)across.set(1,0,0)
    else across.normalize()
    normal.crossVectors(across,direction)
    mid.lerpVectors(a,b,.5)
    return matrix.makeBasis(across,direction,normal).scale(size.set(halfWidth,len+Math.min(halfWidth,len*.15),halfHeight)).setPosition(mid)
  }
  function lines(parent,count){
    const mesh=new T.InstancedMesh(shape,mat,count)
    mesh.frustumCulled=false;mesh.castShadow=mesh.receiveShadow=true
    mesh.count=0;parent.add(mesh);return mesh
  }
  function load(program,building=false){
    failure.reset()
    if(purgeLines){purge.remove(purgeLines);purgeLines.dispose();purgeLines=null}
    primePrints=program?.primePrints??0
    solid.visible=tip.visible=false
    source=program
    if(primePrints){
      purgeLines=lines(purge,primePrints)
      fillLines(purgeLines,0,primePrints)
    }
    replaceModel(program?.model,building)
  }
  // Only swap the deposited geometry. The moving piece, purge and failure
  // simulation must survive a background build, including a paused seek.
  function replaceModel(next,building=false){
    if(preview){solid.remove(preview);preview.geometry.dispose();preview=null}
    if(shell){
      const old=model.layers[activeLayer-1]
      if(old)cutWall(old,old.high)
      solid.remove(shell,cap);shell.geometry.dispose();cap.geometry.dispose()
      shell=cap=null
    }
    model=next;activeLayer=-1
    solid.userData.completedMoves=0
    solid.userData.completedLayers=0
    if(strands){solid.remove(strands);strands.dispose();strands=null}
    if(!source?.prints)return
    const total=source.prints-primePrints
    if(building){
      const positions=new T.BufferAttribute(new Float32Array(total*6),3)
      let i=0
      source.deposited((x,y,z)=>{
        point(start,x,y,z);positions.setXYZ(i++,start.x,start.y,start.z)
      },primePrints)
      const geo=new T.BufferGeometry().setAttribute('position',positions)
      geo.setDrawRange(0,0)
      preview=new T.LineSegments(geo,previewMat);preview.frustumCulled=false
      solid.add(preview);return
    }
    strands=lines(solid,model?.maxMoves??total)
    if(model){
      strands.instanceMatrix.setUsage(T.DynamicDrawUsage)
      shell=new T.Mesh(model.shell,mat);cap=new T.Mesh(model.caps,mat)
      model.shell.computeBoundingSphere()
      for(const mesh of [shell,cap]){
        mesh.castShadow=mesh.receiveShadow=true;mesh.visible=false;solid.add(mesh)
      }
    }
    if(!model)fillLines(strands,primePrints,source.prints)
  }
  // Keep matrices only for the current layer. Seeking uses the segment index
  // directly, without replaying the earlier extrusion or caching all matrices.
  function fillLines(mesh,from,to){
    let i=0
    source.deposited((x,y,z)=>{
      if(i%2===0)point(start,x,y,z)
      else mesh.setMatrixAt(i>>1,strand(start,point(end,x,y,z)))
      i++
    },from,to)
    mesh.instanceMatrix.needsUpdate=true
  }
  // Mask future surfaces by index range, including the shadow pass. The cut
  // face closes the solid at the last finished layer, even on backward seeks.
  function showModel(done){
    const {layers}=model,total=source.prints-primePrints
    let lo=0,hi=layers.length
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if((layers[mid+1]?.start??total)<=done)lo=mid+1
      else hi=mid
    }
    const start=layers[lo]?.start??total
    if(lo!==activeLayer){
      const old=layers[activeLayer-1]
      if(old)cutWall(old,old.high)
      activeLayer=lo
      shell.visible=cap.visible=lo>0
      const last=layers[lo-1]
      if(last){cutWall(last,last.z);cap.position.y=(last.z-last.high)*1e-6}
      shell.geometry.setDrawRange(0,last?.shellEnd??0)
      cap.geometry.setDrawRange(last?.capStart??0,last?last.capEnd-last.capStart:0)
      if(start<total){
        const end=layers[lo+1]?.start??total
        fillLines(strands,start+primePrints,end+primePrints)
      }
      solid.userData.completedMoves=start
      solid.userData.completedLayers=lo
    }
    strands.count=done-start
  }
  function show(current,time=0,manualHead=null,budget=Infinity){
    current=failure.frame(current,time,manualHead,budget)
    const complete=current?.complete??0
    solid.visible=complete>primePrints;tip.visible=!!current?.partial
    if(purgeLines)purgeLines.count=Math.min(primePrints,complete)
    const done=Math.max(0,complete-primePrints)
    if(model)showModel(done)
    else if(preview)preview.geometry.setDrawRange(0,2*done)
    else if(strands)strands.count=done
    if(tip.visible){
      point(start,current.startX,current.startY,current.startZ)
      point(end,current.x,current.y,current.z)
      tip.matrix.copy(strand(start,end)).setPosition(mid.add(solid.position))
      tip.matrixWorldNeedsUpdate=true
    }
  }
  function setColor(color){
    mat.color.set(color)
    previewMat.color.copy(mat.color)
    failure.setColor(mat.color)
  }
  return {line,emit,flush,orbit,solid,tip,piece,purge,failure,load,replaceModel,show,setColor}
}
