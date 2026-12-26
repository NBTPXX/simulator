import {parseGCode as parseToolpath} from './toolpath.mjs'
import {modelInput,toPrintModel} from './model-data.mjs'
import {buildMeshData} from './print-model.mjs'
export {Z_LIMIT} from './toolpath.mjs'

// Offline callers can still request the complete job in a single await.
export async function parseGCode(text,origin,progress,home){
  const job=await parseToolpath(text,origin,progress,home)
  const input=modelInput(job)
  job.model=input?toPrintModel(await buildMeshData(input,progress)):null
  return job
}
