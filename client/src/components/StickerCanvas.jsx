import { useRef, useState } from 'react';
import { api } from '../api.js';
import Portal from './Portal.jsx';

export default function StickerCanvas({ onClose, onSaved }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const [color, setColor] = useState('#222222');
  const [size, setSize] = useState(12);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const point = (e) => {
    const c = canvasRef.current;
    const r = c.getBoundingClientRect();
    return { x: (e.clientX-r.left)*c.width/r.width, y: (e.clientY-r.top)*c.height/r.height };
  };
  const start = (e) => {
    const c=canvasRef.current; c.setPointerCapture(e.pointerId);
    const p=point(e), ctx=c.getContext('2d'); drawing.current=true;
    ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineCap='round'; ctx.lineJoin='round';
    ctx.strokeStyle=color; ctx.lineWidth=size; ctx.lineTo(p.x+0.1,p.y+0.1); ctx.stroke();
  };
  const move = (e) => {
    if(!drawing.current) return;
    const p=point(e),ctx=canvasRef.current.getContext('2d');
    ctx.strokeStyle=color;ctx.lineWidth=size;ctx.lineCap='round';ctx.lineJoin='round';
    ctx.lineTo(p.x,p.y);ctx.stroke();
  };
  const stop = () => { drawing.current=false; };
  const clear = () => { const c=canvasRef.current;c.getContext('2d').clearRect(0,0,c.width,c.height); };
  const save = async () => {
    if(!name.trim()) { alert('请给表情包命名'); return; }
    setBusy(true);
    try {
      const dataUrl=canvasRef.current.toDataURL('image/png');
      await api.createStickerFromCanvas(name.trim(),dataUrl);
      await onSaved();
      onClose();
    } catch(e) { alert(e.message || '保存失败'); }
    finally { setBusy(false); }
  };
  return <Portal><div className="modal-overlay" onClick={onClose}><div className="modal-card" onClick={e=>e.stopPropagation()}>
    <div className="modal-title">创作表情包</div>
    <p className="muted">只能在画板中原创绘制，不支持导入本地图片。</p>
    <canvas ref={canvasRef} width={512} height={512} style={{width:'100%',maxWidth:360,aspectRatio:'1',display:'block',margin:'10px auto',border:'1px solid var(--border)',borderRadius:16,background:'repeating-conic-gradient(#eee 0% 25%,#fff 0% 50%) 50% / 20px 20px',touchAction:'none'}} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}/>
    <div style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
      <label>颜色 <input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label>
      <label>笔刷 <input type="range" min="2" max="36" value={size} onChange={e=>setSize(Number(e.target.value))}/></label>
      <button type="button" className="btn btn-secondary" onClick={clear}>清空画板</button>
    </div>
    <input className="form-input" style={{marginTop:12}} maxLength={30} placeholder="表情包名称" value={name} onChange={e=>setName(e.target.value)}/>
    <div className="search-product-actions"><button type="button" className="btn btn-secondary" onClick={onClose}>取消</button><button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy?'保存中…':'保存原创表情'}</button></div>
  </div></div></Portal>;
}