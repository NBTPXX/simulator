const TAU=Math.PI*2
const word=/([a-z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/iy
function arc(x,y,u,v,w,unit,cw,abs,ox,oy){
  const dx=u-x,dy=v-y,d=Math.hypot(dx,dy)
  let cx,cy
  if(w.R!=null){
    const r=w.R*unit
    if(!d||Math.abs(r)<d/2-1e-6)return
    const h=Math.sqrt(Math.max(0,r*r-d*d/4))*(cw?-1:1)*Math.sign(r)/d
    cx=(x+u)/2-dy*h;cy=(y+v)/2+dx*h
  }else{
    if(w.I==null&&w.J==null)return
    cx=abs&&w.I!=null?ox+w.I*unit:x+(w.I||0)*unit
    cy=abs&&w.J!=null?oy+w.J*unit:y+(w.J||0)*unit
  }
  const r=Math.hypot(x-cx,y-cy)
  if(!r||Math.abs(Math.hypot(u-cx,v-cy)-r)>Math.max(.05,r*.001))return
  const start=Math.atan2(y-cy,x-cx)
  let angle=Math.atan2(v-cy,u-cx)-start
  if(cw&&angle>=0)angle-=TAU
  if(!cw&&angle<=0)angle+=TAU
  if(!d)angle=cw?-TAU:TAU
  return {cx,cy,r,start,angle}
}

// Time, X, Y, line number, Z, newly deposited filament (mm) on the incoming segment.
export const Z_LIMIT=200
export async function parseGCode(text,origin='auto',progress=()=>{},home={}){
  const homeSpeed=home.speed??50,backoff=home.backoff??0
  if(!(homeSpeed>0&&homeSpeed<=1000&&backoff>=0&&backoff<=110))throw Error('归零速度需大于 0 且不超过 1000，回退距离为 0 到 110 mm')
  const middle=origin==='center'?0:110
  const dirX=home.maxX?1:-1,dirY=home.maxY?1:-1
  let homes=0,z=0,oz=0,e=0,relativeE=null,minZ=0,maxZ=0,prints=0
  let retracted=0,primePrints=null
  const diameter=Number(text.match(/^;\s*(?:filament_diameter|material_diameter|filament diameter)\s*[:=]\s*([\d.]+)/im)?.[1])
  const filamentDiameter=diameter>0&&diameter<10?diameter:1.75
  const filamentArea=Math.PI*(filamentDiameter/2)**2
  let x=0,y=0,ox=0,oy=0,unit=1,relative=false,absCenter=false,plane=17
  let mode=null,feed=3000,time=0,skipped=0,moves=0,line=0,n=1
  let minX=0,maxX=0,minY=0,maxY=0,points=new Float64Array(4096*6)
  function add(u,v,seconds,h=z,printing=false){
    if(n>=2000000)throw Error('路径超过 200 万段，请分段导入')
    if(n*6===points.length){
      const next=new Float64Array(points.length*2)
      next.set(points);points=next
    }
    time+=seconds
    points[6*n]=time;points[6*n+1]=x=u;points[6*n+2]=y=v;points[6*n+3]=line
    points[6*n+4]=z=h;points[6*n+5]=+printing
    if(printing)prints++
    minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z)
    n++
    minX=Math.min(minX,x);maxX=Math.max(maxX,x)
    minY=Math.min(minY,y);maxY=Math.max(maxY,y)
  }
  // G92 only renumbers E. Positive feed first refills the retraction, including
  // when a single travel or arc segment straddles the return to positive flow.
  function feedSegment(u,v,seconds,h,delta){
    const refill=Math.min(retracted,Math.max(0,delta))
    retracted+=Math.max(0,-delta)-refill
    const net=delta-refill
    if(net<=1e-10)return add(u,v,seconds,h)
    if(refill>0){
      const f=refill/delta
      add(x+(u-x)*f,y+(v-y)*f,seconds*f,z+(h-z)*f)
      seconds*=1-f
    }
    add(u,v,seconds,h,net)
  }
  function homeAxes(w){
    const both=w.X==null&&w.Y==null&&w.Z==null
    const hx=both||w.X!=null,hy=both||w.Y!=null
    const hz=both||w.Z!=null
    // At program start the homing axes can approach their stops from mid-travel.
    if(!moves&&!homes){
      if(hx)x=middle
      if(hy)y=middle
      if(hz)z=maxZ=10
      for(let j=0;j<n;j++){points[6*j+1]=x;points[6*j+2]=y;points[6*j+4]=z}
      minX=maxX=x;minY=maxY=y
    }
    if(hx)ox=0
    if(hy)oy=0
    if(hz)oz=0
    const u=hx?middle+110*dirX:x,v=hy?middle+110*dirY:y
    function travel(a,b,speed){
      const d=Math.hypot(a-x,b-y)
      if(d>0)add(a,b,d/speed)
    }
    travel(u,v,homeSpeed)
    if(backoff){
      travel(u-(hx?dirX*backoff:0),v-(hy?dirY*backoff:0),homeSpeed)
      travel(u,v,homeSpeed/2)
    }
    homes++;moves++
    if(hz){
      if(z)add(x,y,Math.abs(z)/homeSpeed,0)
      if(backoff){add(x,y,backoff/homeSpeed,backoff);add(x,y,2*backoff/homeSpeed,0)}
    }
  }
  function process(raw){
    // Cura startup purge moves belong to the bed, not the printed object.
    if(primePrints===null&&/^\s*;LAYER:-?\d+\s*$/i.test(raw))primePrints=prints
    const code=raw.split(';',1)[0].replace(/\([^)]*\)/g,' ').replace(/\*\d+\s*$/,'').trim()
    if(!code||code==='%')return
    let op=null,i=0
    const w={}
    while(i<code.length){
      if(/\s/.test(code[i])){i++;continue}
      word.lastIndex=i
      const match=word.exec(code)
      if(!match){
        if(op===28&&/[XYZ]/i.test(code[i])){w[code[i++].toUpperCase()]=0;continue}
        skipped++;return
      }
      const key=match[1].toUpperCase(),value=Number(match[2])
      if(!Number.isFinite(value)||Math.abs(value)>1e9){skipped++;return}
      if(key==='G'&&op===null)op=value
      else if(key==='M'&&op===null&&(value===82||value===83))op='M'+value
      else if(!i&&key==='N'){} // optional line number
      else if('XYZEFIJRSP'.includes(key))w[key]=value
      else {skipped++;return} // discard unknown commands together with their parameters
      i=word.lastIndex
    }
    switch(op){
      case 28:homeAxes(w);return
      case 'M82':case 'M83':relativeE=op==='M83';return
      case 90:case 91:relative=op===91;return
      case 90.1:case 91.1:absCenter=op===90.1;return
      case 20:case 21:unit=op===20?25.4:1;return
      case 17:case 18:case 19:plane=op;return
      case 92:
        if(w.X!=null)ox=x-w.X*unit
        if(w.Y!=null)oy=y-w.Y*unit
        if(w.Z!=null)oz=z-w.Z*unit
        if(w.E!=null)e=w.E*unit
        return
      case 4:{
        const wait=w.S??((w.P||0)/1000)
        if(wait>0)add(x,y,wait)
        return
      }
      case 0:case 1:case 2:case 3:mode=op;break
      case null:if(mode!=null)break
      default:skipped++;return
    }
    if(w.F!=null&&w.F>0)feed=w.F*unit
    const nextE=w.E==null?e:((relativeE??relative)?e:0)+w.E*unit
    const delta=nextE-e
    if(w.X==null&&w.Y==null&&w.Z==null&&!(mode>=2&&(w.I!=null||w.J!=null))){
      // Stationary positive extrusion can still feed a jam or buckle into loose coils.
      if(delta){feedSegment(x,y,Math.abs(delta)*60/feed,z,delta);moves++}
      e=nextE;return
    }
    const h=w.Z==null?z:(relative?z:oz)+w.Z*unit
    const u=w.X==null?x:(relative?x:ox)+w.X*unit
    const v=w.Y==null?y:(relative?y:oy)+w.Y*unit
    if(mode<2){
      const length=Math.hypot(u-x,v-y,h-z)
      if(!length&&!delta){e=nextE;return}
      feedSegment(u,v,(length||Math.abs(delta))*60/feed,h,delta)
    }else{
      const a=plane===17&&arc(x,y,u,v,w,unit,mode===2,absCenter,ox,oy)
      if(!a){skipped++;return}
      const {cx,cy,r,start,angle}=a
      const count=Math.min(8192,Math.max(2,Math.ceil(Math.abs(angle)/Math.min(Math.PI/36,Math.sqrt(.16/r)))))
      const z0=z,seconds=Math.hypot(r*angle,h-z0)*60/feed/count
      for(let j=1;j<count;j++){
        const rad=start+angle*j/count
        feedSegment(cx+r*Math.cos(rad),cy+r*Math.sin(rad),seconds,z0+(h-z0)*j/count,delta/count)
      }
      feedSegment(u,v,seconds,h,delta/count)
    }
    e=nextE;moves++
  }
  let nextYield=performance.now()+20
  for(const match of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)){
    line++
    process(match[0])
    if(line%512===0&&performance.now()>nextYield){
      progress(Math.floor(match.index/text.length*100))
      await new Promise(resolve=>setTimeout(resolve,0))
      nextYield=performance.now()+20
    }
  }
  if(!moves||!Number.isFinite(time)||time<=0)throw Error('没有可播放的 XYZ 移动，请检查 G-code')
  const corner=minX>=-1e-7&&minY>=-1e-7&&maxX<=220.0000001&&maxY<=220.0000001
  const center=Math.max(-minX,-minY,maxX,maxY)<=110.0000001
  if(origin==='auto'&&homes&&!corner&&center)return parseGCode(text,'center',progress,home)
  if(origin==='auto')origin=corner?'corner':center?'center':'fit'
  if(origin==='corner'&&!corner||origin==='center'&&!center)throw Error('路径超出当前原点的行程，请选择自动适配')
  const scale=Math.min(origin==='fit'?Math.min(1,220/(maxX-minX),220/(maxY-minY)):1,Z_LIMIT/(maxZ-minZ))
  const tx=origin==='fit'?-(minX+maxX)*scale/2:origin==='corner'?-110:0
  const ty=origin==='fit'?-(minY+maxY)*scale/2:origin==='corner'?-110:0
  const tz=-minZ*scale
  const segments=new Uint32Array(prints),advance=new Float64Array(prints+1)
  for(let i=1,j=0;i<n;i++)if(points[6*i+5]){
    advance[j+1]=advance[j]+points[6*i+5];segments[j++]=i
  }
  if(!primePrints||primePrints>=prints)primePrints=0
  const prime=advance[primePrints]
  // Invert cumulative net E without walking the entire toolpath on seek.
  function atFilament(mm,out){
    if(!prints)return 0
    let a=0,b=prints-1
    while(a<b){const mid=(a+b)>>>1;if(advance[mid+1]<mm)a=mid+1;else b=mid}
    const k=segments[a]*6,f=Math.max(0,Math.min(1,(mm-advance[a])/points[k+5]))
    const at=j=>points[k+j-6]+f*(points[k+j]-points[k+j-6])
    if(out)out.set(-at(2)*scale-ty,at(4)*scale+tz,-at(1)*scale-tx)
    return at(0)
  }
  function vertex(i,emit){
    emit(points[6*i+1]*scale+tx,points[6*i+2]*scale+ty,points[6*i+4]*scale+tz)
  }
  function deposited(emit,from=0,to=prints){
    for(let j=from;j<to;j++){const i=segments[j];vertex(i-1,emit);vertex(i,emit)}
  }
  // Geometry present at the instant of detachment, including a half-printed line.
  // Reuse the two endpoints; callers retaining coordinates must copy them.
  function printedAt(cut,emit){
    const a={},b={}
    function point(p,x,y,z){p.x=-y;p.y=Math.max(.1,z-.1);p.z=-x}
    const from=(x,y,z)=>point(a,x,y,z),to=(x,y,z)=>point(b,x,y,z)
    for(let j=primePrints;j<cut.complete;j++){
      const i=segments[j]
      vertex(i-1,from);vertex(i,to)
      emit(a,b,points[6*i+5])
    }
    if(cut.partial&&cut.complete>=primePrints){
      point(a,cut.startX,cut.startY,cut.startZ);point(b,cut.x,cut.y,cut.z)
      emit(a,b,cut.filament-advance[cut.complete])
    }
  }
  function sample(t){
    let lo=1,hi=n-1
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if(points[mid*6]<t)lo=mid+1
      else hi=mid
    }
    const k=lo*6,dt=points[k]-points[k-6]
    const f=dt?Math.max(0,Math.min(1,(t-points[k-6])/dt)):1
    const at=j=>points[k+j-6]+f*(points[k+j]-points[k+j-6])
    const px=at(1),py=at(2),pz=at(4)
    let a=0,b=prints
    while(a<b){const mid=(a+b)>>>1;if(segments[mid]<lo)a=mid+1;else b=mid}
    return {x:px*scale+tx,y:py*scale+ty,z:pz*scale+tz,px,py,pz,line:points[k+3],index:lo,segmentEnd:points[k],
      flow:dt>0&&t<time?points[k+5]*filamentArea/dt:0,
      startX:points[k-5]*scale+tx,startY:points[k-4]*scale+ty,startZ:points[k-2]*scale+tz,
      filament:advance[a]+f*points[k+5],complete:a+(f===1&&points[k+5]?1:0),partial:f>0&&f<1&&!!points[k+5]}
  }
  // Include the exact two cuts through long segments as well as every turn in between.
  function trail(t,emit){
    if(t<=0)return
    const first=sample(Math.max(0,t-5)),last=sample(t)
    for(let i=first.index;i<=last.index;i++){
      if(points[6*i+5])continue
      if(i===first.index)emit(first.x,first.y,first.z)
      else vertex(i-1,emit)
      if(i===last.index)emit(last.x,last.y,last.z)
      else vertex(i,emit)
    }
  }
  const job={sample,trail,deposited,printedAt,atFilament,filament:advance[prints],prime,primePrints,filamentDiameter,filamentArea,prints,duration:time,skipped,moves,homes,origin,scale}
  return job
}
