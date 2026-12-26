// Capture the model only. The transparent WebGL buffer is valid immediately
// after render; composite it over the page background before the next paint.
export function createRecording(source,button){
  let session=null
  const available=!!(window.MediaRecorder && source.captureStream)
  function update(active){
    button.disabled=!available
    button.setAttribute('aria-pressed',String(active))
    button.textContent=active?'停止':'录制'
    button.title=!available?'浏览器不支持画布录制':active?'停止录制并下载视频':'录制渲染画面'
    button.setAttribute('aria-label',button.title)
  }
  update(false)
  button.onclick=()=>{
    if(session){
      button.disabled=true
      if(session.recorder.state!=='inactive')session.recorder.stop()
      return
    }
    let stream
    try{
      const canvas=document.createElement('canvas')
      const scale=Math.min(1,1920/Math.max(source.width,source.height),1080/Math.min(source.width,source.height))
      const w=canvas.width=Math.max(2,2*Math.round(source.width*scale/2))
      const h=canvas.height=Math.max(2,2*Math.round(source.height*scale/2))
      const ctx=canvas.getContext('2d',{alpha:false})
      const rect=source.getBoundingClientRect()
      const sx=w/rect.width*innerWidth,sy=h/rect.height*innerHeight
      const x=.5-rect.left/innerWidth,y=.4-rect.top/innerHeight
      const bg=ctx.createRadialGradient(x,y,0,x,y,.6*Math.SQRT2)
      bg.addColorStop(0,'#fff');bg.addColorStop(1,'#dce5ed')
      ctx.fillStyle=bg
      stream=canvas.captureStream(30)
      // Let the browser choose the AVC profile/level for the canvas size.
      let recorder
      for(const mimeType of ['video/mp4;codecs=avc1','video/mp4','video/webm;codecs=vp8','video/webm']){
        if(!MediaRecorder.isTypeSupported(mimeType))continue
        try{recorder=new MediaRecorder(stream,{mimeType});break}catch{/* try the next encoder */}
      }
      if(!recorder)recorder=new MediaRecorder(stream)
      const chunks=[]
      let failed=false
      let startupTimeout
      function ready(){
        clearTimeout(startupTimeout)
        if(button.disabled&&recorder.state==='recording')update(true)
      }
      // Some encoders take a few seconds on first use and emit only a
      // container prefix at startup. Don't offer Stop before video exists.
      recorder.ondataavailable=event=>{
        if(event.data.size)chunks.push(event.data)
        if(event.data.size>1&&button.disabled)ready()
      }
      recorder.onerror=()=>{failed=true}
      recorder.onstop=()=>{
        clearTimeout(startupTimeout)
        stream.getTracks().forEach(track=>track.stop())
        session=null;update(false)
        if(!chunks.some(chunk=>chunk.size>1)){alert('没有录到画面，请稍后再试。');return}
        const type=chunks[0].type||recorder.mimeType
        const url=URL.createObjectURL(new Blob(chunks,{type}))
        const a=document.createElement('a')
        a.href=url
        a.download='Gantry-'+new Date().toISOString().replace(/[:.]/g,'-')+(type.includes('mp4')?'.mp4':'.webm')
        document.body.append(a);a.click();a.remove()
        setTimeout(()=>URL.revokeObjectURL(url),60000)
        if(failed)alert('录制意外中断，已尝试保存录到的部分。')
      }
      recorder.start(250)
      // Some browsers buffer their entire output until stop().
      startupTimeout=setTimeout(ready,6000)
      session={recorder,ctx,w,h,sx,sy,last:-Infinity}
      button.disabled=true;button.textContent='准备'
      button.title='正在准备录制…';button.setAttribute('aria-label',button.title)
    }catch(error){
      stream?.getTracks().forEach(track=>track.stop())
      update(false);alert('无法开始录制：'+error.message)
    }
  }
  return {
    capture(now){
      if(!session)return
      const {ctx,w,h,sx,sy}=session
      const fit=Math.min(w/source.width,h/source.height)
      const width=source.width*fit,height=source.height*fit
      ctx.setTransform(sx,0,0,sy,0,0)
      ctx.fillRect(0,0,w/sx,h/sy)
      ctx.resetTransform()
      ctx.drawImage(source,(w-width)/2,(h-height)/2,width,height)
      session.last=now
    },
    idle(now){
      // Keep timestamps advancing while paused, without rerendering the scene.
      if(!session||now-session.last<150)return
      const {ctx}=session
      ctx.drawImage(ctx.canvas,0,0,1,1,0,0,1,1)
      session.last=now
    }
  }
}
