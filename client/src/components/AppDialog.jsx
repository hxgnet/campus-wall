import { useEffect, useRef, useState } from 'react';
import Portal from './Portal.jsx';

// 全局应用内弹窗：替换浏览器原生 alert / confirm / prompt，
// 统一使用站内弹窗样式，避免出现 HTML 原生对话框。
let current = null;
const queue = [];
const listeners = new Set();

function publish() {
  listeners.forEach((fn) => fn(current));
}

function open(dialog) {
  if (current) queue.push(dialog);
  else { current = dialog; publish(); }
}

function settle(accepted, value) {
  const dialog = current;
  current = queue.shift() || null;
  publish();
  if (!dialog) return;
  if (dialog.type === 'prompt') dialog.resolve(accepted ? value : null);
  else if (dialog.type === 'confirm') dialog.resolve(accepted);
  else dialog.resolve(undefined);
}

export function appAlert(message, options = {}) {
  return new Promise((resolve) => {
    open({
      type: 'alert',
      title: options.title || '提示',
      message: String(message ?? ''),
      okText: options.okText || '知道了',
      resolve,
    });
  });
}

export function appConfirm(message, options = {}) {
  return new Promise((resolve) => {
    open({
      type: 'confirm',
      title: options.title || '请确认',
      message: String(message ?? ''),
      okText: options.okText || '确定',
      cancelText: options.cancelText || '取消',
      danger: !!options.danger,
      resolve,
    });
  });
}

export function appPrompt(message, defaultValue = '', options = {}) {
  return new Promise((resolve) => {
    open({
      type: 'prompt',
      title: options.title || '请输入',
      message: String(message ?? ''),
      defaultValue: defaultValue == null ? '' : String(defaultValue),
      placeholder: options.placeholder || '',
      inputType: options.inputType || 'text',
      inputMode: options.inputMode || undefined,
      maxLength: options.maxLength || undefined,
      okText: options.okText || '确定',
      cancelText: options.cancelText || '取消',
      resolve,
    });
  });
}

// 模块加载时立即接管 alert，保证任何位置的调用都走站内弹窗
if (typeof window !== 'undefined' && !window.__appDialogAlert) {
  window.__appDialogAlert = true;
  window.alert = (message) => { appAlert(message); };
}

export function AppDialogHost() {
  const [dialog, setDialog] = useState(current);
  const [value, setValue] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    const sync = (next) => setDialog(next);
    listeners.add(sync);
    sync(current);
    return () => { listeners.delete(sync); };
  }, []);

  useEffect(() => {
    if (dialog?.type === 'prompt') {
      setValue(dialog.defaultValue || '');
      const timer = setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 30);
      return () => clearTimeout(timer);
    }
    setValue('');
    return undefined;
  }, [dialog]);

  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        settle(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog]);

  if (!dialog) return null;

  const canCancel = dialog.type !== 'alert';

  return (
    <Portal>
      <div
        className="modal-overlay app-dialog-overlay"
        onClick={() => { if (canCancel) settle(false); }}
      >
        <div
          className="modal-card app-dialog"
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-title">{dialog.title}</div>
          <div className="app-dialog-message">{dialog.message}</div>
          {dialog.type === 'prompt' ? (
            <form onSubmit={(e) => { e.preventDefault(); settle(true, value); }}>
              <input
                ref={inputRef}
                className="form-input app-dialog-input"
                type={dialog.inputType || 'text'}
                inputMode={dialog.inputMode}
                maxLength={dialog.maxLength}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={dialog.placeholder}
              />
              <div className="app-dialog-actions">
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => settle(false)}>
                  {dialog.cancelText}
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                  {dialog.okText}
                </button>
              </div>
            </form>
          ) : (
            <div className="app-dialog-actions">
              {dialog.type === 'confirm' && (
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => settle(false)}>
                  {dialog.cancelText}
                </button>
              )}
              <button
                type="button"
                className={`btn ${dialog.danger ? 'btn-danger' : 'btn-primary'}`}
                style={{ flex: 1 }}
                onClick={() => settle(true)}
              >
                {dialog.okText}
              </button>
            </div>
          )}
        </div>
      </div>
    </Portal>
  );
}
