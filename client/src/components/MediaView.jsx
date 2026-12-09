import React, { useEffect, useRef, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE || '/api';
const downloadUrl = (url) => `${API_BASE}/media/download?url=${encodeURIComponent(url)}`;

// 统一渲染帖子 / 评论 / 私信 / 群聊中的图片、视频、语音
export default function MediaView({ media, images, small = false, stacked = false, fullImage = false, onImageClick, onVideoClick }) {
  const [previewIndex, setPreviewIndex] = useState(null);
  const [liveItem, setLiveItem] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [videoPreview, setVideoPreview] = useState(null);
  const gesture = useRef(null);
  const items = (media && media.length)
    ? media
    : (images || []).map((url) => ({ type: 'image', url }));
  const imageItems = items.filter((m) => !['video', 'audio', 'file', 'sticker'].includes(m.type));
  const otherItems = items.filter((m) => m.type === 'video' || m.type === 'audio' || m.type === 'file');
  const stickerItems = items.filter((m) => m.type === 'sticker');
  const stackedImages = stacked && !small && !fullImage;
  const canBrowse = stackedImages && imageItems.length > 1;

  useEffect(() => {
    if (previewIndex !== null && previewIndex >= imageItems.length) setPreviewIndex(null);
  }, [previewIndex, imageItems.length]);

  useEffect(() => {
    if (previewIndex === null && !videoPreview) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') { setPreviewIndex(null); setVideoPreview(null); }
      if (!canBrowse) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const direction = e.key === 'ArrowLeft' ? -1 : 1;
        setPreviewIndex((current) => (current + direction + imageItems.length) % imageItems.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewIndex, videoPreview, canBrowse, imageItems.length]);

  

  const saveMedia = (e, url, type) => {
    e.preventDefault();
    e.stopPropagation();
    if (!url) return;
    // 通过同源 API 代理下载，避免 Supabase 跨域 CORS 阻止 Blob 下载；响应带 attachment。
    const a = document.createElement('a');
    a.href = downloadUrl(url);
    a.download = `pengshan-${Date.now()}.${type === 'video' ? 'mp4' : 'jpg'}`;
    a.rel = 'noopener';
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
        else setPreviewIndex(imageIndex);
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
          href={m.url}
          download={m.name || '文件'}
          target="_blank"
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
          <video src={m.url} controls preload="metadata" playsInline className="media-video" />
          <button type="button" className="media-open-video" onClick={() => onVideoClick ? onVideoClick(m) : setVideoPreview(m)}>⛶ 查看帖子 / 放大播放</button>
          <button type="button" className="media-save" onClick={(e) => saveMedia(e, m.url, 'video')}>⬇ 保存</button>
        </div>
      );
    }
    return (
      <div key={`${m.url}-${i}`} className="media-audio" onClick={(e) => e.stopPropagation()}>
        <span className="media-audio-icon">🎙️</span>
        <audio src={m.url} controls preload="metadata" />
      </div>
    );
  };

  const stepImage = (e, direction) => {
    e.stopPropagation();
    setPreviewIndex((current) => (current + direction + imageItems.length) % imageItems.length);
  };
  const currentImage = previewIndex === null ? null : imageItems[previewIndex];
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    gesture.current = null;
  }, [previewIndex]);
  const touchDistance = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  const handlePreviewTouchStart = (e) => {
    if (e.touches.length === 2) {
      gesture.current = {
        mode: 'pinch',
        distance: touchDistance(e.touches),
        zoom,
        pan: { ...pan },
      };
    } else if (e.touches.length === 1) {
      gesture.current = {
        mode: 'pan',
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        pan: { ...pan },
      };
    }
  };
  const handlePreviewTouchMove = (e) => {
    if (!gesture.current) return;
    if (e.cancelable) e.preventDefault();
    if (e.touches.length === 2) {
      const start = gesture.current;
      if (start.mode !== 'pinch') {
        gesture.current = { mode: 'pinch', distance: touchDistance(e.touches), zoom, pan: { ...pan } };
        return;
      }
      const nextZoom = Math.max(1, Math.min(5, start.zoom * touchDistance(e.touches) / Math.max(1, start.distance)));
      setZoom(nextZoom);
      if (nextZoom <= 1) setPan({ x: 0, y: 0 });
    } else if (e.touches.length === 1 && zoom > 1) {
      const start = gesture.current;
      if (start.mode !== 'pan') {
        gesture.current = { mode: 'pan', x: e.touches[0].clientX, y: e.touches[0].clientY, pan: { ...pan } };
        return;
      }
      setPan({
        x: start.pan.x + e.touches[0].clientX - start.x,
        y: start.pan.y + e.touches[0].clientY - start.y,
      });
    }
  };
  const resetImageView = () => { setZoom(1); setPan({ x: 0, y: 0 }); };

  if (!items.length) return null;

  return (
    <>
      <div className={`media-grid ${small ? 'media-small' : ''} ${stackedImages ? 'media-stacked' : ''} ${fullImage ? 'media-full-image' : ''}`}>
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
      {currentImage && (
        <div
          className="image-modal"
          role="dialog"
          aria-modal="true"
          aria-label="图片预览"
          onClick={(e) => { e.stopPropagation(); setPreviewIndex(null); }}
        >
          <div className="image-modal-stage" onClick={(e) => e.stopPropagation()} onTouchStart={handlePreviewTouchStart} onTouchMove={handlePreviewTouchMove} onTouchEnd={() => { gesture.current = null; }} onDoubleClick={() => { if (zoom > 1) resetImageView(); else setZoom(2.5); }}>
            <img draggable="false" key={currentImage.url} className="image-swap" src={currentImage.url} alt={`帖子图片 ${previewIndex + 1}`} style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }} />
          </div>
          {canBrowse && (
            <>
              <button type="button" className="image-modal-nav image-modal-prev" aria-label="上一张图片" onClick={(e) => stepImage(e, -1)}>‹</button>
              <button type="button" className="image-modal-nav image-modal-next" aria-label="下一张图片" onClick={(e) => stepImage(e, 1)}>›</button>
              <span className="image-modal-counter">{previewIndex + 1} / {imageItems.length}</span>
            </>
          )}
          <button type="button" className="image-modal-close" aria-label="关闭图片预览" onClick={(e) => { e.stopPropagation(); setPreviewIndex(null); }}>×</button>
          <button type="button" className="media-save image-modal-save" onClick={(e) => saveMedia(e, currentImage.url, 'image')}>⬇ 保存图片</button>
        </div>
      )}
      {videoPreview && (
        <div className="video-modal" role="dialog" aria-modal="true" aria-label="视频播放" onClick={() => setVideoPreview(null)}>
          <video src={videoPreview.url} controls autoPlay playsInline onClick={(e) => e.stopPropagation()} />
          <button type="button" className="image-modal-close" aria-label="关闭视频" onClick={(e) => { e.stopPropagation(); setVideoPreview(null); }}>×</button>
        </div>
      )}
      {liveItem?.type === 'save-preview' && (
        <div className="image-modal" role="dialog" aria-modal="true" onClick={() => setLiveItem(null)}>
          <div className="image-modal-stage" onClick={(e) => e.stopPropagation()}>
            <img src={liveItem.url} alt="待保存图片" style={{ maxWidth: '100%', maxHeight: '80vh', objectFit: 'contain', userSelect: 'auto', WebkitTouchCallout: 'default' }} />
            <p style={{ color: '#fff', textAlign: 'center', fontSize: 13 }}>长按图片，在系统菜单中选择“保存图片”</p>
          </div>
          <button type="button" className="image-modal-close" onClick={() => setLiveItem(null)}>×</button>
        </div>
      )}
      {liveItem?.type === 'live' && (
        <div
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
        </div>
      )}
    </>
  );
}
