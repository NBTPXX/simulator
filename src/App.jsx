import React,{useEffect,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {start} from './main.js'

function Toolbar({api}){
  const [trail,setTrail]=useState(true)
  return <><header><strong>GANTRY</strong>　龙门运动预览<small>XY 圆周运动　 R 80 mm　 /　8 秒一圈</small></header>
<nav><button id="import" onClick={()=>api.current?.showImport()}>G-code</button><button id="reset" onClick={()=>api.current?.view(false)}>复位视角</button><button id="topview" onClick={()=>api.current?.view(true)}>俯视</button><button id="line" aria-pressed={trail} onClick={()=>{api.current?.toggleTrail();setTrail(!trail)}} title="显示或隐藏蓝色拖尾">拖尾</button><button id="record" aria-pressed="false" title="录制渲染画面" disabled>录制</button></nav></>
}
function ProgramInfo(){
  return <div id="program" hidden><div><b id="fileTitle"></b><span id="info"></span></div><span id="where"></span><span id="faultTime" role="status"></span>
<button id="circle">返回圆周</button></div>
}
function ImportDialog(){
  return <dialog id="importer" aria-labelledby="title">
<section><h2 id="title">导入 G-code</h2><button id="close" aria-label="关闭">关闭</button></section>
<section><input hidden type="file" id="file" accept=".gcode,.gco,.gc,.nc,.ngc,.tap,.txt" /><button id="choose">选择文件</button><button id="demo">填入示例</button><button id="rollDemo">翻滚演示</button><span id="fileName"></span></section>
<textarea id="code" aria-label="G-code 内容" spellCheck="false" placeholder="G90&#10;G1 X110 Y110 F3000"></textarea>
<section><label htmlFor="origin">坐标原点</label><select id="origin"><option value="auto">自动适配</option><option value="corner">左下角　0 到 220 mm</option><option value="center">中心　±110 mm</option></select></section>
<details><summary>G28 归零设置</summary>
<div id="homing">
<label>X 归零方向<select id="homeX"><option value="min">最小端</option><option value="max">最大端</option></select></label>
<label>Y 归零方向<select id="homeY"><option value="min">最小端</option><option value="max">最大端</option></select></label>
<label>归零速度 (mm/s)<input type="number" id="homeSpeed" defaultValue="50" min="0.01" max="1000" step="any" /></label>
<label>回退距离 (mm)<input type="number" id="backoff" defaultValue="0" min="0" max="110" step="any" /></label>
</div></details>
<section><span role="status" id="status"></span><button id="load">载入预览</button></section>
</dialog>
}
function MotionControls(){
  return <aside><div id="limits">
<label>Z 高度<b id="zText">60.00 mm</b><input type="range" id="height" min="0" max="200" step="0.01" defaultValue="60" /></label>
<label>最大速度<b id="vText">120 mm/s</b><input type="range" id="vMax" min="1" max="1000" step="1" defaultValue="120" /></label>
<label>加速度<b id="aText">5000 mm/s²</b><input type="range" id="aMax" min="100" max="100000" step="100" defaultValue="5000" /></label>
<label hidden id="weightLabel" title="按模型净出料量与 1.24 g/cm³ 密度估算。脱落件只计脱落前的出料，粘附质量包含原件和新增料团。"><span id="weightName">粘附质量</span><b id="weightText"></b><input type="range" id="weight" min="0.25" max="5" step="0.25" defaultValue="1" aria-label="打印件质量倍率" /></label>
<b id="xy"></b><button id="center">打印头居中</button></div><div id="pad" aria-label="移动打印头"><div id="knob"></div></div>
    <PrintSettings/>
  </aside>
}
function PrintSettings(){
  return <section id="printPanel" aria-label="打印设置" hidden>
  <label htmlFor="printColor">打印颜色<input id="printColor" type="color" defaultValue="#ff621f" title="选择打印颜色" /></label>
  <div id="fault" role="group" aria-label="打印状态">
    <button value="normal" aria-pressed="true">正常</button>
    <button value="loose" aria-pressed="false" title="打印件脱落">脱落</button>
    <button value="stuck" aria-pressed="false" title="粘在喷嘴上">粘连</button>
  </div>
</section>
}
function Playback(){
  const [speed,setSpeed]=useState(1)
  return <footer>
    <button id="play">播放</button>
    <input id="seek" type="range" min="0" max="8" step=".001" defaultValue="0" aria-label="播放进度"/>
    <output>0.00 s</output>
    <select id="speed" aria-label="倍速" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>
      {[.25,.5,1,2,4,8].map(rate=><option key={rate} value={rate}>{rate===8?'极速 ':''}{rate}×</option>)}
    </select>
  </footer>
}
function Simulator(){
  const api=useRef(null)
  const [status,setStatus]=useState('正在加载装配体…')
  useEffect(()=>{
    start().then(controller=>{api.current=controller;setStatus('')})
      .catch(error=>setStatus('加载失败：'+error.message))
  },[])
  return <>
    <Toolbar api={api}/>
    <ProgramInfo/>
    <ImportDialog/>
    {status&&<div id="msg" role="status">{status}</div>}
    <main><div hidden id="flow"/></main>
    <MotionControls/>
    <Playback/>
  </>
}
createRoot(document.getElementById('app')).render(<Simulator/>)
