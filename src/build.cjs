const fs=require('node:fs')
const {buildSync}=require('esbuild')
const bundle=entry=>buildSync({entryPoints:['src/'+entry],bundle:true,write:false,minify:true,
  format:'iife',define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].contents
async function build(){
  const assembly=await require('./mount-head.cjs')(fs.readFileSync('GantryMotion/Gantry.glb'))
  const model=require('node:zlib').gzipSync(assembly,{level:9})
  const html=fs.readFileSync('src/template.html','utf8')
    .replace('@@CSS@@',()=>fs.readFileSync('src/simulator.css','utf8'))
    .replace('@@WORKER@@',()=>Buffer.from(bundle('model-worker.mjs')).toString('base64'))
    .replace('@@JS@@',()=>Buffer.from(bundle('App.jsx')).toString('utf8'))
    .replace('@@GLB@@',()=>model.toString('base64'))
  fs.mkdirSync('dist',{recursive:true})
  fs.writeFileSync('dist/index.html',html)
  fs.writeFileSync('GantryMotion/Gantry.html',html)
}
build().catch(error=>{console.error(error);process.exitCode=1})
