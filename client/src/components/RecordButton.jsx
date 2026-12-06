import { useEffect, useRef, useState } from 'react';

// 语音录制按钮：录制完成后把 File 交给调用方上传
export default function RecordButton({ onRecorded, disabled }) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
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
      alert('没有录到声音，请重试，或用「📎 发送文件」上传语音');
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

  const start = async () => {
    const pickFile = () => { if (fileInputRef.current) fileInputRef.current.click(); };
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      alert('当前 App 未开放网页录音，已为你打开系统录音/文件选择');
      pickFile();
      return;
    }
    setStarting(true);
    let settled = false;
    // App 的 WebView 可能既不弹权限也不返回结果，超时后自动改用系统录音
    const guard = setTimeout(() => {
      if (settled) return;
      settled = true;
      setStarting(false);
      alert('没有获得麦克风权限（当前 App 可能未开放录音），已为你打开系统录音/文件选择');
      pickFile();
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
      alert(`无法使用麦克风：${e && e.message ? e.message : '请检查系统录音权限'}；已为你打开系统录音/文件选择`);
      pickFile();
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

  return (
    <>
      <button
        type="button"
        className={`media-btn ${recording ? 'recording' : ''}`}
        disabled={disabled || starting}
        onClick={recording ? stop : start}
        title={recording ? '点击结束录音' : '录制语音'}
      >
        {recording ? `⏹ ${seconds}s` : starting ? '⏳' : '🎙️'}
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
    </>
  );
}
