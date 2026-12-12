// 兼容 Android WebView、普通浏览器和非安全上下文。
// 优先在点击手势内同步执行选区复制，避免 await 后丢失浏览器的用户手势授权。
export async function copyToClipboard(value) {
  const text = String(value ?? '');
  if (!text) return false;

  const activeElement = document.activeElement;
  let field;
  try {
    field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.setAttribute('aria-hidden', 'true');
    Object.assign(field.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '2px',
      height: '2px',
      padding: '0',
      border: '0',
      outline: '0',
      opacity: '0.01',
      fontSize: '16px',
      zIndex: '-1',
      pointerEvents: 'none',
    });
    document.body.appendChild(field);
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, field.value.length);

    // execCommand 必须尽量在原始点击事件的同步调用栈中执行。
    if (document.execCommand?.('copy')) return true;
  } catch {
    // 继续尝试 Clipboard API。
  } finally {
    field?.remove();
    try {
      if (activeElement?.isConnected && typeof activeElement.focus === 'function') {
        activeElement.focus({ preventScroll: true });
      }
    } catch {}
  }

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  return false;
}
