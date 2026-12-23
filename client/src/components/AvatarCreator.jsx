import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';

const COLORS = ['#111827','#FFFFFF','#EF4444','#F97316','#FACC15','#22C55E','#06B6D4','#3B82F6','#8B5CF6','#EC4899','#A16207','#64748B'];

export default function AvatarCreator({ onClose, onSaved }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const panning = useRef(false);
  const panStart = useRef(null);
  const activePointers = useRef(new Map());
  const pinchStart = useRef(null);
  const [pan, setPan] = useState({x:0,y:0});
  const [brush, setBrush] = useState('pen');
  const history = useRef([]);
  const redoStack = useRef([]);
  const [color, setColor] = useState('#111827');
  const [width, setWidth] = useState(16);
  const [tool, setTool] = useState('pen');
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('camera-open');
    window.__appBusy = (window.__appBusy || 0) + 1;
    const canvas = canvasRef.current;
    if (canvas) history.current = [canvas.toDataURL('image/png')];
    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.classList.remove('camera-open');
      window.__appBusy = Math.max(0, (window.__appBusy || 1) - 1);
    };
  }, []);

  const point = (event) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * canvas.width / rect.width,
      y: (event.clientY - rect.top) * canvas.height / rect.height,
    };
  };

  const remember = () => {
    history.current.push(canvasRef.current.toDataURL('image/png'));
    if (history.current.length > 40) history.current.shift();
    redoStack.current = [];
    setHistoryVersion((v) => v + 1);
  };

  const start = (event) => {
    if (busy) return;
    activePointers.current.set(event.pointerId, {x:event.clientX,y:event.clientY});
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (activePointers.current.size === 2) {
      drawing.current = false;
      panning.current = false;
      const pts = [...activePointers.current.values()];
      const dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
      pinchStart.current = {distance:Math.hypot(dx,dy), zoom, pan:{...pan}, center:{x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2}};
      return;
    }
    if (event.button === 1 || event.altKey || tool === 'hand') { panning.current = true; panStart.current = {x:event.clientX-pan.x,y:event.clientY-pan.y}; return; }
    const canvas = canvasRef.current;
    canvas.setPointerCapture?.(event.pointerId);
    const p = point(event);
    const ctx = canvas.getContext('2d');
    drawing.current = true;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.globalAlpha = brush === 'marker' ? .45 : brush === 'highlighter' ? .22 : 1;
    ctx.shadowBlur = brush === 'soft' || brush === 'airbrush' ? width * 1.5 : 0;
    ctx.shadowColor = color;
    if (brush === 'pencil') ctx.lineWidth = width * .55;
    if (brush === 'airbrush') ctx.lineWidth = width * 2.2;
    ctx.lineTo(p.x + 0.1, p.y + 0.1);
    ctx.stroke();
  };

  const move = (event) => {
    if (activePointers.current.has(event.pointerId)) activePointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if (pinchStart.current && activePointers.current.size >= 2) {
      const pts=[...activePointers.current.values()];
      const dx=pts[0].x-pts[1].x, dy=pts[0].y-pts[1].y;
      const distance=Math.hypot(dx,dy);
      const center={x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2};
      setZoom(Math.max(.5,Math.min(3,pinchStart.current.zoom*distance/Math.max(1,pinchStart.current.distance))));
      setPan({x:pinchStart.current.pan.x+center.x-pinchStart.current.center.x,y:pinchStart.current.pan.y+center.y-pinchStart.current.center.y});
      return;
    }
    if (panning.current) { setPan({x:event.clientX-panStart.current.x,y:event.clientY-panStart.current.y}); return; }
    if (!drawing.current) return;
    const p = point(event);
    const ctx = canvasRef.current.getContext('2d');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  };

  const stop = (event) => {
    if (event?.pointerId != null) activePointers.current.delete(event.pointerId);
    if (pinchStart.current) {
      pinchStart.current = null;
      panning.current = false;
      drawing.current = false;
      if (activePointers.current.size === 1) activePointers.current.clear();
      return;
    }
    if (panning.current) { panning.current=false; panStart.current=null; return; }
    if (!drawing.current) return;
    drawing.current = false;
    remember();
  };

  const restore = (dataUrl) => new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve();
    };
    image.src = dataUrl;
  });

  const undo = async () => {
    if (history.current.length < 2) return;
    redoStack.current.push(history.current.pop());
    await restore(history.current[history.current.length - 1]);
    setHistoryVersion((v) => v + 1);
  };

  const redo = async () => {
    if (!redoStack.current.length) return;
    const next = redoStack.current.pop();
    history.current.push(next);
    await restore(next);
    setHistoryVersion((v) => v + 1);
  };

  const clear = () => {
    const canvas = canvasRef.current;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    remember();
  };

  const save = async () => {
    setBusy(true);
    try {
      const result = await api.createAvatarFromCanvas(canvasRef.current.toDataURL('image/png'));
      onSaved?.(result.url);
      onClose?.();
    } catch (e) {
      alert(e.message || '头像保存失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  const disabledUndo = historyVersion >= 0 && history.current.length < 2;
  const disabledRedo = redoStack.current.length === 0;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="头像绘画工作室" style={{
      position:'fixed',inset:0,zIndex:10060,width:'100vw',height:'100dvh',minHeight:'100%',
      display:'flex',flexDirection:'column',overflow:'hidden',boxSizing:'border-box',
      background:'#F2F4F8',color:'#182230',paddingTop:'env(safe-area-inset-top)',
      paddingBottom:'env(safe-area-inset-bottom)',
    }}>
      <header style={{height:56,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,padding:'0 14px',background:'#FFFFFF',borderBottom:'1px solid #DDE2EA',boxShadow:'0 2px 8px rgba(20,35,55,.06)'}}>
        <button type="button" onClick={onClose} style={headerButton}>‹ 返回</button>
        <div style={{textAlign:'center',minWidth:0}}>
          <strong style={{fontSize:15,display:'block',color:'#172033'}}>头像绘画工作室</strong>
          <span style={{fontSize:10,color:'#64748B'}}>透明画布 · 1024 × 1024</span>
        </div>
        <button type="button" disabled={busy} onClick={save} style={{...headerButton,background:'#2563EB',borderColor:'#2563EB',color:'#fff',fontWeight:700,padding:'8px 15px'}}>{busy?'保存中…':'保存头像'}</button>
      </header>

      <div style={{height:50,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',gap:8,padding:'0 9px',background:'#FFFFFF',borderBottom:'1px solid #E1E6EE'}}>
        <button type="button" disabled={disabledUndo} onClick={undo} style={iconButton(disabledUndo)} title="撤销">↶</button>
        <button type="button" disabled={disabledRedo} onClick={redo} style={iconButton(disabledRedo)} title="重做">↷</button>
        <span style={separator}/>
        <button type="button" onClick={()=>setTool('pen')} style={toolButton(tool==='pen')}>✎ 画笔</button>
        <button type="button" onClick={()=>setTool('eraser')} style={toolButton(tool==='eraser')}>▱ 橡皮</button>
        <button type="button" onClick={()=>setTool('hand')} style={toolButton(tool==='hand')}>✋ 移动画布</button>
        <button type="button" onClick={clear} style={plainButton}>清空</button>
      </div>

      <main style={{flex:1,minHeight:0,display:'flex',flexDirection:'column',background:'#E8ECF2',overflow:'hidden'}}>
        <div style={{height:38,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',gap:14,color:'#334155',fontSize:12}}>
          <button type="button" onClick={()=>setZoom((v)=>Math.max(.5,Number((v-.25).toFixed(2))))} style={zoomButton}>−</button>
          <span style={{minWidth:48,textAlign:'center',fontVariantNumeric:'tabular-nums'}}>{Math.round(zoom*100)}%</span>
          <button type="button" onClick={()=>setZoom((v)=>Math.min(3,Number((v+.25).toFixed(2))))} style={zoomButton}>＋</button>
          <button type="button" onClick={()=>setZoom(1)} style={plainButton}>适应屏幕</button>
        </div>
        <div style={{flex:1,minHeight:0,overflow:'auto',padding:12,display:'flex',alignItems:'flex-start',justifyContent:'center',overscrollBehavior:'contain'}}>
          <div style={{width:`${zoom*100}%`,minWidth:zoom>1?'100%':0,maxWidth:'none',aspectRatio:'1',flexShrink:0,transform:`translate(${pan.x}px,${pan.y}px)`,backgroundColor:'#fff',backgroundImage:'linear-gradient(45deg,#E5E7EB 25%,transparent 25%),linear-gradient(-45deg,#E5E7EB 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#E5E7EB 75%),linear-gradient(-45deg,transparent 75%,#E5E7EB 75%)',backgroundSize:'24px 24px',backgroundPosition:'0 0,0 12px,12px -12px,-12px 0',boxShadow:'0 5px 24px rgba(15,23,42,.16)',border:'1px solid #CBD5E1'}}>
            <canvas ref={canvasRef} width={1024} height={1024} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} style={{width:'100%',height:'100%',display:'block',touchAction:'none',cursor:tool==='eraser'?'cell':'crosshair'}}/>
          </div>
        </div>
      </main>

      <footer style={{flexShrink:0,background:'#FFFFFF',borderTop:'1px solid #DDE2EA',padding:'9px 13px calc(10px + env(safe-area-inset-bottom))',display:'flex',flexDirection:'column',gap:9,boxShadow:'0 -3px 12px rgba(20,35,55,.05)'}}>
        <div style={{display:'flex',alignItems:'center',gap:9}}>
          <span style={labelStyle}>颜色</span><span aria-label={'当前颜色 '+color} style={{width:30,height:30,flexShrink:0,borderRadius:8,background:color,border:'2px solid #334155',boxShadow:'0 0 0 2px #fff'}} />
          <div style={{display:'flex',alignItems:'center',gap:7,flex:1,overflowX:'auto'}}>
            {COLORS.map((c)=><button key={c} type="button" onClick={()=>{setColor(c);setTool('pen');}} aria-label={c} style={{width:25,height:25,flexShrink:0,borderRadius:'50%',background:c,border:color===c?'3px solid #2563EB':'1px solid #AAB4C2',boxShadow:color===c?'0 0 0 2px #BFDBFE':'none'}}/>)}
          </div>
          <label title="自定义颜色" style={{width:29,height:29,borderRadius:8,overflow:'hidden',border:'1px solid #AAB4C2',position:'relative',flexShrink:0,background:'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)'}}>
            <input type="color" value={color} onChange={(e)=>{setColor(e.target.value);setTool('pen');}} style={{position:'absolute',inset:0,width:'100%',height:'100%',opacity:0}}/>
          </label>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:6,overflowX:'auto'}}>{[['pen','圆头'],['pencil','铅笔'],['marker','马克笔'],['highlighter','荧光笔'],['soft','柔边'],['airbrush','喷枪']].map(([id,label])=><button key={id} type="button" onClick={()=>{setBrush(id);setTool('pen');}} style={toolButton(brush===id)}>{label}</button>)}</div>
        <div style={{display:'flex',alignItems:'center',gap:10}}>
          <span style={labelStyle}>笔刷粗细</span>
          <input type="range" min="2" max="80" value={width} onChange={(e)=>setWidth(Number(e.target.value))} style={{flex:1,accentColor:'#2563EB'}}/>
          <span style={{fontSize:12,color:'#334155',width:27,textAlign:'right'}}>{width}</span>
        </div>
        <div style={{fontSize:11,color:'#64748B',textAlign:'center'}}>支持双指捏合缩放并双指平移；单指选择「移动画布」后拖动，透明区域保存为透明背景</div>
      </footer>
    </div>,
    document.body
  );
}

const headerButton={border:'1px solid #D5DCE6',borderRadius:10,background:'#F8FAFC',color:'#263449',padding:'8px 11px',fontSize:13,whiteSpace:'nowrap'};
const plainButton={border:'1px solid #D5DCE6',borderRadius:9,background:'#F8FAFC',color:'#334155',padding:'7px 10px',fontSize:12,whiteSpace:'nowrap'};
const zoomButton={width:30,height:28,border:'1px solid #CBD5E1',borderRadius:8,background:'#FFFFFF',color:'#1E293B',fontSize:18,lineHeight:1};
const labelStyle={fontSize:12,color:'#334155',whiteSpace:'nowrap',fontWeight:600};
const separator={height:23,width:1,background:'#D9E0E9',margin:'0 2px'};
const iconButton=(disabled)=>({width:36,height:34,border:'1px solid #D5DCE6',borderRadius:9,background:'#F8FAFC',color:'#243247',fontSize:21,opacity:disabled?.4:1});
const toolButton=(active)=>({border:'1px solid '+(active?'#2563EB':'#D5DCE6'),borderRadius:9,background:active?'#EAF2FF':'#F8FAFC',color:active?'#1D4ED8':'#334155',padding:'7px 10px',fontSize:12,whiteSpace:'nowrap',fontWeight:active?700:500});
