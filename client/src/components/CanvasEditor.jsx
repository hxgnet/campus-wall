import { AppIcon } from './IconPicker.jsx';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { lockBodyScroll } from '../utils/scrollLock.js';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
const COLOR_GROUPS=[
 {id:'basic',label:'基础',colors:['#111827','#FFFFFF','#64748B','#94A3B8','#EF4444','#FACC15']},
 {id:'warm',label:'暖色',colors:['#F87171','#EF4444','#F97316','#FDBA74','#A16207','#78350F']},
 {id:'cool',label:'冷色',colors:['#84CC16','#22C55E','#14B8A6','#06B6D4','#38BDF8','#3B82F6']},
 {id:'soft',label:'柔和',colors:['#FDE047','#818CF8','#8B5CF6','#C084FC','#EC4899','#F472B6']}
];
const MAX_ZOOM=25;
export default function CanvasEditor({mode='avatar',onClose,onSaved}){
 const isAvatar=mode==='avatar', canvasRef=useRef(null), drawing=useRef(false), panning=useRef(false), panStart=useRef(null), pointers=useRef(new Map()), pinch=useRef(null), history=useRef([]), redoStack=useRef([]), shapeStart=useRef(null), shapeBase=useRef(null);
 const [pan,setPan]=useState({x:0,y:0}),[zoom,setZoom]=useState(1),[brush,setBrush]=useState('pen'),[color,setColor]=useState('#2563EB'),[width,setWidth]=useState(16),[opacity,setOpacity]=useState(100),[tool,setTool]=useState('pen'),[name,setName]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState(0),[frames,setFrames]=useState([]),[frameIndex,setFrameIndex]=useState(0),[fps,setFps]=useState(8),[playing,setPlaying]=useState(false),[paletteOpen,setPaletteOpen]=useState(false),[paletteGroup,setPaletteGroup]=useState('basic');
 useEffect(()=>{const unlockScroll=lockBodyScroll();document.body.classList.add('camera-open');window.__appBusy=(window.__appBusy||0)+1;const c=canvasRef.current;if(c){const blank=c.toDataURL('image/png');history.current=[blank];setFrames([blank]);}return()=>{unlockScroll();document.body.classList.remove('camera-open');window.__appBusy=Math.max(0,(window.__appBusy||1)-1);};},[]);
 const point=e=>{const c=canvasRef.current,r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/Math.max(1,r.width),y:(e.clientY-r.top)*c.height/Math.max(1,r.height)};};
 const remember=()=>{const c=canvasRef.current;if(!c)return;const shot=c.toDataURL('image/png');history.current.push(shot);if(history.current.length>40)history.current.shift();redoStack.current=[];if(!isAvatar)setFrames(old=>old.map((v,i)=>i===frameIndex?shot:v));setVersion(v=>v+1);};
 const restore=data=>new Promise(resolve=>{const im=new Image();im.onload=()=>{const c=canvasRef.current;if(c){const x=c.getContext('2d');x.clearRect(0,0,c.width,c.height);x.globalCompositeOperation='source-over';x.globalAlpha=1;x.shadowBlur=0;x.drawImage(im,0,0,c.width,c.height);}resolve();};im.onerror=resolve;im.src=data;});
 const drawShape=(ctx,from,to)=>{
  ctx.beginPath();
  if(tool==='line'){ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);}
  else if(tool==='rect'){ctx.rect(from.x,from.y,to.x-from.x,to.y-from.y);}
  else if(tool==='ellipse'){ctx.ellipse((from.x+to.x)/2,(from.y+to.y)/2,Math.abs(to.x-from.x)/2,Math.abs(to.y-from.y)/2,0,0,Math.PI*2);}
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.globalAlpha=opacity/100;ctx.lineCap='round';ctx.lineJoin='round';ctx.stroke();ctx.globalAlpha=1;
 };
 const floodFill=(x,y)=>{
  const c=canvasRef.current,ctx=c.getContext('2d',{willReadFrequently:true}),img=ctx.getImageData(0,0,c.width,c.height),d=img.data,w=c.width,h=c.height;
  const sx=Math.max(0,Math.min(w-1,Math.floor(x))),sy=Math.max(0,Math.min(h-1,Math.floor(y))),start=(sy*w+sx)*4;
  const target=[d[start],d[start+1],d[start+2],d[start+3]],hex=color.replace('#',''),fill=[parseInt(hex.slice(0,2),16),parseInt(hex.slice(2,4),16),parseInt(hex.slice(4,6),16),Math.round(opacity*2.55)];
  if(target.every((v,i)=>v===fill[i]))return;
  const match=i=>Math.abs(d[i]-target[0])<18&&Math.abs(d[i+1]-target[1])<18&&Math.abs(d[i+2]-target[2])<18&&Math.abs(d[i+3]-target[3])<18;
  const stack=[[sx,sy]],seen=new Uint8Array(w*h);
  while(stack.length){const [px,py]=stack.pop();if(px<0||py<0||px>=w||py>=h)continue;const pos=py*w+px;if(seen[pos])continue;seen[pos]=1;const i=pos*4;if(!match(i))continue;d[i]=fill[0];d[i+1]=fill[1];d[i+2]=fill[2];d[i+3]=fill[3];stack.push([px+1,py],[px-1,py],[px,py+1],[px,py-1]);}
  ctx.putImageData(img,0,0);remember();
 };
 const start=e=>{
  if(busy)return;e.preventDefault();e.currentTarget.setPointerCapture?.(e.pointerId);pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.current.size>=2){drawing.current=false;panning.current=false;const p=[...pointers.current.values()].slice(0,2),dx=p[0].x-p[1].x,dy=p[0].y-p[1].y;pinch.current={distance:Math.max(1,Math.hypot(dx,dy)),zoom,pan:{...pan},center:{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2}};return;}
  if(e.button===1||e.altKey||tool==='hand'){panning.current=true;panStart.current={x:e.clientX-pan.x,y:e.clientY-pan.y};return;}
  const c=canvasRef.current,p=point(e),ctx=c.getContext('2d');
  if(tool==='eyedropper'){const pixel=ctx.getImageData(Math.floor(p.x),Math.floor(p.y),1,1).data;setColor('#'+[pixel[0],pixel[1],pixel[2]].map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase());setTool('pen');return;}
  if(tool==='fill'){floodFill(p.x,p.y);return;}
  drawing.current=true;
  if(['line','rect','ellipse'].includes(tool)){shapeStart.current=p;shapeBase.current=ctx.getImageData(0,0,c.width,c.height);return;}
  ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineCap='round';ctx.lineJoin='round';ctx.globalCompositeOperation=tool==='eraser'?'destination-out':'source-over';ctx.strokeStyle=color;ctx.lineWidth=brush==='pencil'?width*.55:brush==='airbrush'?width*2:width;ctx.globalAlpha=tool==='eraser'?1:(opacity/100)*(brush==='marker'?.45:brush==='highlighter'?.22:1);ctx.shadowBlur=brush==='soft'||brush==='airbrush'?width*1.5:0;ctx.shadowColor=color;ctx.lineTo(p.x+.1,p.y+.1);ctx.stroke();ctx.globalAlpha=1;ctx.shadowBlur=0;
 };
 const move=e=>{
  if(pointers.current.has(e.pointerId))pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pinch.current&&pointers.current.size>=2){const p=[...pointers.current.values()].slice(0,2),dx=p[0].x-p[1].x,dy=p[0].y-p[1].y,d=Math.hypot(dx,dy),cx=(p[0].x+p[1].x)/2,cy=(p[0].y+p[1].y)/2;setZoom(Math.max(.5,Math.min(MAX_ZOOM,pinch.current.zoom*d/Math.max(1,pinch.current.distance))));setPan({x:pinch.current.pan.x+cx-pinch.current.center.x,y:pinch.current.pan.y+cy-pinch.current.center.y});return;}
  if(panning.current&&panStart.current){setPan({x:e.clientX-panStart.current.x,y:e.clientY-panStart.current.y});return;}if(!drawing.current)return;
  const p=point(e),ctx=canvasRef.current.getContext('2d');
  if(shapeStart.current&&shapeBase.current){ctx.putImageData(shapeBase.current,0,0);drawShape(ctx,shapeStart.current,p);return;}
  ctx.lineCap='round';ctx.lineJoin='round';ctx.globalCompositeOperation=tool==='eraser'?'destination-out':'source-over';ctx.strokeStyle=color;ctx.lineWidth=brush==='pencil'?width*.55:brush==='airbrush'?width*2:width;ctx.globalAlpha=tool==='eraser'?1:(opacity/100)*(brush==='marker'?.45:brush==='highlighter'?.22:1);ctx.shadowBlur=brush==='soft'||brush==='airbrush'?width*1.5:0;ctx.shadowColor=color;ctx.lineTo(p.x,p.y);ctx.stroke();ctx.globalAlpha=1;ctx.shadowBlur=0;
 };
 const stop=e=>{
  if(e?.pointerId!=null)pointers.current.delete(e.pointerId);
  if(pinch.current){pinch.current=null;panning.current=false;drawing.current=false;pointers.current.clear();return;}
  if(panning.current){panning.current=false;panStart.current=null;pointers.current.clear();return;}
  pointers.current.clear();if(!drawing.current)return;drawing.current=false;shapeStart.current=null;shapeBase.current=null;remember();
 };
 const undo=async()=>{if(history.current.length<2)return;redoStack.current.push(history.current.pop());await restore(history.current[history.current.length-1]);setVersion(v=>v+1);};
 const redo=async()=>{if(!redoStack.current.length)return;const next=redoStack.current.pop();history.current.push(next);await restore(next);setVersion(v=>v+1);};
 const clear=()=>{canvasRef.current.getContext('2d').clearRect(0,0,1024,1024);remember();};
 const save=async()=>{if(!isAvatar&&!name.trim())return alert('请先填写表情包名称');setBusy(true);try{let data=canvasRef.current.toDataURL('image/png');if(!isAvatar&&frames.length>1){const all=frames.map((v,i)=>i===frameIndex?data:v);const enc=GIFEncoder();for(let i=0;i<all.length;i++){const img=new Image();img.src=all[i];await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;});const c=document.createElement('canvas');c.width=512;c.height=512;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,512,512);const rgba=x.getImageData(0,0,512,512).data;const palette=quantize(rgba,128,{format:'rgba4444',oneBitAlpha:true});const indexed=applyPalette(rgba,palette,'rgba4444');const transparentIndex=palette.findIndex(c=>c[3]===0);enc.writeFrame(indexed,512,512,{palette,delay:Math.round(1000/fps),repeat:i===0?0:undefined,transparent:transparentIndex>=0,transparentIndex:Math.max(0,transparentIndex),dispose:2});}enc.finish();const bytes=enc.bytes();let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));data='data:image/gif;base64,'+btoa(binary);if(data.length>2*1024*1024)throw new Error('动态表情包过大，请减少帧数或画面细节');}const r=isAvatar?await api.createAvatarFromCanvas(data,name.trim()||'原创头像'):await api.createStickerFromCanvas(name.trim(),data);onSaved?.(r.url||r);onClose?.();}catch(e){alert(e.message||(isAvatar?'头像保存失败':'表情包保存失败'));}finally{setBusy(false);}};
 const changeFrame=async(next)=>{const c=canvasRef.current;if(!c)return;const shot=c.toDataURL('image/png');const updated=frames.map((v,i)=>i===frameIndex?shot:v);setFrames(updated);const target=Math.max(0,Math.min(updated.length-1,next));setFrameIndex(target);await restore(updated[target]);history.current=[updated[target]];redoStack.current=[];setVersion(v=>v+1);};
 const addFrame=async(copy=false)=>{if(frames.length>=12)return alert('最多制作 12 帧');const shot=canvasRef.current.toDataURL('image/png');const updated=frames.map((v,i)=>i===frameIndex?shot:v);const next=copy?shot:await new Promise(resolve=>{const c=document.createElement('canvas');c.width=1024;c.height=1024;resolve(c.toDataURL('image/png'));});updated.splice(frameIndex+1,0,next);setFrames(updated);setFrameIndex(frameIndex+1);await restore(next);history.current=[next];redoStack.current=[];};
 const removeFrame=async()=>{if(frames.length<=1)return alert('至少保留一帧');const updated=frames.filter((_,i)=>i!==frameIndex);const target=Math.min(frameIndex,updated.length-1);setFrames(updated);setFrameIndex(target);await restore(updated[target]);history.current=[updated[target]];redoStack.current=[];};
 useEffect(()=>{if(isAvatar||!playing)return;const timer=setInterval(()=>{const next=(frameIndex+1)%Math.max(1,frames.length);changeFrame(next);},1000/fps);return()=>clearInterval(timer);},[playing,frameIndex,frames,fps,isAvatar]);
 const button={appearance:'none',border:'1px solid rgba(148,163,184,.34)',borderRadius:999,background:'rgba(255,255,255,.76)',color:'#263449',padding:'7px 10px',fontSize:12,fontWeight:650,whiteSpace:'nowrap',boxShadow:'0 3px 12px rgba(35,55,80,.08)',opacity:1,filter:'none',backdropFilter:'blur(16px)',WebkitBackdropFilter:'blur(16px)'};
 const active={...button,color:'#174EA6',borderColor:'#75A7EE',background:'rgba(219,234,254,.94)',boxShadow:'0 0 0 2px rgba(96,165,250,.18)'};
 const small={...button,width:32,height:30,padding:0,fontSize:18,borderRadius:999};
 const label={fontSize:12,color:'#334155',fontWeight:700,whiteSpace:'nowrap'};
 const panel={flexShrink:0,display:'flex',flexDirection:'column',gap:7,padding:'8px 10px calc(8px + env(safe-area-inset-bottom))',background:'rgba(248,250,252,.92)',borderTop:'1px solid rgba(148,163,184,.25)',opacity:1,filter:'none',backdropFilter:'blur(22px)',WebkitBackdropFilter:'blur(22px)',position:'relative',zIndex:2,maxHeight:'38dvh',overflowY:'auto'};
 return createPortal(<div role="dialog" aria-modal="true" aria-label={isAvatar?'头像绘画工作室':'表情包绘画工作室'} style={{position:'fixed',inset:0,zIndex:10060,width:'100vw',height:'100dvh',minHeight:'100%',display:'flex',flexDirection:'column',overflow:'hidden',boxSizing:'border-box',background:'#F1F4F8',color:'#172033',paddingTop:'env(safe-area-inset-top)',paddingBottom:'env(safe-area-inset-bottom)',isolation:'isolate'}}>
  <header style={{height:55,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,padding:'0 12px',background:'#F8FAFC',borderBottom:'1px solid #D8E0EA'}}>
   <button type="button" onClick={onClose} style={button}>‹ 返回</button><div style={{textAlign:'center',minWidth:0}}><strong style={{fontSize:15,display:'block'}}>{isAvatar?'头像绘画工作室':'表情包绘画工作室'}</strong><span style={{fontSize:10,color:'#64748B'}}>透明画布 · 1024 × 1024 · 共用画板</span></div>
   <button type="button" disabled={busy} onClick={save} style={{...button,background:'#2563EB',color:'#FFFFFF',borderColor:'#2563EB'}}>{busy?'保存中…':isAvatar?'保存头像':'保存表情'}</button>
  </header>
  <div style={{height:48,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',gap:7,padding:'0 8px',background:'#FFFFFF',borderBottom:'1px solid #E1E7EF',overflowX:'auto'}}>
   <button type="button" disabled={history.current.length<2} onClick={undo} style={{...small,opacity:history.current.length<2?.4:1}}>↶</button><button type="button" disabled={!redoStack.current.length} onClick={redo} style={{...small,opacity:!redoStack.current.length?.4:1}}>↷</button><span style={{width:1,height:24,background:'#D9E1EB'}}/>
   <button type="button" onClick={()=>setTool('pen')} style={tool==='pen'?active:button}><AppIcon name="Pencil" size={15}/> 画笔</button><button type="button" onClick={()=>setTool('eraser')} style={tool==='eraser'?active:button}><AppIcon name="Eraser" size={15}/> 橡皮</button><button type="button" onClick={()=>setTool('fill')} style={tool==='fill'?active:button}><AppIcon name="PaintBucket" size={15}/> 填充</button><button type="button" onClick={()=>setTool('eyedropper')} style={tool==='eyedropper'?active:button}>滴管取色</button><button type="button" onClick={()=>setTool('line')} style={tool==='line'?active:button}><AppIcon name="Minus" size={15}/> 直线</button><button type="button" onClick={()=>setTool('rect')} style={tool==='rect'?active:button}><AppIcon name="Square" size={15}/> 矩形</button><button type="button" onClick={()=>setTool('ellipse')} style={tool==='ellipse'?active:button}><AppIcon name="Circle" size={15}/> 圆形</button><button type="button" onClick={()=>setTool('hand')} style={tool==='hand'?active:button}><AppIcon name="Hand" size={15}/> 移动画布</button><button type="button" onClick={clear} style={button}>清空</button>
  </div>
  <main style={{flex:1,minHeight:0,display:'flex',flexDirection:'column',background:'#DDE4ED',overflow:'hidden'}}>
   <div style={{height:40,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',gap:10,color:'#263449',background:'#F8FAFC'}}>
    <button type="button" onClick={()=>setZoom(z=>Math.max(.5,z-(z>=3?.5:.25)))} style={small}>−</button><b style={{minWidth:58,textAlign:'center',fontSize:12}}>{Math.round(zoom*100)}%</b><button type="button" onClick={()=>setZoom(z=>Math.min(MAX_ZOOM,z+(z>=3?.5:.25)))} style={small}>＋</button><button type="button" onClick={()=>{setZoom(1);setPan({x:0,y:0});}} style={button}>适应屏幕</button><span style={{fontSize:10,color:'#64748B'}}>上限 2500%</span>
   </div>
   {!isAvatar&&<div style={{flexShrink:0,display:'flex',alignItems:'center',gap:6,padding:'6px 10px',overflowX:'auto',background:'#EEF3FA',borderBottom:'1px solid #D8E0EA'}}>
    <button type="button" onClick={()=>changeFrame(frameIndex-1)} disabled={frameIndex===0} style={small}>‹</button><strong style={{fontSize:11,whiteSpace:'nowrap'}}>帧 {frameIndex+1}/{frames.length}</strong><button type="button" onClick={()=>changeFrame(frameIndex+1)} disabled={frameIndex===frames.length-1} style={small}>›</button>
    <button type="button" onClick={()=>addFrame(false)} style={button}><AppIcon name="Plus" size={15}/> 新帧</button><button type="button" onClick={()=>addFrame(true)} style={button}>复制帧</button><button type="button" onClick={removeFrame} disabled={frames.length<=1} style={button}>删帧</button><button type="button" onClick={()=>setPlaying(v=>!v)} style={playing?active:button}>{playing?'暂停':<><AppIcon name="Play" size={15}/> 预览</>}</button>
    <label style={{fontSize:11,whiteSpace:'nowrap'}}>FPS <input aria-label="动画帧率" type="range" min="2" max="16" value={fps} onChange={e=>setFps(Number(e.target.value))}/>{fps}</label>
   </div>}
   <div style={{flex:1,minHeight:0,overflow:'auto',position:'relative',display:'flex',alignItems:'center',justifyContent:'center',padding:12,overscrollBehavior:'contain',background:'#E5EAF1'}}>
    <div style={{width:'min(92vw, 58dvh)',aspectRatio:'1',flexShrink:0,position:'relative',transform:'translate('+pan.x+'px,'+pan.y+'px) scale('+zoom+')',transformOrigin:'center center',backgroundColor:'#FFFFFF',backgroundImage:'linear-gradient(45deg,#D8DEE8 25%,transparent 25%),linear-gradient(-45deg,#D8DEE8 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#D8DEE8 75%),linear-gradient(-45deg,transparent 75%,#D8DEE8 75%)',backgroundSize:'24px 24px',backgroundPosition:'0 0,0 12px,12px -12px,-12px 0',boxShadow:'0 8px 28px rgba(15,23,42,.18)',border:'1px solid #BCC8D7'}}>
     <canvas ref={canvasRef} width={1024} height={1024} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} style={{width:'100%',height:'100%',display:'block',touchAction:'none',cursor:tool==='eraser'?'cell':tool==='hand'?'grab':'crosshair'}}/>
    </div>
   </div>
  </main>
  <footer style={{flexShrink:0,display:'flex',flexDirection:'column',gap:6,padding:'6px 10px calc(6px + env(safe-area-inset-bottom))',background:'rgba(248,250,252,.96)',borderTop:'1px solid #D8E0EA',backdropFilter:'blur(22px)',WebkitBackdropFilter:'blur(22px)',maxHeight:'27dvh',overflowY:'auto',position:'relative',zIndex:2}}>
   <div style={{display:'flex',alignItems:'center',gap:7,minHeight:32}}>
    <span style={{fontSize:11,color:'#475569',fontWeight:800,whiteSpace:'nowrap'}}>画笔颜色</span>
    <span aria-label={'当前颜色 '+color} style={{width:27,height:27,flexShrink:0,borderRadius:9,backgroundColor:color,border:'2px solid #fff',boxShadow:'0 0 0 1.5px #2563EB'}}/>
    <strong style={{fontSize:11,fontFamily:'ui-monospace,monospace',color:'#334155',flex:1}}>{color.toUpperCase()}</strong>
    <button type="button" aria-expanded={paletteOpen} onClick={()=>setPaletteOpen(v=>!v)} style={{border:'1px solid #B8C7DA',borderRadius:999,padding:'6px 11px',background:paletteOpen?'#DBEAFE':'rgba(255,255,255,.88)',color:'#1E40AF',fontSize:11,fontWeight:800,whiteSpace:'nowrap'}}>{paletteOpen?'收起色板':'预设颜色 · 24色'}</button>
    <label title="自定义颜色" style={{display:'inline-flex',alignItems:'center',gap:4,padding:'6px 10px',borderRadius:999,border:'1px solid #CBD5E1',background:'#fff',fontSize:11,fontWeight:750,color:'#334155',position:'relative',overflow:'hidden',whiteSpace:'nowrap'}}>自定义<input aria-label="自定义画笔颜色" type="color" value={color} onChange={e=>{setColor(e.target.value);setTool('pen');}} style={{position:'absolute',inset:0,width:'100%',height:'100%',opacity:0,cursor:'pointer'}}/></label>
   </div>
   {paletteOpen&&<div role="group" aria-label="预设颜色" style={{position:'fixed',left:10,right:10,bottom:'calc(29dvh + env(safe-area-inset-bottom))',zIndex:30,padding:10,borderRadius:18,border:'1px solid rgba(255,255,255,.86)',background:'rgba(248,250,252,.97)',boxShadow:'0 16px 42px rgba(15,23,42,.22)',backdropFilter:'blur(24px)',WebkitBackdropFilter:'blur(24px)'}}>
    <div style={{display:'flex',gap:6,marginBottom:10}}>
     {COLOR_GROUPS.map(group=><button key={group.id} type="button" onClick={()=>setPaletteGroup(group.id)} style={{flex:1,minWidth:0,border:'1px solid '+(paletteGroup===group.id?'#60A5FA':'#CBD5E1'),borderRadius:999,padding:'6px 4px',background:paletteGroup===group.id?'#DBEAFE':'rgba(255,255,255,.8)',color:paletteGroup===group.id?'#1D4ED8':'#475569',fontSize:11,fontWeight:800}}>{group.label}</button>)}
    </div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(6,minmax(0,1fr))',gap:9,justifyItems:'center'}}>
     {(COLOR_GROUPS.find(group=>group.id===paletteGroup)||COLOR_GROUPS[0]).colors.map(c=><button key={c} type="button" onClick={()=>{setColor(c);setTool('pen');setPaletteOpen(false);}} aria-label={'选择颜色 '+c} title={c} style={{appearance:'none',width:31,height:31,minWidth:31,padding:0,borderRadius:'50%',backgroundColor:c,border:color===c?'3px solid #fff':'1px solid rgba(51,65,85,.32)',boxShadow:color===c?'0 0 0 2px #2563EB':'inset 0 0 0 1px rgba(255,255,255,.2)'}}/>)}
    </div>
   </div>}
   <div style={{display:'flex',alignItems:'center',gap:6,overflowX:'auto',paddingBottom:2}}><span style={{fontSize:11,color:'#475569',fontWeight:800,whiteSpace:'nowrap'}}>笔刷</span>{[['pen','圆头'],['pencil','铅笔'],['marker','马克笔'],['highlighter','荧光笔'],['soft','柔边'],['airbrush','喷枪']].map(([id,t])=><button key={id} type="button" onClick={()=>{setBrush(id);setTool('pen');}} style={brush===id?active:button}>{t}</button>)}</div>
   <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10,alignItems:'center'}}><label style={{display:'flex',alignItems:'center',gap:6,fontSize:11,color:'#334155',fontWeight:750,whiteSpace:'nowrap'}}>粗细 <input aria-label="笔刷粗细" type="range" min="2" max="80" value={width} onChange={e=>setWidth(Number(e.target.value))} style={{flex:1,minWidth:0,accentColor:'#2563EB'}}/><b style={{width:22,textAlign:'right'}}>{width}</b></label><label style={{display:'flex',alignItems:'center',gap:6,fontSize:11,color:'#334155',fontWeight:750,whiteSpace:'nowrap'}}>不透明度 <input aria-label="笔刷透明度" type="range" min="0" max="100" value={opacity} onChange={e=>setOpacity(Number(e.target.value))} style={{flex:1,minWidth:0,accentColor:'#2563EB'}}/><b style={{width:30,textAlign:'right'}}>{opacity}%</b></label></div>
   {!isAvatar&&<input value={name} onChange={e=>setName(e.target.value)} maxLength={30} placeholder="给原创表情命名…" style={{width:'100%',height:32,boxSizing:'border-box',borderRadius:10,border:'1px solid #C9D4E2',background:'#FFFFFF',color:'#172033',padding:'0 11px',outline:'none',fontSize:12}}/>}<div style={{fontSize:10,color:'#64748B',textAlign:'center'}}>双指捏合缩放 / 双指平移 · 单指绘画 · 表情支持逐帧动画（最多 12 帧）</div>
  </footer>
 </div>,document.body);
}