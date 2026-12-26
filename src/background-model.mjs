import {toPrintModel} from './model-data.mjs'

// Embedded source also works offline from file://. Termination cancels even a
// long-running polygon union; no old job can publish after a new import.
export function buildInBackground(input,progress,complete){
  let worker,url,closed=false
  function cancel(){
    if(closed)return
    closed=true
    worker?.terminate()
    if(url)URL.revokeObjectURL(url)
  }
  function finish(data,error){
    if(closed)return
    cancel()
    if(error)console.warn('模型构建失败，保留挤出轨迹',error)
    complete(toPrintModel(data))
  }
  try{
    const code=atob(document.getElementById('modelWorker').textContent)
    url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}))
    worker=new Worker(url)
    worker.onmessage=({data})=>{
      if(closed)return
      if(data.percent!=null)progress(Math.min(99,data.percent))
      else finish(data.model,data.error)
    }
    worker.onerror=worker.onmessageerror=e=>finish(null,e.message||e.type)
    worker.postMessage(input,[input.xy.buffer])
  }catch(error){finish(null,error)}
  return cancel
}
