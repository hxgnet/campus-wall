import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';

const COLORS = ['#111827', '#FFFFFF', '#EF4444', '#F97316', '#FACC15', '#22C55E', '#06B6D4', '#3B82F6', '#8B5CF6', '#EC4899', '#A16207', '#64748B'];

export default function StickerCanvas({ onClose, onSaved }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const panning = useRef(false);
  const panStart = useRef(null);
  const activePointers = useRef(new Map());
  const pinchStart = useRef(null);
  const [pan,setPan] = useState({x:0,y:0});
  const [zoom,setZoom] = useState(1);
  const [brush,setBrush] = useState('pen');
  const history = useRef([]);
  const redoStack = useRef([]);
  const [color, setColor] = useState('#111827');
  const [size, setSize] = useState(12);
  const [tool, setTool] = useState('pen');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);

  useEffect(() => {
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('camera-open');
    window.__appBusy = (window.__appBusy || 0) + 1;
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      history.current = [canvas.toDataURL('image/png')];
    }
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.body.classList.remove('camera-open');
      window.__appBusy = Math.max(0, (window.__appBusy || 1) - 1);
    };
  }, []);

  const point = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * canvas.width / rect.width,
      y: (e.clientY - rect.top) * canvas.height / rect.height,
    };
  };

  const remember = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    history.current.push(canvas.toDataURL('image/png'));
    if (history.current.length > 40) history.current.shift();
    redoStack.current = [];
    setHistoryVersion((v) => v + 1);
  };

  const start = (e) => {
    if (busy) return;
    activePointers.current.set(e.pointerId, {x:e.clientX,y:e.clientY});
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (activePointers.current.size === 2) {
      drawing.current = false;
      panning.current = false;
      const pts = [...activePointers.current.values()];
      const dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
      pinchStart.current = {distance:Math.hypot(dx,dy), zoom, pan:{...pan}, center:{x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2}};
      return;
    }
    if (e.button === 1 || e.altKey || tool === 'hand') { panning.current=true; panStart.current={x:e.clientX-pan.x,y:e.clientY-pan.y}; return; }
    const canvas = canvasRef.current;
    canvas.setPointerCapture(e.pointerId);
    const p = point(e);
    const ctx = canvas.getContext('2d');
    drawing.current = true;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.lineTo(p.x + 0.1, p.y + 0.1);
    ctx.stroke();
    ctx.globalAlpha=1; ctx.shadowBlur=0;
  };

  const move = (e) => {
    if (activePointers.current.has(e.pointerId)) activePointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if (pinchStart.current && activePointers.current.size >= 2) {
      const pts=[...activePointers.current.values()];
      const dx=pts[0].x-pts[1].x, dy=pts[0].y-pts[1].y;
      const distance=Math.hypot(dx,dy);
      const center={x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2};
      setZoom(Math.max(.5,Math.min(3,pinchStart.current.zoom*distance/Math.max(1,pinchStart.current.distance))));
      setPan({x:pinchStart.current.pan.x+center.x-pinchStart.current.center.x,y:pinchStart.current.pan.y+center.y-pinchStart.current.center.y});
      return;
    }
    if (panning.current) { setPan({x:e.clientX-panStart.current.x,y:e.clientY-panStart.current.y}); return; }
    if (!drawing.current) return;
    const p = point(e);
    const ctx = canvasRef.current.getContext('2d');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color;
    ctx.lineWidth = brush==='pencil'?size*.55:brush==='airbrush'?size*2:size;
    ctx.globalAlpha = brush==='marker'?.45:brush==='highlighter'?.22:1;
    ctx.shadowBlur = brush==='soft'||brush==='airbrush'?size*1.5:0;
    ctx.shadowColor = color;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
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
    if (!name.trim()) {
      alert('请先填写表情包名称');
      return;
    }
    setBusy(true);
    try {
      const dataUrl = canvasRef.current.toDataURL('image/png');
      await api.createStickerFromCanvas(name.trim(), dataUrl);
      await onSaved();
      onClose();
    } catch (e) {
      alert(e.message || '保存失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  const disabledUndo = historyVersion >= 0 && history.current.length < 2;
  const disabledRedo = redoStack.current.length === 0;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="表情包绘画工作室" style={{
      position: 'fixed', inset: 0, zIndex: 10050, display: 'flex', flexDirection: 'column',
      width: '100vw', height: '100dvh', minHeight: '100%', overflow: 'hidden',
      background: '#101116', color: '#F8FAFC', paddingTop: 'env(safe-area-inset-top)',
      paddingBottom: 'env(safe-area-inset-bottom)', boxSizing: 'border-box',
    }}>
      <header style={{height:56, flexShrink:0, display:'flex', alignItems:'center', justifyContent:'space-between', gap:10, padding:'0 14px', borderBottom:'1px solid rgba(255,255,255,.1)', background:'rgba(25,27,35,.96)'}}>
        <button type="button" onClick={onClose} style={toolButton}>‹ <span style={{fontSize:13}}>返回</span></button>
        <div style={{textAlign:'center', minWidth:0}}>
          <strong style={{fontSize:15,display:'block'}}>绘画工作室</strong>
          <span style={{fontSize:10,color:'#9CA3AF'}}>原创表情 · 画布 1024 × 1024</span>
        </div>
        <button type="button" disabled={busy} onClick={save} style={{...toolButton,background:'#3978F6',borderColor:'#3978F6',color:'#fff',padding:'8px 15px',fontWeight:700}}>{busy?'保存中…':'保存'}</button>
      </header>

      <div style={{height:52,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',gap:9,padding:'0 10px',background:'#191B23',borderBottom:'1px solid rgba(255,255,255,.08)'}}>
        <button type="button" disabled={disabledUndo} onClick={undo} style={iconButton(disabledUndo)} title="撤销">↶</button>
        <button type="button" disabled={disabledRedo} onClick={redo} style={iconButton(disabledRedo)} title="重做">↷</button>
        <span style={{height:24,width:1,background:'rgba(255,255,255,.14)',margin:'0 4px'}} />
        <button type="button" onClick={()=>setTool('pen')} style={toolSelect(tool==='pen')}>✎ 画笔</button>
        <button type="button" onClick={()=>setTool('eraser')} style={toolSelect(tool==='eraser')}>▱ 橡皮</button>
        <button type="button" onClick={()=>setTool('hand')} style={toolSelect(tool==='hand')}>✋ 移动画布</button>
        <button type="button" onClick={clear} style={toolButton}>清空</button>
      </div>

      <main style={{flex:1,minHeight:0,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',padding:'8px',background:'#E8ECF2',overflow:'hidden'}}>
        <div style={{display:'flex',alignItems:'center',gap:12,height:36,flexShrink:0,color:'#263449'}}><button type="button" onClick={()=>setZoom(v=>Math.max(.5,v-.25))} style={lightButton}>−</button><b>{Math.round(zoom*100)}%</b><button type="button" onClick={()=>setZoom(v=>Math.min(3,v+.25))} style={lightButton}>＋</button><button type="button" onClick={()=>{setZoom(1);setPan({x:0,y:0});}} style={lightButton}>适应屏幕</button></div>
        <div style={{width:`${Math.min(100,zoom*100)}%`,maxHeight:'none',aspectRatio:'1',position:'relative',flexShrink:0,transform:`translate(${pan.x}px,${pan.y}px) scale(${zoom})`,boxShadow:'0 12px 40px rgba(0,0,0,.4)',borderRadius:3,overflow:'hidden',backgroundColor:'#fff',backgroundImage:'linear-gradient(45deg,#e8e8e8 25%,transparent 25%),linear-gradient(-45deg,#e8e8e8 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e8e8e8 75%),linear-gradient(-45deg,transparent 75%,#e8e8e8 75%)',backgroundSize:'24px 24px',backgroundPosition:'0 0,0 12px,12px -12px,-12px 0'}}>
          <canvas ref={canvasRef} width={1024} height={1024} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} style={{width:'100%',height:'100%',display:'block',touchAction:'none',cursor:tool==='eraser'?'cell':'crosshair'}} />
        </div>
      </main>

      <footer style={{flexShrink:0,background:'#191B23',borderTop:'1px solid rgba(255,255,255,.1)',padding:'10px 14px 12px',display:'flex',flexDirection:'column',gap:10}}>
        <div style={{display:'flex',alignItems:'center',gap:10}}>
          <span style={{fontSize:12,color:'#334155',whiteSpace:'nowrap'}}>颜色</span><span style={{width:30,height:30,flexShrink:0,borderRadius:8,background:color,border:'2px solid #334155',boxShadow:'0 0 0 2px #fff'}}/>
          <div style={{display:'flex',gap:7,alignItems:'center',flex:1,overflowX:'auto'}}>
            {COLORS.map((c)=><button key={c} type="button" onClick={()=>{setColor(c);setTool('pen');}} aria-label={c} style={{width:25,height:25,flexShrink:0,borderRadius:'50%',background:c,border:color===c?'3px solid #60A5FA':'2px solid rgba(255,255,255,.25)',boxShadow:color===c?'0 0 0 2px #fff':'none'}} />)}
          </div>
          <label style={{width:28,height:28,borderRadius:9,overflow:'hidden',border:'1px solid rgba(255,255,255,.25)',position:'relative',flexShrink:0}} title="自定义颜色">
            <span style={{position:'absolute',inset:0,background:'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)'}} />
            <input type="color" value={color} onChange={(e)=>{setColor(e.target.value);setTool('pen');}} style={{position:'absolute',inset:0,width:'100%',height:'100%',opacity:0}} />
          </label>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:6,overflowX:'auto'}}>{[['pen','圆头'],['pencil','铅笔'],['marker','马克笔'],['highlighter','荧光笔'],['soft','柔边'],['airbrush','喷枪']].map(([id,label])=><button key={id} type="button" onClick={()=>{setBrush(id);setTool('pen');}} style={lightButton}>{label}</button>)}</div>
        <div style={{display:'flex',alignItems:'center',gap:12}}>
          <span style={{fontSize:12,color:'#CBD5E1',whiteSpace:'nowrap'}}>笔刷大小</span>
          <input type="range" min="2" max="80" value={size} onChange={(e)=>setSize(Number(e.target.value))} style={{flex:1,accentColor:'#60A5FA'}} />
          <span style={{fontSize:12,color:'#E2E8F0',width:28,textAlign:'right'}}>{size}</span>
        </div>
        <input value={name} onChange={(e)=>setName(e.target.value)} maxLength={30} placeholder="给原创表情命名…" style={{width:'100%',height:42,boxSizing:'border-box',borderRadius:12,border:'1px solid rgba(255,255,255,.14)',background:'#101116',color:'#fff',padding:'0 13px',outline:'none'}} />
        <div style={{fontSize:11,color:'#8B93A5',textAlign:'center'}}>支持双指捏合缩放并双指平移；单指选择「移动画布」拖动。仅支持站内原创绘制</div>
      </footer>
    </div>,
    document.body
  );
}

const lightButton={border:'1px solid #CBD5E1',borderRadius:9,background:'#FFFFFF',color:'#263449',padding:'6px 10px',fontSize:12,whiteSpace:'nowrap'};
const toolButton = {border:'1px solid rgba(255,255,255,.14)',borderRadius:11,background:'rgba(255,255,255,.07)',color:'#F8FAFC',padding:'8px 11px',fontSize:13,whiteSpace:'nowrap'};
const iconButton = (disabled) => ({...toolButton,width:38,height:36,padding:0,fontSize:22,opacity:disabled?.35:1});
const toolSelect = (active) => ({...toolButton,background:active?'rgba(59,130,246,.22)':'rgba(255,255,255,.07)',borderColor:active?'#3B82F6':'rgba(255,255,255,.14)',color:active?'#93C5FD':'#F8FAFC'});
