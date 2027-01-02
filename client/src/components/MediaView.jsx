import React, { useEffect, useRef, useState } from 'react';
import Portal from './Portal.jsx';
import { downloadBlobAttachment } from '../utils/serverDownload.js';

const API_BASE = import.meta.env.VITE_API_BASE || '/api';
const downloadUrl = (url, filename = '') => `${API_BASE}/media/download?url=${encodeURIComponent(url)}${filename ? `&filename=${encodeURIComponent(filename)}` : ''}`;

// 统一渲染帖子 / 评论 / 私信 / 群聊中的图片、视频、语音
export default function MediaView({ media, images, small = false, stacked = false, fullImage = false, compactGrid = false, verticalList = false, onImageClick, onVideoClick, previewImages, previewMedia, previewStartIndex = 0 }) {
  const [previewIndex, setPreviewIndex] = useState(null);
  const [liveItem, setLiveItem] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [videoPreview, setVideoPreview] = useState(null);
  const [videoErrors, setVideoErrors] = useState({});
  const gesture = useRef(null);
  const items = (media && media.length)
    ? media
    : (images || []).map((url) => ({ type: 'image', url }));
  const imageItems = items.filter((m) => !['video', 'audio', 'file', 'sticker'].includes(m.type));
  const otherItems = items.filter((m) => m.type === 'video' || m.type === 'audio' || m.type === 'file');
  const stickerItems = items.filter((m) => m.type === 'sticker');
  const stackedImages = stacked && !small && !fullImage;
  const browseItems = previewMedia?.length
    ? previewMedia.map(item => typeof item === 'string' ? { type: 'image', url: item } : item)
    : previewImages?.length
      ? previewImages.map((url) => ({ type: 'image', url }))
      : items.filter(item => item.type === 'video' || !['audio', 'file', 'sticker'].includes(item.type));
  const canBrowse = !small && browseItems.length > 1;

  useEffect(() => {
    if (previewIndex !== null && previewIndex >= browseItems.length) setPreviewIndex(null);
  }, [previewIndex, browseItems.length]);

  useEffect(() => {
    if (previewIndex === null && !videoPreview) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') { setPreviewIndex(null); setVideoPreview(null); }
      if (!canBrowse) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const direction = e.key === 'ArrowLeft' ? -1 : 1;
        setPreviewIndex((current) => (current + direction + browseItems.length) % browseItems.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewIndex, videoPreview, canBrowse, browseItems.length]);

  

  const saveMedia = async (e, url, type, originalName) => {
    e.preventDefault();
    e.stopPropagation();
    if (!url) return;
    const pathName = (() => { try { return new URL(url, window.location.origin).pathname; } catch { return ''; } })();
    const urlName = pathName.split('/').pop() || '';
    const fallbackExt = type === 'video' ? '.mp4' : type === 'audio' ? '.mp3' : '.jpg';
    const ext = (String(originalName || urlName).match(/\.[a-z0-9]{2,6}$/i) || [fallbackExt])[0];
    const filename = String(originalName || ('campus-media-' + Date.now() + ext));
    if (/^(blob:|data:)/i.test(url)) {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error('读取本地媒体失败');
        await downloadBlobAttachment(await response.blob(), filename, type === 'video' ? 'video/mp4' : type === 'audio' ? 'audio/mpeg' : 'image/jpeg');
      } catch (error) { window.alert(error?.message || '媒体下载失败'); }
      return;
    }
    const a = document.createElement('a');
    a.href = downloadUrl(url, filename);
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const renderImage = (m, imageIndex) => (
    <a
      key={`${m.url}-${imageIndex}`}
      href={m.url}
      className="media-image-link"
      style={stackedImages ? {
        '--media-offset': Math.min(imageIndex, 4) * 6,
        zIndex: imageItems.length - imageIndex,
      } : undefined}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (m.type === 'live' && m.video) { setLiveItem(m); return; }
        if (onImageClick) onImageClick(m, imageIndex);
        else setPreviewIndex(previewMedia?.length || previewImages?.length ? previewStartIndex : Math.max(0, browseItems.findIndex(item => item.url === m.url)));
      }}
    >
      <img src={m.url} alt={`帖子图片 ${imageIndex + 1}`} loading="lazy" />
      {m.type === 'live' && <span className="media-live-badge">实况</span>}
      {(!stackedImages || imageIndex === 0) && (
        <button type="button" className="media-save" onClick={(e) => saveMedia(e, m.url, 'image')}>⬇ 保存</button>
      )}
    </a>
  );

  const renderOther = (m, i) => {
    if (m.type === 'file') {
      return (
        <a
          key={`${m.url}-${i}`}
          className="media-file"
          href={downloadUrl(m.url, m.name)}
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="media-file-icon">📎</span>
          <span className="media-file-name">{m.name || '文件'}</span>
          <span className="media-file-go">下载</span>
        </a>
      );
    }
    if (m.type === 'video') {
      return (
        <div key={`${m.url}-${i}`} className="media-video-wrap" onClick={(e) => e.stopPropagation()}>
          <video src={m.url} controls preload="metadata" playsInline className="media-video" onError={() => setVideoErrors((prev) => ({ ...prev, [m.url]: true }))} />
          {videoErrors[m.url] && <div className="media-video-error" role="alert"><strong>当前设备无法解码此视频</strong><span>可能使用了 HEVC/H.265、AV1 等浏览器不支持的编码。可下载原文件播放，或转换为 H.264 + AAC 的 MP4 后重新上传。</span><a href={downloadUrl(m.url, m.name)} rel="noopener noreferrer">下载原视频</a></div>}
          <button type="button" className="media-open-video" onClick={() => onVideoClick ? onVideoClick(m) : (() => { const index = browseItems.findIndex(item => item.url === m.url); if (index >= 0) setPreviewIndex(index); else setVideoPreview(m); })()}>⛶ 查看帖子 / 放大播放</button>
          <button type="button" className="media-save" onClick={(e) => saveMedia(e, m.url, 'video', m.name)}>⬇ 保存</button>
        </div>
      );
    }
    return (
      <div key={`${m.url}-${i}`} className="media-audio" onClick={(e) => e.stopPropagation()}>
        <span className="media-audio-icon">🎙️</span>
        <audio src={m.url} controls preload="metadata" /><button type="button" className="media-save" onClick={(e) => saveMedia(e, m.url, "audio", m.name)}>保存音频</button>
      </div>
    );
  };

  const stepImage = (e, direction) => {
    e.stopPropagation();
    setPreviewIndex((current) => (current + direction + browseItems.length) % browseItems.length);
  };
  const currentMedia = previewIndex === null ? null : browseItems[previewIndex];
  useEffect(() => {
    applyView(1, { x: 0, y: 0 });
    pointers.current.clear();
    gesture.current = null;
  }, [previewIndex]);
  // 使用 Pointer Events 统一处理触屏和鼠标，避免旧 touch 事件在 Android WebView 中失效。
  const pointers = useRef(new Map());
  const viewRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } });
  const distanceOf = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const applyView = (nextZoom, nextPan) => {
    const z = Math.max(1, Math.min(5, nextZoom));
    const p = z === 1 ? { x: 0, y: 0 } : nextPan;
    viewRef.current = { zoom: z, pan: p };
    setZoom(z);
    setPan(p);
  };
  const handlePointerDown = (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const pts = [...pointers.current.values()];
      gesture.current = { mode: 'pinch', distance: distanceOf(pts[0], pts[1]), zoom: viewRef.current.zoom, pan: { ...viewRef.current.pan } };
    } else {
      gesture.current = { mode: 'pan', x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, pan: { ...viewRef.current.pan } };
    }
  };
  const handlePointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    e.preventDefault();
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    if (pts.length >= 2) {
      if (gesture.current?.mode !== 'pinch') {
        gesture.current = { mode: 'pinch', distance: distanceOf(pts[0], pts[1]), zoom: viewRef.current.zoom, pan: { ...viewRef.current.pan } };
        return;
      }
      const g = gesture.current;
      const next = g.zoom * distanceOf(pts[0], pts[1]) / Math.max(1, g.distance);
      applyView(next, g.pan);
    } else if (pts.length === 1 && gesture.current?.mode === 'pan' && viewRef.current.zoom > 1) {
      const g = gesture.current;
      applyView(viewRef.current.zoom, { x: g.pan.x + e.clientX - g.x, y: g.pan.y + e.clientY - g.y });
    }
  };
  const handlePointerUp = (e) => {
    const finished = gesture.current;
    pointers.current.delete(e.pointerId);
    const remaining = [...pointers.current.values()];
    if (remaining.length === 1) {
      const p = remaining[0];
      gesture.current = { mode: 'pan', x: p.x, y: p.y, startX: p.x, startY: p.y, pan: { ...viewRef.current.pan } };
      return;
    }
    if (remaining.length === 0 && finished?.mode === 'pan' && viewRef.current.zoom <= 1.02 && canBrowse) {
      const dx = e.clientX - finished.startX;
      const dy = e.clientY - finished.startY;
      if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        setPreviewIndex((current) => (current + (dx < 0 ? 1 : -1) + browseItems.length) % browseItems.length);
      }
    }
    gesture.current = null;
  };
  const handleWheel = (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    applyView(viewRef.current.zoom * factor, viewRef.current.pan);
  };
  const resetImageView = () => applyView(1, { x: 0, y: 0 });

  if (!items.length) return null;

  return (
    <>
      <div className={`media-grid ${small ? 'media-small' : ''} ${stackedImages ? 'media-stacked' : ''} ${fullImage ? 'media-full-image' : ''} ${compactGrid ? 'media-compact-grid' : ''} ${verticalList ? 'media-vertical-list' : ''}`}>
        {stickerItems.length > 0 && (
          <div className="media-stickers">
            {stickerItems.map((m, i) => (
              <img
                key={`${m.url}-s${i}`}
                src={m.url}
                alt="表情包"
                className={`media-sticker ${small ? 'small' : ''}`}
                onClick={(e) => e.stopPropagation()}
              />
            ))}
          </div>
        )}
        {stackedImages ? (
          <>
            {imageItems.length > 0 && (
              <div className="media-stack" data-count={imageItems.length}>
                {imageItems.map(renderImage)}
                {imageItems.length > 1 && <span className="media-stack-count">{imageItems.length} 张</span>}
              </div>
            )}
            {otherItems.map(renderOther)}
          </>
        ) : items.filter((m) => m.type !== 'sticker').map((m, i) => (
          (m.type === 'video' || m.type === 'audio' || m.type === 'file')
            ? renderOther(m, i)
            : renderImage(m, imageItems.indexOf(m))
        ))}
      </div>
      {currentMedia && (
        <Portal><div
          className="image-modal"
          role="dialog"
          aria-modal="true"
          aria-label="媒体预览"
          onClick={(e) => { e.stopPropagation(); setPreviewIndex(null); }}
        >
          <div className="image-modal-stage" onClick={(e) => e.stopPropagation()} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onWheel={handleWheel} onDoubleClick={() => { if (viewRef.current.zoom > 1) resetImageView(); else applyView(2.5, { x: 0, y: 0 }); }}>
            {currentMedia.type === 'video' ? (
              <video key={currentMedia.url} className="image-swap" src={currentMedia.url} controls autoPlay playsInline preload="metadata" onClick={e => e.stopPropagation()} style={{ maxWidth: '96vw', maxHeight: 'calc(100dvh - 160px)', objectFit: 'contain' }} />
            ) : (
              <img draggable="false" key={currentMedia.url} className="image-swap" src={currentMedia.url} alt={`媒体 ${previewIndex + 1}`} style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }} />
            )}
          </div>
          {browseItems.length > 1 && (
            <div className="image-modal-filmstrip" aria-label="照片快速切换" onClick={(e) => e.stopPropagation()}>
              {browseItems.map((photo, index) => (
                <button
                  type="button"
                  key={`${photo.url}-preview-${index}`}
                  className={`image-modal-thumb ${previewIndex === index ? 'active' : ''}`}
                  aria-label={`查看第 ${index + 1} 个媒体`}
                  aria-current={previewIndex === index ? 'true' : undefined}
                  onClick={() => setPreviewIndex(index)}
                >
                  {photo.type === 'video'
                    ? <><video src={photo.url} muted playsInline preload="metadata" /><span className="image-modal-thumb-play">▶</span></>
                    : <img src={photo.url} alt={`第 ${index + 1} 张照片缩略图`} loading="lazy" />}
                </button>
              ))}
            </div>
          )}
          {canBrowse && (
            <>
              <button type="button" className="image-modal-nav image-modal-prev" aria-label="上一个媒体" onClick={(e) => stepImage(e, -1)}>‹</button>
              <button type="button" className="image-modal-nav image-modal-next" aria-label="下一个媒体" onClick={(e) => stepImage(e, 1)}>›</button>
              <span className="image-modal-counter">{previewIndex + 1} / {browseItems.length}</span>
            </>
          )}
          <button type="button" className="image-modal-close" aria-label="关闭图片预览" onClick={(e) => { e.stopPropagation(); setPreviewIndex(null); }}>×</button>
          <button type="button" className="media-save image-modal-save" onClick={(e) => saveMedia(e, currentMedia.url, currentMedia.type === 'video' ? 'video' : 'image', currentMedia.name)}>{currentMedia.type === 'video' ? '⬇ 保存视频' : '⬇ 保存图片'}</button>
        </div></Portal>
      )}
      {videoPreview && (
        <Portal><div className="video-modal" role="dialog" aria-modal="true" aria-label="视频播放" onClick={() => setVideoPreview(null)}>
          <video src={videoPreview.url} controls autoPlay playsInline onError={() => setVideoErrors((prev) => ({ ...prev, [videoPreview.url]: true }))} onClick={(e) => e.stopPropagation()} />
          {videoErrors[videoPreview.url] && <div className="media-video-error" role="alert"><strong>当前设备无法解码此视频</strong><span>请下载原文件播放，或转换为 H.264 + AAC 的 MP4 后重新上传。</span><a href={downloadUrl(videoPreview.url)} rel="noopener noreferrer">下载原视频</a></div>}
          <button type="button" className="image-modal-close" aria-label="关闭视频" onClick={(e) => { e.stopPropagation(); setVideoPreview(null); }}>×</button>
        </div></Portal>
      )}
      {liveItem?.type === 'save-preview' && (
        <Portal><div className="image-modal" role="dialog" aria-modal="true" onClick={() => setLiveItem(null)}>
          <div className="image-modal-stage" onClick={(e) => e.stopPropagation()}>
            <img src={liveItem.url} alt="待保存图片" style={{ maxWidth: '100%', maxHeight: '80vh', objectFit: 'contain', userSelect: 'auto', WebkitTouchCallout: 'default' }} />
            <p style={{ color: '#fff', textAlign: 'center', fontSize: 13 }}>长按图片，在系统菜单中选择“保存图片”</p>
          </div>
          <button type="button" className="image-modal-close" onClick={() => setLiveItem(null)}>×</button>
        </div></Portal>
      )}
      {liveItem?.type === 'live' && (
        <Portal><div
          className="live-player"
          role="dialog"
          aria-modal="true"
          aria-label="实况播放"
          onClick={(e) => { e.stopPropagation(); setLiveItem(null); }}
        >
          <video
            src={liveItem.video}
            autoPlay
            controls
            playsInline
            onClick={(e) => e.stopPropagation()}
            onEnded={() => setLiveItem(null)}
          />
          <button type="button" className="live-player-close" aria-label="关闭实况" onClick={(e) => { e.stopPropagation(); setLiveItem(null); }}>×</button>
        </div></Portal>
      )}
    </>
  );
}
