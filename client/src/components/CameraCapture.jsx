import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// 调用系统摄像头：拍照、录像，以及“伪实况”（1 张照片 + 约 3 秒短视频）
export default function CameraCapture({ onClose, onCapture }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState('photo'); // photo | video | live
  const [recording, setRecording] = useState(false);
  const [liveLeft, setLiveLeft] = useState(0);

  useEffect(() => {
    // 全屏取景：隐藏顶部与底部导航，并锁定页面滚动
    document.body.classList.add('camera-open');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.classList.remove('camera-open');
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('当前环境不支持调用摄像头，请改用“上传媒体”。');
      return undefined;
    }
    const videoConstraints = { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } };
    // 优先带麦克风；麦克风被拒绝时退化为无声拍摄，保证拍照/实况仍可用
    navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: true })
      .catch(() => navigator.mediaDevices.getUserMedia({ video: videoConstraints }))
      .then((stream) => {
      if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
      setReady(true);
    }).catch((e) => {
      setError(`无法打开摄像头：${e.message || '请检查摄像头权限'}`);
    });
    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const snapBlob = () => new Promise((resolve) => {
    const video = videoRef.current;
    const w = video?.videoWidth || 1280;
    const h = video?.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(video, 0, 0, w, h);
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.9);
  });

  const pickMime = () => {
    const types = ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'];
    return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  };

  const startRecorder = () => {
    const mimeType = pickMime();
    let rec;
    try {
      rec = new MediaRecorder(streamRef.current, mimeType ? { mimeType } : undefined);
    } catch (e) {
      return null;
    }
    chunksRef.current = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunksRef.current.push(e.data); };
    recorderRef.current = rec;
    rec.start();
    setRecording(true);
    return rec;
  };

  const stopRecorder = () => new Promise((resolve) => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') { resolve(null); return; }
    rec.onstop = () => {
      setRecording(false);
      resolve(new Blob(chunksRef.current, { type: rec.mimeType || 'video/webm' }));
    };
    rec.stop();
  });

  const takePhoto = async () => {
    const blob = await snapBlob();
    if (!blob) return;
    onCapture({ type: 'image', photoBlob: blob });
    onClose();
  };

  const toggleVideo = async () => {
    if (!recording) {
      if (!startRecorder()) alert('当前设备不支持录像，请改用系统相机拍摄');
      return;
    }
    const blob = await stopRecorder();
    if (blob) { onCapture({ type: 'video', videoBlob: blob }); onClose(); }
  };

  // 伪实况：立即拍一张照片，同时录制约 3 秒视频
  const takeLive = async () => {
    if (recording) return;
    const photo = await snapBlob();
    if (!photo) return;
    if (!startRecorder()) {
      // 设备不支持录制时，至少把照片保留下来
      onCapture({ type: 'image', photoBlob: photo });
      onClose();
      return;
    }
    let left = 3;
    setLiveLeft(left);
    timerRef.current = setInterval(async () => {
      left -= 1;
      setLiveLeft(left);
      if (left <= 0) {
        clearInterval(timerRef.current);
        const video = await stopRecorder();
        if (video) onCapture({ type: 'live', photoBlob: photo, videoBlob: video });
        else onCapture({ type: 'image', photoBlob: photo });
        onClose();
      }
    }, 1000);
  };

  const shutter = () => {
    if (!ready) return;
    if (mode === 'photo') takePhoto();
    else if (mode === 'video') toggleVideo();
    else takeLive();
  };

  return createPortal(
    <div className="camera-modal" role="dialog" aria-modal="true" aria-label="拍摄">
      <div className="camera-topbar">
        <button type="button" onClick={onClose}>关闭</button>
        <strong style={{ fontSize: 15 }}>拍摄</strong>
        <span style={{ width: 46 }} />
      </div>
      {error ? (
        <div className="camera-error">
          <div style={{ fontSize: 40, marginBottom: 12 }}>📷</div>
          {error}
          <div style={{ marginTop: 18 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>返回</button>
          </div>
        </div>
      ) : (
        <>
          <div className="camera-stage">
            <video ref={videoRef} playsInline muted autoPlay />
            <div className="camera-hint">
              {liveLeft > 0 ? `正在录制实况 ${liveLeft} 秒...` : mode === 'live' ? '将拍摄 1 张照片 + 约 3 秒动态' : mode === 'video' ? (recording ? '录制中，再次点击结束' : '点击开始录像') : '点击拍照'}
            </div>
          </div>
          <div className="camera-controls">
            <button type="button" className={`camera-mode ${mode === 'photo' ? 'active' : ''}`} onClick={() => setMode('photo')} disabled={recording}>照片</button>
            <button type="button" className={`camera-mode ${mode === 'video' ? 'active' : ''}`} onClick={() => setMode('video')} disabled={recording}>录像</button>
            <button type="button" className={`camera-shutter ${recording ? 'recording' : ''}`} onClick={shutter} aria-label="拍摄" disabled={!ready} />
            <button type="button" className={`camera-mode ${mode === 'live' ? 'active' : ''}`} onClick={() => setMode('live')} disabled={recording}>实况</button>
            <span style={{ width: 40 }} />
          </div>
        </>
      )}
    </div>,
    document.body
  );
}
