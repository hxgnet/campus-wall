import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
const COLORS=['#111827','#FFFFFF','#EF4444','#F97316','#FACC15','#22C55E','#06B6D4','#3B82F6','#8B5CF6','#EC4899','#A16207','#64748B'];
const MAX_ZOOM=25;
export default function CanvasEditor({mode='avatar',onClose,onSaved}){
 const isAvatar=mode==='avatar', canvasRef=useRef(null), drawing=useRef(false), panning=useRef(false), panStart=useRef(null), pointers=useRef(new Map()), pinch=useRef(null), history=useRef([]), redoStack=useRef([]);
 const [pan,setPan]=useState({x:0,y:0}),[zoom,setZoom]=useState(1),[brush,setBrush]=useState('pen'),[color,setColor]=useState('#2563EB'),[width,setWidth]=useState(16),[opacity,setOpacity]=useState(100),[tool,setTool]=useState('pen'),[name,setName]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState(0);
 useEffect(()=>{const old=document.body.style.overflow;document.body.style.overflow='hidden';document.body.classList.add('camera-open');window.__appBusy=(window.__appBusy||0)+1;const c=canvasRef.current;if(c)history.current=[c.toDataURL('image/png')];return()=>{document.body.style.overflow=old;document.body.classList.remove('camera-open');window.__appBusy=Math.max(0,(window.__appBusy||1)-1);};},[]);
 const point=e=>{const c=canvasRef.current,r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/Math.max(1,r.width),y:(e.clientY-r.top)*c.height/Math.max(1,r.height)};};
 const remember=()=>{const c=canvasRef.current;if(!c)return;history.current.push(c.toDataURL('image/png'));if(history.current.length>40)history.current.shift();redoStack.current=[];setVersion(v=>v+1);};
 const restore=data=>new Promise(resolve=>{const im=new Image();im.onload=()=>{const c=canvasRef.current;if(c){const x=c.getContext('2d');x.clearRect(0,0,c.width,c.height);x.globalCompositeOperation='source-over';x.globalAlpha=1;x.shadowBlur=0;x.drawImage(im,0,0,c.width,c.height);}resolve();};im.onerror=resolve;im.src=data;});
 const start=e=>{if(busy)return;e.preventDefault();e.currentTarget.setPointerCapture?.(e.pointerId);pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.current.size>=2){if(drawing.current&&history.current.length)restore(history.current[history.current.length-1]);drawing.current=false;panning.current=false;const p=[...pointers.current.values()].slice(0,2),dx=p[0].x-p[1].x,dy=p[0].y-p[1].y;pinch.current={distance:Math.max(1,Math.hypot(dx,dy)),zoom,pan:{...pan},center:{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2}};return;}
  if(e.button===1||e.altKey||tool==='hand'){panning.current=true;panStart.current={x:e.clientX-pan.x,y:e.clientY-pan.y};return;}
  const c=canvasRef.current,p=point(e),x=c.getContext('2d');drawing.current=true;x.beginPath();x.moveTo(p.x,p.y);x.lineCap='round';x.lineJoin='round';x.globalCompositeOperation=tool==='eraser'?'destination-out':'source-over';x.strokeStyle=color;x.lineWidth=brush==='pencil'?width*.55:brush==='airbrush'?width*2:width;x.globalAlpha=tool==='eraser'?1:(opacity/100)*(brush==='marker'?.45:brush==='highlighter'?.22:1);x.shadowBlur=brush==='soft'||brush==='airbrush'?width*1.5:0;x.shadowColor=color;x.lineTo(p.x+.1,p.y+.1);x.stroke();x.globalAlpha=1;x.shadowBlur=0;
 };
 const move=e=>{if(pointers.current.has(e.pointerId))pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pinch.current&&pointers.current.size>=2){const p=[...pointers.current.values()].slice(0,2),dx=p[0].x-p[1].x,dy=p[0].y-p[1].y,d=Math.hypot(dx,dy),cx=(p[0].x+p[1].x)/2,cy=(p[0].y+p[1].y)/2;setZoom(Math.max(.5,Math.min(MAX_ZOOM,pinch.current.zoom*d/Math.max(1,pinch.current.distance))));setPan({x:pinch.current.pan.x+cx-pinch.current.center.x,y:pinch.current.pan.y+cy-pinch.current.center.y});return;}
  if(panning.current&&panStart.current){setPan({x:e.clientX-panStart.current.x,y:e.clientY-panStart.current.y});return;}if(!drawing.current)return;
  const p=point(e),x=canvasRef.current.getContext('2d');x.lineCap='round';x.lineJoin='round';x.globalCompositeOperation=tool==='eraser'?'destination-out':'source-over';x.strokeStyle=color;x.lineWidth=brush==='pencil'?width*.55:brush==='airbrush'?width*2:width;x.globalAlpha=tool==='eraser'?1:(opacity/100)*(brush==='marker'?.45:brush==='highlighter'?.22:1);x.shadowBlur=brush==='soft'||brush==='airbrush'?width*1.5:0;x.shadowColor=color;x.lineTo(p.x,p.y);x.stroke();x.globalAlpha=1;x.shadowBlur=0;
 };
 const stop=e=>{if(e?.pointerId!=null)pointers.current.delete(e.pointerId);if(pinch.current){pinch.current=null;panning.current=false;drawing.current=false;pointers.current.clear();return;}if(panning.current){panning.current=false;panStart.current=null;pointers.current.clear();return;}pointers.current.clear();if(!drawing.current)return;drawing.current=false;remember();};
 const undo=async()=>{if(history.current.length<2)return;redoStack.current.push(history.current.pop());await restore(history.current[history.current.length-1]);setVersion(v=>v+1);};
 const redo=async()=>{if(!redoStack.current.length)return;const next=redoStack.current.pop();history.current.push(next);await restore(next);setVersion(v=>v+1);};
 const clear=()=>{canvasRef.current.getContext('2d').clearRect(0,0,1024,1024);remember();};
 const save=async()=>{if(!isAvatar&&!name.trim())return alert('请先填写表情包名称');setBusy(true);try{const data=canvasRef.current.toDataURL('image/png');const r=isAvatar?await api.createAvatarFromCanvas(data,name.trim()||'原创头像'):await api.createStickerFromCanvas(name.trim(),data);onSaved?.(r.url||r);onClose?.();}catch(e){alert(e.message||(isAvatar?'头像保存失败':'表情包保存失败'));}finally{setBusy(false);}};
 const button={appearance:'none',border:'1px solid #C7D2E0',borderRadius:14,background:'#FFFFFF',color:'#27364A',padding:'8px 11px',fontSize:12,fontWeight:650,whiteSpace:'nowrap',boxShadow:'0 2px 5px rgba(35,55,80,.08)',opacity:1,filter:'none',backdropFilter:'none'};
 const active={...button,color:'#174EA6',borderColor:'#75A7EE',background:'#E8F1FF'};
 const small={...button,width:32,height:30,padding:0,fontSize:18,borderRadius:12};
 const label={fontSize:12,color:'#334155',fontWeight:700,whiteSpace:'nowrap'};
 const panel={flexShrink:0,display:'flex',flexDirection:'column',gap:8,padding:'8px 12px',background:'#FFFFFF',borderTop:'1px solid #D9E1EB',opacity:1,filter:'none',backdropFilter:'none',WebkitBackdropFilter:'none',position:'relative',zIndex:2};
 return createPortal(<div role="dialog" aria-modal="true" aria-label={isAvatar?'头像绘画工作室':'表情包绘画工作室'} style={{position:'fixed',inset:0,zIndex:10060,width:'100vw',height:'100dvh',minHeight:'100%',display:'flex',flexDirection:'column',overflow:'hidden',boxSizing:'border-box',background:'#F1F4F8',color:'#172033',paddingTop:'env(safe-area-inset-top)',paddingBottom:'env(safe-area-inset-bottom)',isolation:'isolate'}}>
  <header style={{height:55,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,padding:'0 12px',background:'#FFFFFF',borderBottom:'1px solid #D8E0EA'}}>
   <button type="button" onClick={onClose} style={button}>‹ 返回</button><div style={{textAlign:'center',minWidth:0}}><strong style={{fontSize:15,display:'block'}}>{isAvatar?'头像绘画工作室':'表情包绘画工作室'}</strong><span style={{fontSize:10,color:'#64748B'}}>透明画布 · 1024 × 1024 · 共用画板</span></div>
   <button type="button" disabled={busy} onClick={save} style={{...button,background:'#2563EB',color:'#FFFFFF',borderColor:'#2563EB'}}>{busy?'保存中…':isAvatar?'保存头像':'保存表情'}</button>
  </header>
  <div style={{height:48,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',gap:7,padding:'0 8px',background:'#FFFFFF',borderBottom:'1px solid #E1E7EF',overflowX:'auto'}}>
   <button type="button" disabled={history.current.length<2} onClick={undo} style={{...small,opacity:history.current.length<2?.4:1}}>↶</button><button type="button" disabled={!redoStack.current.length} onClick={redo} style={{...small,opacity:!redoStack.current.length?.4:1}}>↷</button><span style={{width:1,height:24,background:'#D9E1EB'}}/>
   <button type="button" onClick={()=>setTool('pen')} style={tool==='pen'?active:button}>✎ 画笔</button><button type="button" onClick={()=>setTool('eraser')} style={tool==='eraser'?active:button}>▱ 橡皮</button><button type="button" onClick={()=>setTool('hand')} style={tool==='hand'?active:button}>✋ 移动画布</button><button type="button" onClick={clear} style={button}>清空</button>
  </div>
  <main style={{flex:1,minHeight:0,display:'flex',flexDirection:'column',background:'#DDE4ED',overflow:'hidden'}}>
   <div style={{height:40,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',gap:10,color:'#263449',background:'#F8FAFC'}}>
    <button type="button" onClick={()=>setZoom(z=>Math.max(.5,z-(z>=3?.5:.25)))} style={small}>−</button><b style={{minWidth:58,textAlign:'center',fontSize:12}}>{Math.round(zoom*100)}%</b><button type="button" onClick={()=>setZoom(z=>Math.min(MAX_ZOOM,z+(z>=3?.5:.25)))} style={small}>＋</button><button type="button" onClick={()=>{setZoom(1);setPan({x:0,y:0});}} style={button}>适应屏幕</button><span style={{fontSize:10,color:'#64748B'}}>上限 2500%</span>
   </div>
   <div style={{flex:1,minHeight:0,overflow:'auto',position:'relative',display:'flex',alignItems:'center',justifyContent:'center',padding:12,overscrollBehavior:'contain',background:'#E5EAF1'}}>
    <div style={{width:'min(92vw, 58dvh)',aspectRatio:'1',flexShrink:0,position:'relative',transform:'translate('+pan.x+'px,'+pan.y+'px) scale('+zoom+')',transformOrigin:'center center',backgroundColor:'#FFFFFF',backgroundImage:'linear-gradient(45deg,#D8DEE8 25%,transparent 25%),linear-gradient(-45deg,#D8DEE8 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#D8DEE8 75%),linear-gradient(-45deg,transparent 75%,#D8DEE8 75%)',backgroundSize:'24px 24px',backgroundPosition:'0 0,0 12px,12px -12px,-12px 0',boxShadow:'0 8px 28px rgba(15,23,42,.18)',border:'1px solid #BCC8D7'}}>
     <canvas ref={canvasRef} width={1024} height={1024} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} style={{width:'100%',height:'100%',display:'block',touchAction:'none',cursor:tool==='eraser'?'cell':tool==='hand'?'grab':'crosshair'}}/>
    </div>
   </div>
  </main>
  <footer style={panel}>
   <div style={{display:'flex',alignItems:'center',gap:9,minHeight:34}}>
    <span style={label}>颜色</span><span aria-label={'当前颜色 '+color} style={{width:42,height:30,flexShrink:0,borderRadius:9,backgroundColor:color,border:'2px solid #263449',boxShadow:'inset 0 0 0 1px rgba(255,255,255,.35),0 0 0 2px #FFFFFF',opacity:1,filter:'none',backdropFilter:'none'}}/>
    <div style={{display:'flex',alignItems:'center',gap:7,flex:1,overflowX:'auto',padding:'3px 2px',background:'#F8FAFC',borderRadius:10,isolation:'isolate'}}>
     {COLORS.map(c=><button key={c} type="button" onClick={()=>{setColor(c);setTool('pen');}} aria-label={c} style={{appearance:'none',width:27,height:27,minWidth:27,flexShrink:0,padding:0,borderRadius:8,backgroundColor:c,opacity:1,filter:'none',backdropFilter:'none',WebkitBackdropFilter:'none',border:color===c?'3px solid #111827':'1px solid #64748B',boxShadow:color===c?'0 0 0 2px #BFDBFE':'inset 0 0 0 1px rgba(255,255,255,.22)'}}/>)}
    </div>
    <label title="自定义颜色" style={{width:30,height:30,borderRadius:9,overflow:'hidden',border:'1px solid #64748B',position:'relative',flexShrink:0,background:'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)'}}><input type="color" value={color} onChange={e=>{setColor(e.target.value);setTool('pen');}} style={{position:'absolute',inset:0,width:'100%',height:'100%',opacity:0,cursor:'pointer'}}/></label>
   </div>
   <div style={{display:'flex',alignItems:'center',gap:8}}><span style={label}>透明度</span><input aria-label="笔刷透明度" type="range" min="0" max="100" value={opacity} onChange={e=>setOpacity(Number(e.target.value))} style={{flex:1,accentColor:'#2563EB'}}/><strong style={{width:40,textAlign:'right',fontSize:12}}>{opacity}%</strong></div>
   <div style={{display:'flex',alignItems:'center',gap:6,overflowX:'auto'}}>{[['pen','圆头'],['pencil','铅笔'],['marker','马克笔'],['highlighter','荧光笔'],['soft','柔边'],['airbrush','喷枪']].map(([id,t])=><button key={id} type="button" onClick={()=>{setBrush(id);setTool('pen');}} style={brush===id?active:button}>{t}</button>)}</div>
   <div style={{display:'flex',alignItems:'center',gap:10}}><span style={label}>笔刷粗细</span><input aria-label="笔刷粗细" type="range" min="2" max="80" value={width} onChange={e=>setWidth(Number(e.target.value))} style={{flex:1,accentColor:'#2563EB'}}/><strong style={{width:25,textAlign:'right',fontSize:12}}>{width}</strong></div>
   {!isAvatar&&<input value={name} onChange={e=>setName(e.target.value)} maxLength={30} placeholder="给原创表情命名…" style={{width:'100%',height:36,boxSizing:'border-box',borderRadius:10,border:'1px solid #C9D4E2',background:'#FFFFFF',color:'#172033',padding:'0 11px',outline:'none',fontSize:13}}/>}
   <div style={{fontSize:10,color:'#64748B',textAlign:'center'}}>双指捏合缩放 / 双指平移 · 单指绘画 · 选择「移动画布」后单指拖动 · 透明背景</div>
  </footer>
 </div>,document.body);
}