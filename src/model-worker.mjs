import {buildMeshData} from './print-model.mjs'

self.onmessage=async({data})=>{
  try{
    const model=await buildMeshData(data,percent=>self.postMessage({percent}))
    const buffers=[]
    if(model)for(const {position,normal,index} of [model.shell,model.caps]){
      buffers.push(position.buffer,normal.buffer,index.buffer)
    }
    self.postMessage({model},buffers)
  }catch(error){self.postMessage({error:String(error)})}
}
