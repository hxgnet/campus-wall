import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const FILTERS = [
  { id:'none', name:'原片', css:'none' },
  { id:'vivid', name:'鲜明', css:'saturate(1.35) contrast(1.08)' },
  { id:'soft', name:'柔和', css:'saturate(.86) brightness(1.08) contrast(.94)' },
  { id:'warm', name:'暖阳', css:'sepia(.18) saturate(1.18) brightness(1.04)' },
  { id:'cool', name:'冷调', css:'saturate(.9) hue-rotate(12deg) contrast(1.05)' },
  { id:'mono', name:'黑白', css:'grayscale(1) contrast(1.12)' },
  { id:'film', name:'胶片', css:'sepia(.24) saturate(.78) contrast(1.12)' },
  { id:'night', name:'夜景', css:'brightness(1.18) saturate(1.25) contrast(1.12)' },
  { id:'portrait', name:'人像', css:'brightness(1.05) saturate(1.08) contrast(.96)' },
  { id:'dream', name:'梦幻', css:'brightness(1.12) saturate(1.2) blur(.25px)' },
  { id:'clear', name:'清透', css:'brightness(1.06) saturate(1.18) contrast(1.04)' },
  { id:'japan', name:'日系', css:'brightness(1.08) saturate(.88) sepia(.08) contrast(.96)' },
];

export default function CameraCapture({ onClose, onCapture }) {
  const videoRef=useRef(null), streamRef=useRef(null), recorderRef=useRef(null), chunksRef=useRef([]), timerRef=useRef(null),recordCanvasRef=useRef(null),rafRef=useRef(null);
  const [ready,setReady]=useState(false),[error,setError]=useState(''),[mode,setMode]=useState('photo'),[recording,setRecording]=useState(false),[liveLeft,setLiveLeft]=useState(0),[attempt,setAttempt]=useState(0);
  const [facing,setFacing]=useState('environment'),[filter,setFilter]=useState('none'),[brightness,setBrightness]=useState(100),[contrast,setContrast]=useState(100),[saturation,setSaturation]=useState(100),[warmth,setWarmth]=useState(0),[mirrorSelfie,setMirrorSelfie]=useState(true),[videoLimit,setVideoLimit]=useState(0),[focusMarker,setFocusMarker]=useState(null);
  const [grid,setGrid]=useState(false),[timer,setTimer]=useState(0),[countdown,setCountdown]=useState(0),[panel,setPanel]=useState('filters'),[pro,setPro]=useState(false),[torch,setTorch]=useState(false),[aspect,setAspect]=useState('4:3'),[quality,setQuality]=useState(.94);
  const [caps,setCaps]=useState({}),[settings,setSettings]=useState({zoom:1,exposure:0,focus:'continuous',whiteBalance:'continuous'});
  const videoTimerRef=useRef(null),focusTimerRef=useRef(null);
  const activeFilter=FILTERS.find(x=>x.id===filter)?.css||'none';
  const videoFilter=useMemo(()=>[activeFilter, 'brightness('+brightness+'%)','contrast('+contrast+'%)','saturate('+saturation+'%)','sepia('+warmth+'%)'].join(' '),[activeFilter,brightness,contrast,saturation,warmth]);

  useEffect(()=>{document.body.classList.add('camera-open');const old=document.body.style.overflow;document.body.style.overflow='hidden';window.__appBusy=(window.__appBusy||0)+1;return()=>{document.body.classList.remove('camera-open');document.body.style.overflow=old;window.__appBusy=Math.max(0,(window.__appBusy||1)-1);};},[]);
  const stopStream=()=>{if(streamRef.current)streamRef.current.getTracks().forEach(t=>t.stop());streamRef.current=null;};
  useEffect(()=>{
    let cancelled=false;
    setReady(false);setError('');
    const explainCameraError=e=>{
      const name=e?.name||'';
      if(!window.isSecureContext)return '当前页面不是安全 HTTPS 环境，浏览器禁止调用摄像头。请使用 HTTPS 页面。';
      if(!navigator.mediaDevices?.getUserMedia)return '当前 App/WebView 没有开放网页摄像头接口。请检查宿主 App 的相机权限，或使用下方系统相机。';
      if(name==='NotAllowedError'||name==='PermissionDeniedError')return '相机权限被拒绝。请在 Android 设置 → 应用 → 当前校园墙 App → 权限中允许“相机”，然后重新打开。';
      if(name==='NotFoundError'||name==='DevicesNotFoundError')return '没有检测到可用摄像头。';
      if(name==='NotReadableError'||name==='TrackStartError')return '摄像头正被其他应用占用。请关闭其他相机应用后重试。';
      if(name==='OverconstrainedError'||name==='ConstraintNotSatisfiedError')return '当前摄像头不支持请求的画质参数，正在尝试基础模式；若仍失败请重试。';
      if(name==='SecurityError')return 'WebView 安全策略阻止了摄像头访问，请检查 App 的相机权限配置。';
      return '无法打开摄像头：'+(e?.message||name||'未知原因');
    };
    const openCamera=async()=>{
      if(!navigator.mediaDevices?.getUserMedia){
        throw Object.assign(new Error('getUserMedia unavailable'),{name:'NotSupportedError'});
      }
      // Android WebView 对高分辨率、音频和 facingMode 约束支持不一致；
      // 先请求最小权限的摄像头流，录像需要音频时再单独处理。
      let stream;
      try {
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing}},audio:false});
      } catch(firstError) {
        stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      }
      if(cancelled){stream.getTracks().forEach(t=>t.stop());return;}
      streamRef.current=stream;
      const video=videoRef.current;
      if(!video)throw new Error('相机预览组件尚未就绪');
      video.muted=true;video.playsInline=true;video.autoplay=true;video.srcObject=stream;
      await new Promise((resolve,reject)=>{
        if(video.readyState>=1&&video.videoWidth){resolve();return;}
        const timeout=setTimeout(()=>reject(new Error('摄像头已连接，但预览画面启动超时。')),10000);
        video.onloadedmetadata=()=>{clearTimeout(timeout);resolve();};
        video.onerror=()=>{clearTimeout(timeout);reject(new Error('摄像头预览组件启动失败。'));};
      });
      await video.play();
      if(cancelled){stream.getTracks().forEach(t=>t.stop());return;}
      const track=stream.getVideoTracks()[0];let capabilities={};
      try{capabilities=track?.getCapabilities?.()||{};}catch{}
      setCaps(capabilities);
      setSettings(s=>({...s,zoom:capabilities.zoom?.min||1,exposure:capabilities.exposureCompensation?.min||0}));
      setReady(true);
    };
    openCamera().catch(e=>{
      if(!cancelled){
        stopStream();
        setError(explainCameraError(e));
      }
    });
    return()=>{cancelled=true;if(timerRef.current)clearInterval(timerRef.current);if(videoTimerRef.current)clearTimeout(videoTimerRef.current);if(focusTimerRef.current)clearTimeout(focusTimerRef.current);stopStream();};
  },[attempt,facing]);
  const pickSystemFile=e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;if(!file.size){alert('系统相机没有返回有效文件，请拍摄后从相册选择。');return;}onCapture({type:'file',file});onClose();};
  const getCrop=(w,h)=>{const [rw,rh]=aspect.split(':').map(Number);const ratio=rw/rh||4/3;let sw=w,sh=h,sx=0,sy=0;if(w/h>ratio){sw=h*ratio;sx=(w-sw)/2;}else{sh=w/ratio;sy=(h-sh)/2;}return {sx,sy,sw,sh};};
  const snapBlob=()=>new Promise(resolve=>{const v=videoRef.current;if(!v?.videoWidth){resolve(null);return;}const crop=getCrop(v.videoWidth,v.videoHeight),c=document.createElement('canvas');c.width=Math.round(crop.sw);c.height=Math.round(crop.sh);const x=c.getContext('2d');x.filter=videoFilter;if(facing==='user'&&mirrorSelfie){x.translate(c.width,0);x.scale(-1,1);}x.drawImage(v,crop.sx,crop.sy,crop.sw,crop.sh,0,0,c.width,c.height);x.filter='none';c.toBlob(resolve,'image/jpeg',quality);});
  const pickMime=()=>['video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>window.MediaRecorder&&MediaRecorder.isTypeSupported(t))||'';
  const startRecorder=()=>{try{const v=videoRef.current;if(!v?.videoWidth)throw new Error('camera not ready');const crop=getCrop(v.videoWidth,v.videoHeight),c=document.createElement('canvas');c.width=Math.round(crop.sw);c.height=Math.round(crop.sh);recordCanvasRef.current=c;const ctx=c.getContext('2d');const draw=()=>{if(!recordCanvasRef.current)return;ctx.filter=videoFilter;if(facing==='user'&&mirrorSelfie){ctx.save();ctx.translate(c.width,0);ctx.scale(-1,1);ctx.drawImage(v,crop.sx,crop.sy,crop.sw,crop.sh,0,0,c.width,c.height);ctx.restore();}else ctx.drawImage(v,crop.sx,crop.sy,crop.sw,crop.sh,0,0,c.width,c.height);ctx.filter='none';rafRef.current=requestAnimationFrame(draw);};draw();const output=c.captureStream(30);streamRef.current.getAudioTracks().forEach(t=>output.addTrack(t));const mime=pickMime(),r=new MediaRecorder(output,mime?{mimeType:mime}:undefined);chunksRef.current=[];r.ondataavailable=e=>{if(e.data?.size)chunksRef.current.push(e.data);};recorderRef.current=r;r.onstop=()=>{output.getTracks().forEach(t=>t.stop());recordCanvasRef.current=null;if(rafRef.current)cancelAnimationFrame(rafRef.current);};r.start();setRecording(true);if(videoLimit>0){videoTimerRef.current=setTimeout(async()=>{const blob=await stopRecorder();if(blob){onCapture({type:'video',videoBlob:blob});onClose();}},videoLimit*1000);}return r;}catch(e){console.error('filtered recording unavailable',e);return null;}};
  const stopRecorder=()=>new Promise(resolve=>{if(videoTimerRef.current){clearTimeout(videoTimerRef.current);videoTimerRef.current=null;}const r=recorderRef.current;if(!r||r.state==='inactive'){resolve(null);return;}const prior=r.onstop;r.onstop=()=>{prior?.();setRecording(false);resolve(new Blob(chunksRef.current,{type:r.mimeType||'video/webm'}));};r.stop();});
  const setHardware=async(key,value)=>{const track=streamRef.current?.getVideoTracks()[0];if(!track)return;try{await track.applyConstraints({advanced:[{[key]:value}]});setSettings(s=>({...s,[key]:value}));}catch{alert('当前摄像头不支持该参数，已保留原设置。');}};
  const takePhoto=async()=>{if(timer){setCountdown(timer);let n=timer;timerRef.current=setInterval(()=>{n--;setCountdown(n);if(n<=0){clearInterval(timerRef.current);setCountdown(0);snapBlob().then(blob=>{if(blob){onCapture({type:'image',photoBlob:blob});onClose();}});}},1000);return;}const blob=await snapBlob();if(blob){onCapture({type:'image',photoBlob:blob});onClose();}};
  const toggleVideo=async()=>{if(!recording){if(!startRecorder())alert('当前设备不支持录像');return;}const blob=await stopRecorder();if(blob){onCapture({type:'video',videoBlob:blob});onClose();}};
  const takeLive=async()=>{if(recording)return;const photo=await snapBlob();if(!photo)return;if(!startRecorder()){onCapture({type:'image',photoBlob:photo});onClose();return;}let n=3;setLiveLeft(n);timerRef.current=setInterval(async()=>{n--;setLiveLeft(n);if(n<=0){clearInterval(timerRef.current);const video=await stopRecorder();onCapture(video?{type:'live',photoBlob:photo,videoBlob:video}:{type:'image',photoBlob:photo});onClose();}},1000);};
  const shutter=()=>{if(!ready||countdown)return;if(mode==='photo')takePhoto();else if(mode==='video')toggleVideo();else takeLive();};
  const focusAt=async e=>{
    if(!ready||recording)return;
    const rect=e.currentTarget.getBoundingClientRect();
    const x=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
    const y=Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height));
    setFocusMarker({x:x*100,y:y*100});
    if(focusTimerRef.current)clearTimeout(focusTimerRef.current);
    const track=streamRef.current?.getVideoTracks?.()[0];
    if(caps.focusMode?.includes?.('single-shot')){
      try{await track.applyConstraints({advanced:[{focusMode:'single-shot'}]});}catch{}
      focusTimerRef.current=setTimeout(()=>{try{if(caps.focusMode?.includes?.('continuous'))track.applyConstraints({advanced:[{focusMode:'continuous'}]});}catch{}setFocusMarker(null);},1000);
    }else{
      focusTimerRef.current=setTimeout(()=>setFocusMarker(null),850);
    }
  };
  const capabilities=caps;
  return createPortal(<div className="camera-modal" role="dialog" aria-modal="true" aria-label="全屏内置相机"><div style={{position:'fixed',inset:0,zIndex:10070,width:'100vw',height:'100dvh',minHeight:'100%',display:'flex',flexDirection:'column',overflow:'hidden',boxSizing:'border-box',background:'#F1F4F8',color:'#172033',paddingTop:'env(safe-area-inset-top)',paddingBottom:'env(safe-area-inset-bottom)'}}><style>{`
.camera-modal,.camera-modal *{box-sizing:border-box}
.camera-modal{color:#172033!important;background:#F1F4F8!important;color-scheme:light}
.camera-modal button.camera-ui-button,.camera-modal button.camera-mode,.camera-modal button.camera-shutter,.camera-modal .camera-error button,.camera-modal .camera-error label{color:#263449!important;background:rgba(255,255,255,.94)!important;border:1px solid #C9D4E2!important;border-radius:999px!important;padding:8px 13px!important;min-height:38px!important;font-size:13px!important;font-weight:750!important;line-height:1.2!important;box-shadow:0 3px 12px rgba(35,55,80,.10)!important;opacity:1!important}
.camera-modal button.camera-mode.active,.camera-modal button.camera-mode[aria-pressed=true]{background:#DBEAFE!important;border:2px solid #75A7EE!important;color:#174EA6!important}
.camera-modal button.camera-mode:disabled,.camera-modal button:disabled{opacity:.48!important}
.camera-modal .camera-topbar{background:rgba(248,250,252,.96)!important;border-bottom:1px solid #D8E0EA!important;color:#172033!important}
.camera-modal .camera-topbar strong{color:#172033!important;font-size:16px!important}
.camera-modal .camera-stage{background:#000!important}
.camera-modal .camera-hint{color:#fff!important;background:#000b!important;border:1px solid #fff8!important;border-radius:999px!important;padding:8px 12px!important;font-weight:750!important;text-shadow:0 1px 3px #000!important}
.camera-modal .camera-settings{background:rgba(248,250,252,.96)!important;color:#172033!important;border-top:1px solid #D8E0EA!important}
.camera-modal .camera-settings label,.camera-modal .camera-settings span{color:#334155!important;font-size:12px!important;font-weight:750!important}
.camera-modal .camera-settings input[type=range]{accent-color:#2563EB!important;min-height:28px!important}
.camera-modal .camera-controls{background:rgba(248,250,252,.96)!important;border-top:1px solid #D8E0EA!important}
.camera-modal button.camera-shutter{background:#fff!important;border:5px solid #CBD5E1!important;color:#172033!important;width:62px!important;height:62px!important;min-width:62px!important;min-height:62px!important;padding:0!important;border-radius:50%!important}
.camera-modal button.camera-shutter.recording{background:#FEE2E2!important;border-color:#EF4444!important}
.camera-modal .camera-error{background:#F1F4F8!important;color:#172033!important}
.camera-modal select{background:#fff!important;color:#172033!important;border:1px solid #CBD5E1!important;border-radius:10px!important;padding:8px!important}
`}</style>
    <div className="camera-topbar" style={{height:54,flex:'0 0 54px',display:'flex',alignItems:'center',gap:8,padding:'0 14px',boxSizing:'border-box',background:'#F8FAFC',color:'#172033'}}>
      <button type="button" className="camera-ui-button" onClick={onClose}>关闭</button><strong style={{flex:1,textAlign:'center'}}>相机工作室</strong>
      <button type="button" className="camera-ui-button" onClick={()=>setFacing(f=>f==='user'?'environment':'user')} disabled={recording}>↻ 翻转</button>
      <button type="button" className="camera-ui-button" onClick={()=>setMirrorSelfie(v=>!v)}>{mirrorSelfie?'自拍镜像开':'自拍镜像关'}</button><button type="button" className="camera-ui-button" onClick={()=>setVideoLimit(v=>v===0?15:v===15?30:v===30?60:0)} disabled={recording}>录像限时 {videoLimit?videoLimit+'秒':'关'}</button><button type="button" className="camera-ui-button" onClick={()=>setPro(v=>!v)}>{pro?'退出专业':'PRO'}</button>
    </div>
    {error?<div className="camera-error" style={{flex:1,minHeight:0,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',padding:24,boxSizing:'border-box',color:'#fff',textAlign:'center'}}>{error}<div style={{display:'flex',gap:8,flexWrap:'wrap',justifyContent:'center',marginTop:16}}><button type="button" className="btn btn-primary" onClick={()=>setAttempt(a=>a+1)}>重新授权</button><label className="btn btn-secondary">系统相机<input type="file" accept="image/*,video/*" capture="environment" hidden onChange={pickSystemFile}/></label><label className="btn btn-secondary">从相册选择<input type="file" accept="image/*,video/*" hidden onChange={pickSystemFile}/></label></div></div>:<>
      <div className="camera-stage" onClick={focusAt} style={{position:'relative',flex:'1 1 auto',minHeight:0,width:'100%',overflow:'hidden',background:'#000',cursor:'crosshair'}}>
        <video ref={videoRef} playsInline muted autoPlay style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'cover',filter:videoFilter,transform:facing==='user'?'scaleX(-1)':'none'}}/>
        {focusMarker&&<div aria-hidden="true" style={{position:'absolute',left:focusMarker.x+'%',top:focusMarker.y+'%',width:54,height:54,transform:'translate(-50%,-50%)',border:'2px solid #FDE68A',borderRadius:12,boxShadow:'0 0 0 1px rgba(15,23,42,.35)',pointerEvents:'none',transition:'opacity .2s'}}/>}{grid&&<div style={{position:'absolute',inset:0,pointerEvents:'none',backgroundImage:'linear-gradient(90deg,transparent 33.1%,rgba(255,255,255,.65) 33.3%,transparent 33.5%,transparent 66.4%,rgba(255,255,255,.65) 66.6%,transparent 66.8%),linear-gradient(0deg,transparent 33.1%,rgba(255,255,255,.65) 33.3%,transparent 33.5%,transparent 66.4%,rgba(255,255,255,.65) 66.6%,transparent 66.8%)'}}/>}
        {(countdown>0||liveLeft>0)&&<div style={{position:'absolute',inset:0,display:'grid',placeItems:'center',fontSize:64,fontWeight:800,color:'#fff',textShadow:'0 2px 16px #000'}}>{countdown||liveLeft}</div>}
        <div className="camera-hint" style={{position:'absolute',bottom:10,left:10,right:10,textAlign:'center'}}>{recording?'● 录像中，再次点击结束':mode==='live'?'实况：照片 + 3 秒动态':mode==='video'?'视频拍摄':'照片拍摄'} · 点击画面可尝试对焦 · {FILTERS.find(f=>f.id===filter)?.name}</div>
      </div>
      <div className="camera-settings" style={{flex:'0 0 auto',maxHeight:'34dvh',overflowY:'auto',background:'#F1F5F9',color:'#111827',padding:'8px 12px',display:'grid',gap:9,boxSizing:'border-box'}}>
        <div style={{display:'flex',gap:8,overflowX:'auto'}}><button type="button" onClick={()=>setPanel('filters')} className="camera-mode">滤镜</button><button type="button" onClick={()=>setPanel('adjust')} className="camera-mode">画面调节</button><button type="button" onClick={()=>setAspect(v=>v==='4:3'?'1:1':v==='1:1'?'16:9':v==='16:9'?'3:2':'4:3')} className="camera-mode">比例 {aspect}</button><button type="button" onClick={()=>setGrid(v=>!v)} className="camera-mode">{grid?'隐藏网格':'九宫格'}</button><button type="button" onClick={()=>setTimer(t=>t===0?3:t===3?5:t===5?10:0)} className="camera-mode">定时 {timer?timer+'秒':'关'}</button><button type="button" onClick={()=>setQuality(q=>q>=.97?.8:q>=.94?.98:q>=.89?.95:.9)} className="camera-mode">画质 {Math.round(quality*100)}%</button>{capabilities.zoom&&[1,2,3].map(z=><button key={z} type="button" onClick={()=>setHardware('zoom',Math.max(capabilities.zoom.min,Math.min(capabilities.zoom.max,z)))} className="camera-mode">{z}×</button>)}{capabilities.torch&&<button type="button" onClick={()=>setHardware('torch',!torch).then(()=>setTorch(v=>!v))} className="camera-mode">闪光灯</button>}</div>
        {panel==='filters'?<div style={{display:'flex',gap:7,overflowX:'auto'}}>{FILTERS.map(f=><button key={f.id} type="button" onClick={()=>setFilter(f.id)} className="camera-mode" style={{border:filter===f.id?'2px solid #60A5FA':'1px solid #475569',minWidth:58,background:filter===f.id?'#1D4ED8':'#273449'}}>{f.name}</button>)}</div>:<div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:8}}>{[['亮度',brightness,setBrightness],['对比度',contrast,setContrast],['饱和度',saturation,setSaturation],['暖色',warmth,setWarmth]].map(([n,v,fn])=><label key={n} style={{fontSize:13,color:'#111827',fontWeight:700}}>{n} {v}%<input type="range" min={n==='暖色'?0:50} max={n==='暖色'?50:160} value={v} onChange={e=>fn(Number(e.target.value))} style={{width:'100%'}}/></label>)}</div>}
        {pro&&<div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:8,fontSize:13,color:'#111827'}}>
          {capabilities.zoom&&<label>镜头变焦 {Number(settings.zoom).toFixed(1)}×<input type="range" min={capabilities.zoom.min} max={capabilities.zoom.max} step={capabilities.zoom.step||.1} value={settings.zoom} onChange={e=>setHardware('zoom',Number(e.target.value))} style={{width:'100%'}}/></label>}
          {capabilities.exposureCompensation&&<label>曝光补偿 {Number(settings.exposure).toFixed(1)}<input type="range" min={capabilities.exposureCompensation.min} max={capabilities.exposureCompensation.max} step={capabilities.exposureCompensation.step||.1} value={settings.exposure} onChange={e=>setHardware('exposureCompensation',Number(e.target.value))} style={{width:'100%'}}/></label>}
          {capabilities.focusMode&&<label>对焦模式<select value={settings.focus} onChange={e=>setHardware('focusMode',e.target.value)}>{capabilities.focusMode.map(v=><option key={v}>{v}</option>)}</select></label>}
          {capabilities.whiteBalanceMode&&<label>白平衡<select value={settings.whiteBalance} onChange={e=>setHardware('whiteBalanceMode',e.target.value)}>{capabilities.whiteBalanceMode.map(v=><option key={v}>{v}</option>)}</select></label>}
          {!capabilities.zoom&&!capabilities.exposureCompensation&&!capabilities.focusMode&&!capabilities.whiteBalanceMode&&<span style={{gridColumn:'1/-1',opacity:.75}}>此设备/浏览器未开放硬件专业参数；可使用上方软件画面调节。</span>}
        </div>}
      </div>
      <div className="camera-controls" style={{flex:'0 0 78px',minHeight:78,background:'#F8FAFC',padding:'8px 12px',display:'flex',alignItems:'center',justifyContent:'space-around',gap:8,boxSizing:'border-box'}}>
        <button type="button" className={'camera-mode '+(mode==='photo'?'active':'')} onClick={()=>setMode('photo')} disabled={recording}>照片</button><button type="button" className={'camera-mode '+(mode==='video'?'active':'')} onClick={()=>setMode('video')} disabled={recording}>录像</button><button type="button" className={'camera-shutter '+(recording?'recording':'')} onClick={shutter} disabled={!ready||countdown>0} aria-label="拍摄"/><button type="button" className={'camera-mode '+(mode==='live'?'active':'')} onClick={()=>setMode('live')} disabled={recording}>实况</button>
      </div>
    </>}
  </div></div>,document.body);
}
