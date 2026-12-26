import * as T from 'three'
import C from 'clipper-lib'

// Work in integer micrometres. A layer is the union of swept extrusion paths,
// not the area enclosed by its outermost perimeter (infill and holes matter).
const um=1e-6
const smoothCos=Math.cos(40*Math.PI/180)
// Slicers can change the seam and resample the same arc from layer to layer.
// Match in both directions against the first layer of a run (no drift).
function sameSlice(a,b){
  if(a.length!==b.length)return false
  const tol2=20**2 // 0.02 mm, 5% of the bead width
  const dist=(u,v)=>(u.X-v.X)**2+(u.Y-v.Y)**2
  function follows(p,q,closed){
    let j=0
    if(closed){
      for(let k=1;k<q.length-1;k++)if(dist(p[0],q[k])<dist(p[0],q[j]))j=k
    }
    for(const v of p){
      let found=false
      for(let k=-1;k<=3;k++){
        const i=closed?(j+k+q.length-1)%(q.length-1):j+k
        if(i<0||i+1>=q.length)continue
        const u=q[i],x=q[i+1].X-u.X,y=q[i+1].Y-u.Y,dx=v.X-u.X,dy=v.Y-u.Y
        const f=Math.max(0,Math.min(1,(dx*x+dy*y)/(x*x+y*y||1)))
        if((dx-f*x)**2+(dy-f*y)**2<=tol2){found=true;j=i;break}
      }
      if(!found)return false
    }
    return true
  }
  return a.every((p,i)=>{
    const q=b[i],closed=dist(p[0],p.at(-1))===0
    if(closed!==(dist(q[0],q.at(-1))===0))return false
    if(!closed&&(dist(p[0],q[0])>tol2||dist(p.at(-1),q.at(-1))>tol2))return false
    return follows(p,q,closed)&&follows(q,p,closed)
  })
}
function footprint(paths){
  const offset=new C.ClipperOffset(2,12),tree=new C.PolyTree()
  for(const path of paths){
    const a=path[0],b=path[path.length-1]
    const closed=path.length>3&&a.X===b.X&&a.Y===b.Y
    offset.AddPath(path,C.JoinType.jtRound,closed?C.EndType.etClosedLine:C.EndType.etOpenRound)
  }
  offset.Execute(tree,200)
  return C.JS.PolyTreeToExPolygons(tree)
}
function exposed(a,b){
  if(!b.length)return a
  const op=new C.Clipper(),tree=new C.PolyTree(),fill=C.PolyFillType.pftNonZero
  op.AddPaths(C.JS.ExPolygonsToPaths(a),C.PolyType.ptSubject,true)
  op.AddPaths(C.JS.ExPolygonsToPaths(b),C.PolyType.ptClip,true)
  op.Execute(C.ClipType.ctDifference,tree,fill,fill)
  return C.JS.PolyTreeToExPolygons(tree)
}

// Growing six arrays by doubling counted unused capacity against the limit.
// Append complete XYZ/index triples in small pages; upload only live data.
function triples(Type){
  const size=3*16384,pages=[]
  let page,used=size
  function push(a,b,c){
    if(used===size){page=new Type(size);pages.push(page);used=0}
    page[used++]=a;page[used++]=b;page[used++]=c
  }
  function finish(){
    const data=new Type((pages.length-1)*size+used)
    for(let i=0;i<pages.length;i++){
      data.set(i===pages.length-1?pages[i].subarray(0,used):pages[i],i*size)
      pages[i]=null
    }
    page=null
    return data
  }
  return {push,finish}
}

// Height-ordered exterior, plus one pre-triangulated cut face per layer.
// Disjoint islands share a draw call but never share faces across empty space.
function surface(){
  const xyz=triples(Float32Array),normals=triples(Int8Array),index=triples(Uint32Array)
  let n=0,k=0
  function vertex(p,z,nx,ny,nz){
    xyz.push(-p.Y*um,z*um,-p.X*um)
    normals.push(Math.round(-ny*127),nz*127,Math.round(-nx*127));n+=3
  }
  function tri(a,b,c){
    index.push(a,b,c);k+=3
  }
  function face(polys,z,up){
    for(const {outer,holes} of polys){
      const map=p=>new T.Vector2(p.X,p.Y),start=n/3
      const faces=T.ShapeUtils.triangulateShape(outer.map(map),holes.map(r=>r.map(map)))
      for(const ring of [outer,...holes])for(const p of ring)vertex(p,z,0,0,up)
      for(const [a,b,c] of faces)tri(start+a,start+(up>0?b:c),start+(up>0?c:b))
    }
  }
  function walls(polys,lo,hi){
    function pair(p,x,y){
      const base=n/3
      vertex(p,lo,x,y,0);vertex(p,hi,x,y,0)
      return base
    }
    function connect(j,l){
      tri(j,l,l+1);tri(j,l+1,j+1)
    }
    for(const {outer,holes} of polys)for(const ring of [outer,...holes]){
      let first,previous
      for(let i=0;i<ring.length;i++){
        const a=ring[(i+ring.length-1)%ring.length],b=ring[i],c=ring[(i+1)%ring.length]
        const ax=b.Y-a.Y,ay=a.X-b.X,bx=c.Y-b.Y,by=b.X-c.X
        const s=Math.hypot(ax,ay),t=Math.hypot(bx,by)
        let incoming,outgoing
        // Never blend across a crease. A short cut at a recess can otherwise
        // rotate the normal across an entire flat wall, differently per layer.
        if(ax*bx+ay*by<s*t*smoothCos){
          incoming=pair(b,ax/s,ay/s)
          outgoing=pair(b,bx/t,by/t)
        }else{
          const x=ax+bx,y=ay+by,len=Math.hypot(x,y)||1
          incoming=outgoing=pair(b,x/len,y/len)
        }
        if(i===0)first=incoming
        else connect(previous,incoming)
        previous=outgoing
      }
      connect(previous,first)
    }
  }
  function geometry(){
    return {position:xyz.finish(),normal:normals.finish(),index:index.finish()}
  }
  return {face,walls,geometry,get count(){return k},get floats(){return n},get bytes(){return n*5+k*4}}
}

export async function buildMeshData({xy,layers,total},progress){
  const shell=surface(),caps=surface()
  function pathsAt(l){
    const end=layers[l+1]?.start??total,paths=[]
    let last,path
    for(let j=4*layers[l].start;j<4*end;j+=4){
      const a={X:xy[j],Y:xy[j+1]},b={X:xy[j+2],Y:xy[j+3]}
      if(!last||a.X!==last.X||a.Y!==last.Y){path=[a];paths.push(path)}
      path.push(b);last=b
    }
    return paths
  }
  let previous=[],top=0,maxMoves=0,nextYield=performance.now()+25
  for(let l=0;l<layers.length;){
    const first=l,paths=pathsAt(first),bottom=layers[first].z
    do{
      maxMoves=Math.max(maxMoves,(layers[l+1]?.start??total)-layers[l].start)
      l++
    }while(l<layers.length&&layers[l].z>layers[l-1].z&&layers[l].z-layers[l-1].z<=300&&sameSlice(paths,pathsAt(l)))
    const high=layers[l-1].z,current=footprint(paths)
    if(!current.length)return null
    const connected=first>0&&bottom>top&&bottom-top<=300
    const lo=connected?top:bottom-200
    shell.face(exposed(previous,connected?current:[]),top,1)
    shell.face(exposed(current,connected?previous:[]),lo,-1)
    const wallStart=shell.floats,capStart=caps.count
    shell.walls(current,lo,high)
    caps.face(current,high,1)
    for(let j=first;j<l;j++)Object.assign(layers[j],{wallStart,wallEnd:shell.floats,high,
      shellEnd:shell.count,capStart,capEnd:caps.count})
    previous=current;top=high
    if(shell.bytes+caps.bytes>96*1024*1024)return null
    if(performance.now()>nextYield){
      progress?.(Math.round(100*l/layers.length),'构建打印模型')
      await new Promise(resolve=>setTimeout(resolve,0));nextYield=performance.now()+25
    }
  }
  return {layers,maxMoves,shell:shell.geometry(),caps:caps.geometry()}
}
