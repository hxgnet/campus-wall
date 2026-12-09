import React, { useEffect, useState } from 'react';

// 统一渲染帖子 / 评论 / 私信 / 群聊中的图片、视频、语音
export default function MediaView({ media, images, small = false, stacked = false, onImageClick }) {
  const [previewIndex, setPreviewIndex] = useState(null);
  const [liveItem, setLiveItem] = useState(null);
  const items = (media && media.length)
    ? media
    : (images || []).map((url) => ({ type: 'image', url }));
  const imageItems = items.filter((m) => !['video', 'audio', 'file', 'sticker'].includes(m.type));
  const otherItems = items.filter((m) => m.type === 'video' || m.type === 'audio' || m.type === 'file');
  const stickerItems = items.filter((m) => m.type === 'sticker');
  const stackedImages = stacked && !small;
  const canBrowse = stackedImages && imageItems.length > 1;

  useEffect(() => {
    if (previewIndex !== null && previewIndex >= imageItems.length) setPreviewIndex(null);
  }, [previewIndex, imageItems.length]);

  useEffect(() => {
    if (previewIndex === null) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setPreviewIndex(null);
      if (!canBrowse) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const direction = e.key === 'ArrowLeft' ? -1 : 1;
        setPreviewIndex((current) => (current + direction + imageItems.length) % imageItems.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewIndex, canBrowse, imageItems.length]);

  if (!items.length) return null;

  const saveMedia = async (e, url, type) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      // 先将媒体读取为 Blob，再触发下载；绝不使用 target=_blank，
      // 避免 Android WebView 将图片导航到外部浏览器。
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('媒体下载请求失败');
      const blob = await response.blob();
      if (!blob.size) throw new Error('媒体文件为空');
      const objectUrl = URL.createObjectURL(blob);
      const ext = type === 'video'
        ? ((blob.type.split('/')[1] || 'mp4').split(';')[0])
        : ((blob.type.split('/')[1] || 'jpg').split(';')[0]);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `pengshan-${Date.now()}.${ext}`;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    } catch (error) {
      // 跨域存储未开放 CORS 时不跳转浏览器，保留站内预览供用户长按保存。
      if (type === 'image') setLiveItem({ type: 'save-preview', url });
      else alert('当前媒体服务器未允许直接下载，请联系管理员检查文件跨域下载设置。');
    }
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
          <video src={m.url} controls preload="metadata" className="media-video" />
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

  return (
    <>
      <div className={`media-grid ${small ? 'media-small' : ''} ${stackedImages ? 'media-stacked' : ''}`}>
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
          <div className="image-modal-stage" onClick={(e) => e.stopPropagation()}>
            <img key={currentImage.url} className="image-swap" src={currentImage.url} alt={`帖子图片 ${previewIndex + 1}`} />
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
