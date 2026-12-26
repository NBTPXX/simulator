import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import {nozzleOrigin} from './trail.mjs'
import {nozzleContacts} from './nozzle.mjs'
import {softStrand} from './soft-strand.mjs'
import {buildHeadVolume} from './head-volume.mjs'

const html=readFileSync(new URL('../GantryMotion/Gantry.html',import.meta.url),'utf8')
const data=gunzipSync(Buffer.from(html.split('<script id="model" type="application/octet-stream">')[1].split('</script>')[0],'base64'))
const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'')
const tool=scene.getObjectByName('printhead-1')
const volume=buildHeadVolume(tool,nozzleOrigin(tool))
assert(volume.bottom>2.4&&volume.bottom<2.6)
const v=(...a)=>new T.Vector3(...a),q=new T.Quaternion()
for(const [name,x,y,z,expected] of [
  ['duct',10,3,16,true],['under duct',10,1,16,false],
  ['housing',38,80,16,true],['carriage',-66,20,0,true],
  ['clearance',10,3,6,false],['nozzle',0,.5,0,true]
]){
  const p=v(x,y,z),from=v(-2,0,0),to=v(0,0,0)
  const part=nozzleContacts()
  part.add(p)
  let hit=false
  part.sweep(from,to,v(),v(),q,q,()=>hit=true,()=>{})
  assert.equal(hit,expected,name+' part')
  const strand=softStrand(2,11)
  strand.reset(p.clone().add(v(0,12.2625,0)));strand.append(p.clone().add(v(0,12.2625,.1)))
  for(let i=0;i<12;i++)strand.settle(1/240,false)
  strand.sweep(from,to)
  assert.equal(strand.hits>0,expected,name+' strand')
  console.log(name,hit)
}
