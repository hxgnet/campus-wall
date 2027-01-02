import { useEffect, useMemo, useRef, useState } from 'react';
import { lockBodyScroll } from '../utils/scrollLock.js';
import { createPortal } from 'react-dom';
import { AppIcon } from './IconPicker.jsx';
import { api } from '../api.js';

const CAMERA_GALLERY_DB = 'campus-camera-gallery-v1';
const CAMERA_WATERMARK_TEXT = "GHXser&鹏山实验";
const CAMERA_WATERMARK_LOGO = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1080 1080\"><path fill=\"white\" fill-rule=\"evenodd\" d=\"M 283,114 L 278,119 L 274,128 L 274,138 L 278,147 L 367,236 L 365,237 L 355,233 L 331,228 L 305,227 L 287,229 L 250,240 L 233,249 L 216,261 L 199,277 L 180,303 L 168,329 L 160,366 L 161,402 L 171,438 L 181,458 L 192,474 L 218,500 L 236,512 L 252,520 L 280,529 L 301,532 L 323,532 L 352,527 L 370,521 L 385,513 L 386,514 L 386,802 L 337,810 L 291,810 L 262,804 L 248,798 L 236,790 L 225,779 L 219,770 L 211,751 L 206,721 L 206,695 L 209,662 L 204,651 L 194,644 L 178,644 L 171,648 L 164,658 L 160,684 L 159,716 L 162,747 L 172,781 L 188,808 L 212,831 L 243,847 L 275,855 L 291,857 L 335,857 L 356,854 L 362,855 L 285,933 L 281,942 L 281,951 L 284,959 L 290,965 L 297,968 L 308,968 L 318,963 L 415,866 L 422,863 L 431,853 L 434,842 L 434,538 L 614,538 L 633,560 L 632,852 L 635,858 L 642,865 L 656,869 L 665,867 L 675,860 L 681,849 L 767,727 L 865,848 L 873,866 L 878,871 L 888,875 L 896,875 L 905,871 L 911,865 L 915,854 L 914,793 L 920,695 L 920,637 L 915,593 L 903,549 L 885,512 L 872,494 L 858,479 L 833,461 L 813,452 L 799,449 L 796,446 L 785,419 L 749,351 L 728,319 L 674,246 L 661,237 L 648,237 L 641,240 L 635,246 L 631,257 L 633,268 L 632,484 L 422,223 L 314,116 L 303,110 L 291,110 Z M 681,620 L 736,688 L 681,768 Z M 867,599 L 869,602 L 873,635 L 873,699 L 869,769 L 867,776 L 795,687 L 831,640 Z M 777,492 L 797,496 L 818,507 L 839,528 L 852,551 L 842,557 L 815,586 L 765,649 L 683,547 L 690,537 L 705,522 L 732,503 L 755,494 Z M 681,335 L 717,389 L 746,447 L 745,449 L 729,453 L 713,460 L 682,481 L 680,480 Z M 434,314 L 577,491 L 576,492 L 433,491 Z M 304,274 L 329,275 L 348,280 L 365,288 L 386,302 L 385,387 L 288,387 L 274,392 L 266,403 L 266,419 L 275,430 L 281,433 L 386,435 L 385,457 L 356,476 L 343,481 L 323,485 L 301,485 L 285,482 L 273,478 L 247,463 L 229,445 L 222,435 L 213,417 L 207,393 L 207,367 L 211,348 L 221,326 L 230,313 L 245,298 L 261,287 L 279,279 Z\"/></svg>";
const drawCameraWatermark = async (ctx, side, user = {}) => {
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(CAMERA_WATERMARK_LOGO);
  await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; });
  const padding = Math.max(14, Math.round(side * 0.025));
  const fontSize = Math.max(14, Math.round(side * 0.022));
  const metaSize = Math.max(11, Math.round(fontSize * 0.72));
  const lineGap = Math.round(metaSize * 1.42);
  const logoSize = Math.round(fontSize * 1.8);
  const userName = String(user.nickname || user.username || user.uid || '校园用户').slice(0, 32);
  const userId = String(user.uid || user.id || '未知').slice(0, 40);
  const timeText = new Date().toLocaleString('zh-CN', { hour12: false });
  ctx.save();
  ctx.font = '600 ' + fontSize + 'px Arial, sans-serif';
  const brandWidth = ctx.measureText(CAMERA_WATERMARK_TEXT).width;
  ctx.font = '500 ' + metaSize + 'px Arial, sans-serif';
  const metaLines = ['用户：' + userName, 'ID：' + userId, '时间：' + timeText];
  const textWidth = Math.max(brandWidth, ...metaLines.map(line => ctx.measureText(line).width));
  const textGap = Math.round(fontSize * 0.55);
  const totalWidth = logoSize + textGap + textWidth;
  const textHeight = fontSize + lineGap * 3;
  const boxHeight = Math.max(logoSize, textHeight);
  const left = side - padding - totalWidth;
  const top = side - padding - boxHeight;
  ctx.fillStyle = 'rgba(0,0,0,.48)';
  ctx.fillRect(left - padding * .45, top - padding * .28, totalWidth + padding * .9, boxHeight + padding * .56);
  ctx.shadowColor = 'rgba(0,0,0,.7)';
  ctx.shadowBlur = Math.max(2, fontSize * .2);
  ctx.drawImage(image, left, top + (boxHeight - logoSize) / 2, logoSize, logoSize);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'top';
  const textLeft = left + logoSize + textGap;
  ctx.font = '600 ' + fontSize + 'px Arial, sans-serif';
  ctx.fillText(CAMERA_WATERMARK_TEXT, textLeft, top);
  ctx.font = '500 ' + metaSize + 'px Arial, sans-serif';
  metaLines.forEach((line, index) => ctx.fillText(line, textLeft, top + fontSize + index * lineGap));
  ctx.restore();
};
const drawCameraWatermarkOverlay = (ctx, width, height, user = {}) => {
  const size = Math.max(12, Math.round(Math.min(width, height) * 0.018));
  const gap = Math.round(size * 1.35);
  const padding = Math.round(size * 0.65);
  const lines = [
    CAMERA_WATERMARK_TEXT,
    '用户：' + String(user.nickname || user.username || user.uid || '校园用户').slice(0, 32),
    'ID：' + String(user.uid || user.id || '未知').slice(0, 40),
    '时间：' + new Date().toLocaleString('zh-CN', { hour12: false }),
  ];
  ctx.save();
  ctx.font = '600 ' + size + 'px Arial, sans-serif';
  const boxWidth = Math.max(...lines.map(line => ctx.measureText(line).width)) + padding * 2;
  const boxHeight = lines.length * gap + padding;
  const left = width - boxWidth - padding;
  const top = height - boxHeight - padding;
  ctx.fillStyle = 'rgba(0,0,0,.48)';
  ctx.fillRect(left, top, boxWidth, boxHeight);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'top';
  lines.forEach((line, index) => ctx.fillText(line, left + padding, top + Math.round(padding / 2) + index * gap));
  ctx.restore();
};
const openCameraGalleryDB = () => new Promise((resolve,reject) => {
  const request = indexedDB.open(CAMERA_GALLERY_DB, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const saveCameraGalleryPhoto = async (blob, type = 'image') => {
  const db = await openCameraGalleryDB();
  const id = 'camera-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  await new Promise((resolve,reject) => {
    const tx = db.transaction('photos','readwrite');
    const ext = type === 'video' ? (String(blob.type || '').includes('mp4') ? '.mp4' : '.webm') : '.jpg';
    tx.objectStore('photos').put({ id, blob, type, createdAt: Date.now(), showOnProfile: false, name: '校园媒体_' + new Date().toISOString().replace(/[:.]/g,'-') + ext });
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  db.close();
  return id;
};
const readCameraGalleryPhotos = async () => {
  const db = await openCameraGalleryDB();
  const rows = await new Promise((resolve,reject) => {
    const req = db.transaction('photos','readonly').objectStore('photos').getAll();
    req.onsuccess = () => resolve(req.result || []); req.onerror = () => reject(req.error);
  });
  db.close();
  return rows.sort((a,b) => b.createdAt-a.createdAt);
};

const FILTERS = [
  { id:'none', name:'原片', group:'基础', css:'none' },
  { id:'clear', name:'清透', group:'基础', css:'brightness(1.05) contrast(1.04) saturate(1.12)' },
  { id:'vivid', name:'鲜活', group:'基础', css:'contrast(1.12) saturate(1.32)' },
  { id:'soft', name:'柔雾', group:'基础', css:'brightness(1.07) contrast(.92) saturate(.88)' },
  { id:'portrait', name:'人像', group:'人像', css:'brightness(1.04) contrast(.96) saturate(1.08)' },
  { id:'peach', name:'蜜桃', group:'人像', css:'sepia(.12) hue-rotate(-8deg) saturate(1.16) brightness(1.04)' },
  { id:'cream', name:'奶油', group:'人像', css:'sepia(.16) brightness(1.1) contrast(.9) saturate(.84)' },
  { id:'japan', name:'日系', group:'人像', css:'brightness(1.08) saturate(.84) sepia(.08) contrast(.94)' },
  { id:'warm', name:'暖阳', group:'氛围', css:'sepia(.2) saturate(1.18) brightness(1.05)' },
  { id:'sunset', name:'落日', group:'氛围', css:'sepia(.28) hue-rotate(-12deg) saturate(1.22) contrast(1.05)' },
  { id:'cool', name:'冷杉', group:'氛围', css:'hue-rotate(12deg) saturate(.9) contrast(1.05)' },
  { id:'blue', name:'蓝调', group:'氛围', css:'hue-rotate(24deg) saturate(.92) contrast(1.08)' },
  { id:'film', name:'复古胶片', group:'胶片', css:'sepia(.24) saturate(.78) contrast(1.12)' },
  { id:'matte', name:'哑光', group:'胶片', css:'contrast(.88) brightness(1.06) saturate(.82)' },
  { id:'vintage', name:'旧时光', group:'胶片', css:'sepia(.34) contrast(.94) saturate(.72)' },
  { id:'mono', name:'银盐黑白', group:'黑白', css:'grayscale(1) contrast(1.12)' },
  { id:'noir', name:'黑白电影', group:'黑白', css:'grayscale(1) contrast(1.38) brightness(.92)' },
  { id:'night', name:'夜色', group:'氛围', css:'brightness(1.12) saturate(1.2) contrast(1.1)' },
];

export default function CameraCapture({ onClose, onCapture, user = {} }) {
  const videoRef=useRef(null), streamRef=useRef(null), recorderRef=useRef(null), chunksRef=useRef([]), timerRef=useRef(null),recordCanvasRef=useRef(null),rafRef=useRef(null);
  const [ready,setReady]=useState(false),[error,setError]=useState(''),[mode,setMode]=useState('photo'),[recording,setRecording]=useState(false),[liveLeft,setLiveLeft]=useState(0),[attempt,setAttempt]=useState(0);
  const [facing,setFacing]=useState('environment'),[filter,setFilter]=useState('none'),[filterStrength,setFilterStrength]=useState(100),[brightness,setBrightness]=useState(100),[exposureEV,setExposureEV]=useState(0),[contrast,setContrast]=useState(100),[saturation,setSaturation]=useState(100),[warmth,setWarmth]=useState(0),[tint,setTint]=useState(0),[fade,setFade]=useState(0),[vignette,setVignette]=useState(0),[mirrorSelfie,setMirrorSelfie]=useState(true),[videoLimit,setVideoLimit]=useState(0),[focusMarker,setFocusMarker]=useState(null);
  const [bodyModel,setBodyModel]=useState('x2d');
  const [watermarkEnabled,setWatermarkEnabled]=useState(()=>{try{return localStorage.getItem('campus-camera-watermark-v1')==='1';}catch{return false;}});
  const [isLandscape,setIsLandscape]=useState(()=>window.matchMedia?.('(orientation: landscape)').matches||window.innerWidth>window.innerHeight);
  const [immersive,setImmersive]=useState(false),[grid,setGrid]=useState(false),[timer,setTimer]=useState(0),[countdown,setCountdown]=useState(0),[panel,setPanel]=useState('filters'),[pro,setPro]=useState(false),[torch,setTorch]=useState(false),[aspect,setAspect]=useState('4:3'),[quality,setQuality]=useState(.94),[galleryOpen,setGalleryOpen]=useState(false),[galleryItems,setGalleryItems]=useState([]),[galleryLoading,setGalleryLoading]=useState(false);
  const [caps,setCaps]=useState({}),[settings,setSettings]=useState({zoom:1,exposure:0,focus:'continuous',whiteBalance:'continuous'}),[hardwareStatus,setHardwareStatus]=useState('');
  const videoTimerRef=useRef(null),focusTimerRef=useRef(null);
  const activeFilter=FILTERS.find(x=>x.id===filter)?.css||'none';
  const videoFilter=useMemo(()=>{
    const strength=Math.max(0,Math.min(100,filterStrength))/100;
    const preset=activeFilter.replace(/(brightness|contrast|saturate|sepia|grayscale)\(([\d.]+)\)/g,(_,name,value)=>{
      const base=Number(value),scaled=1+(base-1)*strength;
      return name+'('+scaled.toFixed(3)+')';
    }).replace(/hue-rotate\((-?[\d.]+)deg\)/g,(_,value)=>'hue-rotate('+(Number(value)*strength).toFixed(1)+'deg)');
    const exposureFactor=Math.pow(2,exposureEV);
    return [preset,'brightness('+(brightness*exposureFactor)+'%)','contrast('+contrast+'%)','saturate('+saturation+'%)','sepia('+warmth+'%)','hue-rotate('+tint+'deg)'].filter(Boolean).join(' ');
  },[activeFilter,filterStrength,brightness,contrast,saturation,warmth,tint]);

  useEffect(()=>{
    const updateOrientation=()=>setIsLandscape(window.matchMedia?.('(orientation: landscape)').matches||window.innerWidth>window.innerHeight);
    updateOrientation();
    const media=window.matchMedia?.('(orientation: landscape)');
    media?.addEventListener?.('change',updateOrientation);
    window.addEventListener('resize',updateOrientation,{passive:true});
    window.addEventListener('orientationchange',updateOrientation,{passive:true});
    return()=>{media?.removeEventListener?.('change',updateOrientation);window.removeEventListener('resize',updateOrientation);window.removeEventListener('orientationchange',updateOrientation);};
  },[]);

  useEffect(()=>{const unlockScroll=lockBodyScroll();document.body.classList.add('camera-open');window.__appBusy=(window.__appBusy||0)+1;return()=>{document.body.classList.remove('camera-open');unlockScroll();window.__appBusy=Math.max(0,(window.__appBusy||1)-1);};},[]);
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
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:4096},height:{ideal:4096},aspectRatio:{ideal:1}},audio:false});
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
  const deliverCapture=async payload=>{
    if(payload?.photoBlob){
      try{await saveCameraGalleryPhoto(payload.photoBlob, 'image');}catch(err){console.warn('本机相机相册保存失败',err);alert('本机相册保存失败，请检查设备存储空间；照片仍会继续提交。');}
    }
    if(payload?.videoBlob){
      try{await saveCameraGalleryPhoto(payload.videoBlob, 'video');}catch(err){console.warn('本机视频相册保存失败',err);alert('本机视频保存失败，请检查设备存储空间；视频仍会继续提交。');}
    }
    onCapture(payload);
    onClose();
  };
  const showCameraGallery=async()=>{
    setGalleryOpen(true);setGalleryLoading(true);
    try{setGalleryItems(await readCameraGalleryPhotos());}
    catch(err){console.warn('读取本地相机相册失败',err);alert('暂时无法读取本机相册，请检查浏览器存储权限。');}
    finally{setGalleryLoading(false);}
  };
  const chooseGalleryPhoto=item=>{
    const file=new File([item.blob],item.name||'校园照片.jpg',{type:item.blob.type||'image/jpeg',lastModified:item.createdAt||Date.now()});
    onCapture({type:'file',file});
    onClose();
  };
  const pickSystemFile=e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;if(!file.size){alert('系统相机没有返回有效文件，请拍摄后从相册选择。');return;}deliverCapture({type:'file',file});};
  const snapBlob=async()=>{
    const v=videoRef.current;if(!v?.videoWidth||!v?.videoHeight)return null;
    const side=Math.min(v.videoWidth,v.videoHeight),sx=Math.floor((v.videoWidth-side)/2),sy=Math.floor((v.videoHeight-side)/2);
    const c=document.createElement('canvas');c.width=side;c.height=side;
    const x=c.getContext('2d',{alpha:false});if(!x)return null;
    x.filter=videoFilter;
    if(facing==='user'&&mirrorSelfie){x.translate(side,0);x.scale(-1,1);}
    x.drawImage(v,sx,sy,side,side,0,0,side,side);x.filter='none';
    if(fade>0){x.save();x.globalAlpha=fade/100*.18;x.fillStyle='#eee6d4';x.fillRect(0,0,side,side);x.restore();}
    if(vignette>0){const g=x.createRadialGradient(side/2,side/2,side*.18,side/2,side/2,side*.72);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,'+(vignette/100*.55)+')');x.fillStyle=g;x.fillRect(0,0,side,side);}
    if(watermarkEnabled){try{await drawCameraWatermark(x,side,user);}catch(err){console.warn('相机水印绘制失败',err);}}
    return new Promise(resolve=>c.toBlob(resolve,'image/jpeg',quality));
  };
  const pickMime=()=>['video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>window.MediaRecorder&&MediaRecorder.isTypeSupported(t))||'';
  const startRecorder=()=>{try{const v=videoRef.current;if(!v?.videoWidth)throw new Error('camera not ready');const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;recordCanvasRef.current=c;const ctx=c.getContext('2d',{alpha:false});if(!ctx)throw new Error('无法创建全分辨率录像画布');const draw=()=>{if(!recordCanvasRef.current)return;ctx.filter=videoFilter;if(facing==='user'&&mirrorSelfie){ctx.save();ctx.translate(c.width,0);ctx.scale(-1,1);ctx.drawImage(v,0,0,c.width,c.height);ctx.restore();}else ctx.drawImage(v,0,0,c.width,c.height);ctx.filter='none';if(watermarkEnabled)drawCameraWatermarkOverlay(ctx,c.width,c.height,user);rafRef.current=requestAnimationFrame(draw);};draw();const output=c.captureStream(30);streamRef.current.getAudioTracks().forEach(t=>output.addTrack(t));const mime=pickMime(),r=new MediaRecorder(output,mime?{mimeType:mime}:undefined);chunksRef.current=[];r.ondataavailable=e=>{if(e.data?.size)chunksRef.current.push(e.data);};recorderRef.current=r;r.onstop=()=>{output.getTracks().forEach(t=>t.stop());recordCanvasRef.current=null;if(rafRef.current)cancelAnimationFrame(rafRef.current);};r.start();setRecording(true);if(videoLimit>0){videoTimerRef.current=setTimeout(async()=>{const blob=await stopRecorder();if(blob){await deliverCapture({type:'video',videoBlob:blob});}},videoLimit*1000);}return r;}catch(e){console.error('filtered recording unavailable',e);return null;}};
  const stopRecorder=()=>new Promise(resolve=>{if(videoTimerRef.current){clearTimeout(videoTimerRef.current);videoTimerRef.current=null;}const r=recorderRef.current;if(!r||r.state==='inactive'){resolve(null);return;}const prior=r.onstop;r.onstop=()=>{prior?.();setRecording(false);resolve(new Blob(chunksRef.current,{type:r.mimeType||'video/webm'}));};r.stop();});
  const setHardware=async(key,value)=>{setSettings(s=>({...s,[key]:value}));const track=streamRef.current?.getVideoTracks?.()[0];if(!track)return;try{await track.applyConstraints({advanced:[{[key]:value}]});setHardwareStatus('硬件参数已应用');}catch(err){setHardwareStatus('设备拒绝了该硬件参数；软件画面调整仍可使用');console.debug('camera constraint rejected',key,value,err);}};
  const takePhoto=async()=>{if(timer){setCountdown(timer);let n=timer;timerRef.current=setInterval(()=>{n--;setCountdown(n);if(n<=0){clearInterval(timerRef.current);setCountdown(0);snapBlob().then(blob=>{if(blob){deliverCapture({type:'image',photoBlob:blob});}});}},1000);return;}const blob=await snapBlob();if(blob){deliverCapture({type:'image',photoBlob:blob});}};
  const toggleVideo=async()=>{if(!recording){if(!startRecorder())alert('当前设备不支持录像');return;}const blob=await stopRecorder();if(blob){await deliverCapture({type:'video',videoBlob:blob});}};
  const takeLive=async()=>{if(recording)return;const photo=await snapBlob();if(!photo)return;if(!startRecorder()){deliverCapture({type:'image',photoBlob:photo});return;}let n=3;setLiveLeft(n);timerRef.current=setInterval(async()=>{n--;setLiveLeft(n);if(n<=0){clearInterval(timerRef.current);const video=await stopRecorder();deliverCapture(video?{type:'live',photoBlob:photo,videoBlob:video}:{type:'image',photoBlob:photo});}},1000);};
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
  return createPortal(
    <div className="camera-modal" role="dialog" aria-modal="true" aria-label="校园专业相机">
      <style>{'.camera-modal,.camera-modal *{box-sizing:border-box}.camera-modal{position:fixed;inset:0;z-index:10070;background:#090b0d;color:#f5f2e9;font-family:inherit;color-scheme:dark}.cam-gallery{position:absolute;inset:0;z-index:30;background:#0b0e0d;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 14px env(safe-area-inset-bottom);overflow:hidden}.cam-gallery-head{height:54px;flex:0 0 54px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #ffffff20}.cam-gallery-head b{font-size:15px;letter-spacing:1px}.cam-gallery-note{padding:12px 2px;color:#a9ad9f;font-size:11px}.cam-gallery-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;overflow:auto;align-content:start;padding-bottom:20px}.cam-gallery-item{min-width:0;border:1px solid #ffffff20;background:#ffffff08;color:#ddd;border-radius:4px;padding:3px;display:flex;flex-direction:column;gap:4px}.cam-gallery-item img{width:100%;aspect-ratio:1/1;object-fit:cover;background:#171a18}.cam-gallery-item span{font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cam-gallery-empty{flex:1;display:grid;place-items:center;color:#a9ad9f;font-size:13px}.cam-shell{position:fixed;inset:0;display:flex;flex-direction:column;overflow:hidden;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);background:radial-gradient(ellipse at 50% 34%,#252a27 0,#111513 45%,#080a09 100%)}.cam-top{height:58px;flex:0 0 58px;display:flex;align-items:center;gap:12px;padding:0 16px;border-bottom:1px solid #ffffff18;background:#0d100fee}.cam-brand{flex:1;min-width:0}.cam-brand b{display:block;font-size:13px;letter-spacing:2.4px;font-weight:800}.cam-brand small{display:block;color:#a8ad9f;font-size:9px;letter-spacing:1.6px;margin-top:3px}.cam-icon-btn{width:38px;height:38px;border:1px solid #ffffff24;border-radius:50%;background:#ffffff0b;color:#f4f1e8;display:grid;place-items:center}.cam-icon-btn:disabled{opacity:.35}.cam-body{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:12px;padding:10px 12px}.cam-info{display:flex;align-items:center;justify-content:space-between;color:#b8bbae;font-size:10px;letter-spacing:1.5px;padding:0 4px}.cam-stage{position:relative;width:min(100%,58dvh);aspect-ratio:1/1;max-height:58dvh;min-height:120px;display:grid;place-items:center;background:#020303;border:1px solid #ffffff20;border-radius:5px;overflow:hidden;box-shadow:0 18px 55px #0009}.cam-stage video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.cam-look-overlay{position:absolute;inset:0;pointer-events:none;z-index:1}.cam-grid{position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(90deg,transparent 33.15%,#ffffff66 33.33%,transparent 33.5%,transparent 66.48%,#ffffff66 66.66%,transparent 66.84%),linear-gradient(0deg,transparent 33.15%,#ffffff66 33.33%,transparent 33.5%,transparent 66.48%,#ffffff66 66.66%,transparent 66.84%)}.cam-focus{position:absolute;width:52px;height:52px;border:1px solid #d6bd78;box-shadow:0 0 0 1px #111;border-radius:2px;transform:translate(-50%,-50%);pointer-events:none}.cam-stage-label{position:absolute;left:10px;right:10px;bottom:9px;display:flex;justify-content:space-between;gap:8px;color:#f3f0e5;font-size:9px;letter-spacing:1px;text-shadow:0 1px 5px #000}.cam-dial-row{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}.cam-chip{border:1px solid #ffffff24;border-radius:4px;padding:7px 10px;background:#ffffff09;color:#c9c8bd;font-size:10px;letter-spacing:.6px;white-space:nowrap}.cam-chip.active{border-color:#b8a36a;background:#b8a36a1c;color:#ead9a6}.cam-panel{flex:0 0 auto;max-height:30dvh;overflow:auto;padding:10px 14px 12px;border-top:1px solid #ffffff1c;background:#0c100ff2}.cam-panel-title{color:#c3b17c;font-size:9px;letter-spacing:2px;margin-bottom:9px}.cam-filter-list{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:7px;overflow-x:auto;padding-bottom:3px}.cam-filter{min-width:0;display:flex;flex-direction:column;gap:3px;align-items:center;border:1px solid #ffffff20;border-radius:4px;background:#ffffff08;color:#c9c9c0;padding:8px 9px;font-size:11px}.cam-filter small{font-size:8px;color:#8f9489}.cam-filter.active{border-color:#b9a36c;color:#ead9a6;background:#b9a36c1c}.cam-adjust{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px}.cam-adjust label{font-size:10px;color:#c9c9c0}.cam-adjust input,.cam-range input{width:100%;min-width:0;min-height:34px;margin:0;padding:8px 0;accent-color:#c3ad72;touch-action:pan-y;cursor:pointer}.cam-adjust input[type=range],.cam-range input[type=range]{-webkit-appearance:none;appearance:none;background:transparent}.cam-adjust input[type=range]::-webkit-slider-runnable-track,.cam-range input[type=range]::-webkit-slider-runnable-track{height:5px;border-radius:8px;background:#6b6c60}.cam-adjust input[type=range]::-webkit-slider-thumb,.cam-range input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:20px;height:20px;margin-top:-7px;border-radius:50%;background:#d7c18a;border:2px solid #fff;box-shadow:0 1px 5px #0008}.cam-adjust input[type=range]::-moz-range-track,.cam-range input[type=range]::-moz-range-track{height:5px;border-radius:8px;background:#6b6c60}.cam-adjust input[type=range]::-moz-range-thumb,.cam-range input[type=range]::-moz-range-thumb{width:17px;height:17px;border-radius:50%;background:#d7c18a;border:2px solid #fff} .cam-panel{overscroll-behavior:contain;-webkit-overflow-scrolling:touch}.cam-adjust label,.cam-range{user-select:none;-webkit-user-select:none}.cam-adjust label{display:flex;flex-direction:column;gap:5px}.cam-adjust label b,.cam-range b{float:right;color:#e3d3a6;font-weight:600}.cam-panel-tabs{display:flex;align-items:center;gap:7px;margin-bottom:10px}.cam-tab,.cam-reset{border:1px solid #ffffff20;background:#ffffff08;color:#c9c9c0;border-radius:4px;padding:7px 10px;font-size:10px}.cam-tab.active{border-color:#b9a36c;background:#b9a36c22;color:#ead9a6}.cam-reset{margin-left:auto;color:#d9c99c}.cam-range{display:block;margin-top:10px;font-size:10px;color:#c9c9c0}.cam-range input{display:block}.cam-bottom{flex:0 0 auto;padding:10px 14px 13px;background:#090c0bf7;border-top:1px solid #ffffff18}.cam-modes{display:flex;justify-content:center;gap:26px;margin-bottom:10px}.cam-mode{border:0;background:transparent;color:#81867d;font-size:11px;letter-spacing:1px;padding:5px 3px}.cam-mode.active{color:#e5d5a5;border-bottom:1px solid #c1a96c}.cam-shutter-row{display:flex;align-items:center;justify-content:space-around;gap:12px}.cam-side-btn{width:44px;height:44px;border:1px solid #ffffff28;border-radius:50%;background:#ffffff0a;color:#eee9dc;display:grid;place-items:center}.cam-shutter{width:70px;height:70px;border-radius:50%;border:5px solid #d7d2c2;background:#f0ede3;box-shadow:0 0 0 2px #4c5048,0 5px 18px #0009;display:grid;place-items:center;color:#171a16}.cam-shutter.recording{border-color:#b54b42;background:#d45a4e}.cam-shutter:disabled{opacity:.4}.cam-record-dot{width:18px;height:18px;border-radius:50%;background:#b8493f}.cam-shutter.recording .cam-record-dot{border-radius:4px}.cam-error{margin:auto;max-width:420px;padding:24px;text-align:center;color:#e8e4d8}.cam-error button,.cam-error label{display:inline-flex;align-items:center;justify-content:center;margin:8px 4px;padding:10px 13px;border:1px solid #ffffff35;border-radius:4px;background:#ffffff10;color:#eee}@media(min-width:700px){.cam-body{max-width:760px;width:100%;margin:auto}.cam-stage{max-height:52dvh}.cam-panel{padding-left:max(20px,calc((100vw - 720px)/2));padding-right:max(20px,calc((100vw - 720px)/2))}.cam-bottom{padding-bottom:18px}}@media(orientation:landscape) and (max-height:700px){.cam-shell.cam-landscape{display:grid;grid-template-columns:58px minmax(0,1fr) minmax(170px,24vw);grid-template-rows:minmax(0,1fr) 104px;gap:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}.cam-shell.cam-landscape .cam-top{grid-column:1;grid-row:1/3;width:58px;height:auto;min-height:0;flex-direction:column;justify-content:flex-start;gap:12px;padding:12px 8px;border-bottom:0;border-right:1px solid #ffffff18}.cam-shell.cam-landscape .cam-brand{writing-mode:vertical-rl;flex:0 0 auto;min-height:100px}.cam-shell.cam-landscape .cam-brand b{font-size:10px;letter-spacing:1px}.cam-shell.cam-landscape .cam-brand small{display:none}.cam-shell.cam-landscape .cam-body{grid-column:2;align-items:center;grid-row:1/3;width:100%;max-width:none;min-height:0;margin:0;padding:8px 12px;gap:7px}.cam-shell.cam-landscape .cam-info{font-size:9px}.cam-shell.cam-landscape .cam-dial-row{gap:6px}.cam-shell.cam-landscape .cam-chip{padding:5px 8px;font-size:9px}.cam-shell.cam-landscape .cam-stage{flex:0 1 auto;min-height:0;max-height:min(72vh,calc(100vw - 270px))!important;width:min(100%,72vh,calc(100vw - 270px));aspect-ratio:1/1!important}.cam-shell.cam-landscape .cam-panel{grid-column:3;grid-row:1;max-height:none;min-height:0;overflow:auto;padding:10px;border-top:0;border-left:1px solid #ffffff1c}.cam-shell.cam-landscape .cam-panel-title{font-size:9px}.cam-shell.cam-landscape .cam-filter-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.cam-shell.cam-landscape .cam-filter{min-width:0;padding:7px 5px}.cam-shell.cam-landscape .cam-adjust{grid-template-columns:1fr;gap:7px}.cam-shell.cam-landscape .cam-bottom{grid-column:3;grid-row:2;padding:6px 10px 8px;border-top:1px solid #ffffff18;display:flex;flex-direction:column;justify-content:center;gap:5px}.cam-shell.cam-landscape .cam-modes{gap:14px;margin:0}.cam-shell.cam-landscape .cam-mode{font-size:10px}.cam-shell.cam-landscape .cam-shutter-row{gap:10px;justify-content:center}.cam-shell.cam-landscape .cam-shutter{width:54px;height:54px}.cam-shell.cam-landscape .cam-side-btn{width:36px;height:36px}}.cam-stage{width:min(100%,100dvh)!important;max-width:100vw;max-height:min(100dvh,100vw)!important;aspect-ratio:1/1!important;flex:0 1 auto}.cam-body{min-height:0}.cam-shell.cam-immersive{padding:0!important;background:#000}.cam-shell.cam-immersive .cam-top,.cam-shell.cam-immersive .cam-info,.cam-shell.cam-immersive .cam-dial-row,.cam-shell.cam-immersive .cam-panel,.cam-shell.cam-immersive .cam-modes,.cam-shell.cam-immersive .cam-side-btn{display:none!important}.cam-shell.cam-immersive .cam-body{position:absolute;inset:0;display:grid;place-items:center;gap:0;padding:0;max-width:none;width:100%;margin:0}.cam-shell.cam-immersive .cam-stage{width:min(100vw,100dvh)!important;height:auto!important;max-width:100vw;max-height:100dvh!important;min-height:0;border:0;border-radius:0;box-shadow:none}.cam-shell.cam-immersive .cam-bottom{position:absolute;left:0;right:0;bottom:env(safe-area-inset-bottom);z-index:5;display:flex;justify-content:center;padding:12px 0 calc(12px + env(safe-area-inset-bottom));background:linear-gradient(transparent,#0008);border:0}.cam-shell.cam-immersive .cam-shutter-row{justify-content:center}.cam-shell.cam-immersive .cam-shutter{width:76px;height:76px}.cam-shell.cam-immersive .cam-stage-label{display:none}.cam-shell.cam-immersive .cam-error{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#090b0d}'}</style>
      <div className={"cam-shell"+(isLandscape?" cam-landscape":"")+(immersive?" cam-immersive":"")}>
        {galleryOpen&&<div className="cam-gallery" role="dialog" aria-modal="true" aria-label="拍摄相册">
          <div className="cam-gallery-head"><b>拍摄相册</b><button type="button" className="cam-icon-btn" onClick={()=>setGalleryOpen(false)} aria-label="关闭相册"><AppIcon name="X" size={18}/></button></div>
          <div className="cam-gallery-note">仅显示此设备通过校园相机拍摄并保存的照片</div>
          {galleryLoading?<div className="cam-gallery-empty">正在读取本机照片…</div>:galleryItems.length===0?<div className="cam-gallery-empty">还没有拍摄照片</div>:<div className="cam-gallery-grid">{galleryItems.map(item=><button type="button" className="cam-gallery-item" key={item.id} onClick={()=>chooseGalleryPhoto(item)}><img src={URL.createObjectURL(item.blob)} alt="拍摄照片"/><span>{new Date(item.createdAt).toLocaleString()}</span></button>)}</div>}
        </div>}
        <header className="cam-top">
          <button type="button" className="cam-icon-btn" onClick={onClose} aria-label="关闭相机"><AppIcon name="X" size={18}/></button>
          <div className="cam-brand"><b>CAMPUS OPTICS</b><small>IMAGING SYSTEM · 1:1 SQUARE FRAME</small></div>
          <button type="button" className="cam-icon-btn" onClick={()=>setFacing(f=>f==='user'?'environment':'user')} disabled={recording} aria-label="切换前后摄像头"><AppIcon name="SwitchCamera" size={18}/></button>
          <button type="button" className="cam-icon-btn" onClick={()=>setPanel(p=>p==='camera'?'filters':'camera')} aria-label="专业设置"><AppIcon name="SlidersHorizontal" size={18}/></button><button type="button" className="cam-icon-btn" onClick={()=>setImmersive(v=>!v)} aria-label={immersive?"退出沉浸模式":"沉浸模式"} title={immersive?"退出沉浸模式":"沉浸模式"}><AppIcon name="Maximize" size={18}/></button>
        </header>
        {error ? <div className="cam-error"><AppIcon name="CameraOff" size={38}/><h3>无法启动相机</h3><p>{error}</p><button type="button" onClick={()=>setAttempt(a=>a+1)}>重新连接</button><label>系统相机<input type="file" accept="image/*,video/*" capture="environment" hidden onChange={pickSystemFile}/></label><label>从相册选择<input type="file" accept="image/*,video/*" hidden onChange={pickSystemFile}/></label></div> : <>
          <main className="cam-body">
            <div className="cam-info"><span>{bodyModel==='xpan'?'XPAN · PANORAMIC':'X2D II · MEDIUM FORMAT'}</span><span>{ready?'LIVE VIEW':'CONNECTING'}</span></div>
            <div className="cam-dial-row">
              <span className="cam-chip active">1:1 正方形 · 最大可用边长</span>
            </div>
            <div className="cam-stage" onClick={focusAt} onDoubleClick={()=>setImmersive(v=>!v)} style={{aspectRatio:'1 / 1',width:'min(100%, 100dvh)',maxHeight:'min(100dvh, 100vw)'}}>
              <video ref={videoRef} playsInline muted autoPlay style={{filter:videoFilter,transform:facing==='user'&&mirrorSelfie?'scaleX(-1)':'none'}}/>
              {(fade>0||vignette>0)&&<div className="cam-look-overlay" style={{background:[fade>0?'linear-gradient(rgba(238,230,212,'+(fade/100*.18)+'),rgba(238,230,212,'+(fade/100*.18)+'))':null,vignette>0?'radial-gradient(circle,transparent 42%,rgba(0,0,0,'+(vignette/100*.55)+') 100%)':null].filter(Boolean).join(',')}}/>}
              {grid&&<div className="cam-grid"/>}
              {focusMarker&&<div className="cam-focus" style={{left:focusMarker.x+'%',top:focusMarker.y+'%'}}/>}
              {(countdown>0||liveLeft>0)&&<div style={{position:'absolute',inset:0,display:'grid',placeItems:'center',fontSize:64,fontWeight:700,color:'#fff',textShadow:'0 2px 18px #000'}}>{countdown||liveLeft}</div>}
              <div className="cam-stage-label"><span>{recording?'● REC':FILTERS.find(f=>f.id===filter)?.name.toUpperCase()}</span><span>{Number(settings.zoom||1).toFixed(1)}× · 1:1 · {videoRef.current?.videoWidth||'—'} px</span></div>
            </div>
            <div className="cam-dial-row">
              <button type="button" className={'cam-chip '+(grid?'active':'')} onClick={()=>setGrid(v=>!v)}><AppIcon name="Grid3X3" size={13}/> 网格</button>
              <button type="button" className="cam-chip" onClick={()=>setTimer(t=>t===0?3:t===3?5:t===5?10:0)}><AppIcon name="Timer" size={13}/> 定时 {timer?timer+'秒':'关'}</button>
              <button type="button" className={'cam-chip '+(mirrorSelfie?'active':'')} onClick={()=>setMirrorSelfie(v=>!v)}>自拍镜像</button>
              <button type="button" className={'cam-chip '+(watermarkEnabled?'active':'')} onClick={()=>setWatermarkEnabled(v=>{const next=!v;try{localStorage.setItem('campus-camera-watermark-v1',next?'1':'0');}catch{}return next;})}>水印 {watermarkEnabled?'开':'关'}</button>
              {capabilities.torch&&<button type="button" className={'cam-chip '+(torch?'active':'')} onClick={()=>setHardware('torch',!torch).then(()=>setTorch(v=>!v))}><AppIcon name="Flashlight" size={13}/> 闪光灯</button>}
            </div>
          </main>
          <section className="cam-panel">
            <div className="cam-panel-tabs">
              <button type="button" className={'cam-tab '+(panel==='filters'?'active':'')} onClick={()=>setPanel('filters')}>滤镜</button>
              <button type="button" className={'cam-tab '+(panel==='adjust'?'active':'')} onClick={()=>setPanel('adjust')}>画面调整</button>
              <button type="button" className={'cam-tab '+(panel==='camera'?'active':'')} onClick={()=>setPanel('camera')}>相机参数</button>
              <button type="button" className="cam-reset" onClick={()=>{setFilter('none');setFilterStrength(100);setBrightness(100);setExposureEV(0);setContrast(100);setSaturation(100);setWarmth(0);setTint(0);setFade(0);setVignette(0);}}>重置</button>
            </div>
            {panel==='filters'&&<><div className="cam-filter-list">{FILTERS.map(f=><button key={f.id} type="button" className={'cam-filter '+(filter===f.id?'active':'')} onClick={()=>setFilter(f.id)}><b>{f.name}</b><small>{f.group}</small></button>)}</div><label className="cam-range">滤镜强度 <b>{filterStrength}%</b><input type="range" min="0" max="100" value={filterStrength} onChange={e=>setFilterStrength(Number(e.target.value))}/></label></>}
            {panel==='adjust'&&<div className="cam-adjust">
              <label>亮度 <b>{brightness}%</b><input aria-label="亮度" type="range" min="60" max="150" step="1" value={brightness} onChange={e=>setBrightness(Number(e.target.value))}/></label>
              <label>曝光模拟 <b>{exposureEV>0?'+':''}{exposureEV.toFixed(1)} EV</b><input aria-label="曝光模拟" type="range" min="-2" max="2" step="0.1" value={exposureEV} onChange={e=>setExposureEV(Number(e.target.value))}/></label>
              <label>对比度 <b>{contrast}%</b><input type="range" min="60" max="150" value={contrast} onChange={e=>setContrast(Number(e.target.value))}/></label>
              <label>饱和度 <b>{saturation}%</b><input type="range" min="0" max="180" value={saturation} onChange={e=>setSaturation(Number(e.target.value))}/></label>
              <label>色温 <b>{warmth}</b><input type="range" min="0" max="60" value={warmth} onChange={e=>setWarmth(Number(e.target.value))}/></label>
              <label>色调 <b>{tint}°</b><input type="range" min="-30" max="30" value={tint} onChange={e=>setTint(Number(e.target.value))}/></label>
              <label>褪色 <b>{fade}</b><input type="range" min="0" max="100" value={fade} onChange={e=>setFade(Number(e.target.value))}/></label>
              <label>暗角 <b>{vignette}</b><input type="range" min="0" max="100" value={vignette} onChange={e=>setVignette(Number(e.target.value))}/></label>
            </div>}
            {panel==='camera'&&<div className="cam-adjust">
              {capabilities.zoom&&<label>变焦 {Number(settings.zoom).toFixed(1)}×<input type="range" min={capabilities.zoom.min} max={capabilities.zoom.max} step={capabilities.zoom.step||.1} value={settings.zoom} onChange={e=>setSettings(s=>({...s,zoom:Number(e.target.value)}))} onPointerUp={e=>setHardware('zoom',Number(e.currentTarget.value))} onTouchEnd={e=>setHardware('zoom',Number(e.currentTarget.value))}/></label>}
              {capabilities.exposureCompensation&&<label>硬件曝光补偿 {Number(settings.exposure).toFixed(1)} EV<input type="range" min={capabilities.exposureCompensation.min} max={capabilities.exposureCompensation.max} step={capabilities.exposureCompensation.step||.1} value={settings.exposure} onChange={e=>setSettings(s=>({...s,exposure:Number(e.target.value)}))} onPointerUp={e=>setHardware('exposureCompensation',Number(e.currentTarget.value))} onTouchEnd={e=>setHardware('exposureCompensation',Number(e.currentTarget.value))}/></label>}
              {capabilities.focusMode&&<label>对焦模式<select value={settings.focus} onChange={e=>setHardware('focusMode',e.target.value)}>{capabilities.focusMode.map(v=><option key={v}>{v}</option>)}</select></label>}
              {capabilities.whiteBalanceMode&&<label>白平衡<select value={settings.whiteBalance} onChange={e=>setHardware('whiteBalanceMode',e.target.value)}>{capabilities.whiteBalanceMode.map(v=><option key={v}>{v}</option>)}</select></label>}
              {hardwareStatus&&<small className="cam-hardware-status">{hardwareStatus}</small>}{!capabilities.zoom&&!capabilities.exposureCompensation&&!capabilities.focusMode&&!capabilities.whiteBalanceMode&&<span>当前设备未开放硬件参数。可在“画面调整”中使用软件曝光模拟与其他画面控制。</span>}
            </div>}
          </section>
          <footer className="cam-bottom">
            <div className="cam-modes">
              <button type="button" className={'cam-mode '+(mode==='photo'?'active':'')} onClick={()=>setMode('photo')} disabled={recording}>照片</button>
              <button type="button" className={'cam-mode '+(mode==='video'?'active':'')} onClick={()=>setMode('video')} disabled={recording}>录像</button>
              <button type="button" className={'cam-mode '+(mode==='live'?'active':'')} onClick={()=>setMode('live')} disabled={recording}>实况</button>
            </div>
            <div className="cam-shutter-row">
              <button type="button" className="cam-side-btn" onClick={showCameraGallery} aria-label="打开拍摄相册"><AppIcon name="Image" size={18}/></button>
              <button type="button" className={'cam-shutter '+(recording?'recording':'')} onClick={shutter} disabled={!ready||countdown>0} aria-label={recording?'停止录像':'拍摄'}><span className="cam-record-dot"/></button>
              <button type="button" className="cam-side-btn" onClick={()=>setPanel(p=>p==='adjust'?'filters':'adjust')} aria-label="切换画面调整"><AppIcon name="SlidersHorizontal" size={18}/></button>
            </div>
          </footer>
        </>}
      </div>
    </div>,
    document.body
  );
}
