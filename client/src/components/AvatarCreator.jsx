import { useRef, useState } from 'react';
import { api } from '../api.js';
import Portal from './Portal.jsx';

const COLORS = ['#111827', '#ffffff', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];

export default function AvatarCreator({ onClose, onSaved }) {
  const canvasRef = useRef(null);
  const [color, setColor] = useState('#111827');
  const [width, setWidth] = useState(12);
  const [busy, setBusy] = useState(false);
  const drawing = useRef(false);

  const point = (event) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height };
  };
  const start = (event) => {
    const canvas = canvasRef.current;
    canvas.setPointerCapture?.(event.pointerId);
    const ctx = canvas.getContext('2d');
    const p = point(event);
    drawing.current = true;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineTo(p.x + 0.1, p.y + 0.1);
    ctx.stroke();
  };
  const move = (event) => {
    if (!drawing.current) return;
    const p = point(event);
    const ctx = canvasRef.current.getContext('2d');
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const stop = () => { drawing.current = false; };
  const clear = () => {
    const canvas = canvasRef.current;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  };
  const save = async () => {
    setBusy(true);
    try {
      const url = await api.createAvatarFromCanvas(canvasRef.current.toDataURL('image/png'));
      onSaved?.(url.url);
      onClose?.();
    } catch (e) {
      alert(e.message || '头像保存失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Portal>
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal-card" role="dialog" aria-modal="true" aria-label="头像创作画板" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
          <div className="modal-title">🎨 创作头像</div>
          <p className="anon-hint">用画板创作头像。保存后可继续通过画板修改，不再接受重复上传本地图片。</p>
          <canvas ref={canvasRef} width={512} height={512} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
            style={{ width: '100%', aspectRatio: '1', background: 'white', borderRadius: 18, border: '1px solid var(--border)', touchAction: 'none', display: 'block' }} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
            {COLORS.map((c) => <button key={c} type="button" aria-label={c} onClick={() => setColor(c)} style={{ width: 28, height: 28, borderRadius: '50%', background: c, border: color === c ? '3px solid var(--accent)' : '1px solid var(--border)' }} />)}
          </div>
          <label className="form-label">笔刷粗细：{width}</label>
          <input type="range" min="2" max="36" value={width} onChange={(e) => setWidth(Number(e.target.value))} style={{ width: '100%' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button type="button" className="btn btn-secondary" onClick={clear} disabled={busy}>清空</button>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>取消</button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy} style={{ marginLeft: 'auto' }}>{busy ? '保存中…' : '保存头像'}</button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
