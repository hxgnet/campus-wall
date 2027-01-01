import { AppIcon } from './IconPicker.jsx';
import { useEffect, useRef, useState } from 'react';
import Portal from './Portal.jsx';

// 语音录制按钮：录制完成后把 File 交给调用方上传
export default function RecordButton({ onRecorded, disabled }) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [showPerm, setShowPerm] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const streamRef = useRef(null);
  const finalizedRef = useRef(false);
  const fileInputRef = useRef(null);

  // 结束录音：优先用 onstop，若 WebView 没触发则 1 秒后自动兜底发送
  const finalize = (recorder) => {
    if (finalizedRef.current) return;
    finalizedRef.current = true;
    const type = (recorder && recorder.mimeType) || 'audio/webm';
    const blob = new Blob(chunksRef.current, { type });
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (!blob.size) {
      alert('没有录到声音，请重试，或用「发送文件」上传语音');
      return;
    }
    const ext = type.includes('mp4') ? 'm4a' : 'webm';
    try {
      onRecorded(new File([blob], `voice-${Date.now()}.${ext}`, { type }));
    } catch (e) {
      alert(`语音发送失败：${e.message}`);
    }
  };

  useEffect(() => () => {
    clearInterval(timerRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
  }, []);

  useEffect(() => {
    if (!recording) return undefined;
    // 录音期间标记忙，避免页面被版本检测刷新而导致录音丢失
    window.__appBusy = (window.__appBusy || 0) + 1;
    return () => { window.__appBusy = Math.max(0, (window.__appBusy || 1) - 1); };
  }, [recording]);

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setShowPerm(true);
      return;
    }
    setStarting(true);
    let settled = false;
    // App 的 WebView 可能既不弹权限也不返回结果，超时后询问用户重新授权
    const guard = setTimeout(() => {
      if (settled) return;
      settled = true;
      setStarting(false);
      setShowPerm(true);
    }, 2500);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      clearTimeout(guard);
      if (settled) { stream.getTracks().forEach((t) => t.stop()); return; }
      settled = true;
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      finalizedRef.current = false;
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = () => finalize(recorder);
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds((s) => {
        if (s >= 59) { stop(); return 60; }
        return s + 1;
      }), 1000);
    } catch (e) {
      clearTimeout(guard);
      settled = true;
      setShowPerm(true);
    } finally {
      setStarting(false);
    }
  };

  const stop = () => {
    clearInterval(timerRef.current);
    setRecording(false);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* 已停止 */ }
    }
    // 兜底：部分 WebView 不会触发 onstop，这里保证一定会发送
    setTimeout(() => finalize(recorder), 1000);
  };

  const pickFile = () => { if (fileInputRef.current) fileInputRef.current.click(); };

  return (
    <>
      <button
        type="button"
        className={`media-btn ${recording ? 'recording' : ''}`}
        disabled={disabled || starting}
        onClick={recording ? stop : start}
        title={recording ? '点击结束录音' : '录制语音'}
      >
        {recording ? <><AppIcon name="Square" size={16}/> {seconds}s</> : starting ? <AppIcon name="LoaderCircle" size={18}/> : <AppIcon name="Mic" size={18}/>}
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const file = e.target.files && e.target.files[0];
          e.target.value = '';
          if (file) onRecorded(file);
        }}
      />
      {showPerm && (
        <Portal>
          <div className="modal-overlay" onClick={() => setShowPerm(false)}>
            <div className="modal-card" style={{ maxWidth: 340 }} onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">需要麦克风权限</div>
              <p style={{ fontSize: 13, color: 'var(--text-light)', lineHeight: 1.7, margin: '10px 0 14px' }}>
                还没有获得录音权限。请点击「重新授权」并在弹窗中选择允许；<br />
                如果一直没有弹出授权提示，说明 App（WebIntoApp 打包的安装包）没有开启麦克风权限：请到手机设置 → 应用 → 本应用 → 权限中开启麦克风，并在打包平台的应用设置里勾选摄像头 / 麦克风权限后重新生成安装包。
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary" onClick={() => { setShowPerm(false); start(); }}>重新授权</button>
                <button type="button" className="btn btn-secondary" onClick={() => { setShowPerm(false); pickFile(); }}>系统录音 / 选文件</button>
                <button type="button" className="btn-text" onClick={() => setShowPerm(false)}>取消</button>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
