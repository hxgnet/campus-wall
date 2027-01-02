const API_BASE = import.meta.env.VITE_API_BASE || '/api';
function submitAttachment(fields) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = `${API_BASE}/media/download-attachment`;
  form.enctype = 'multipart/form-data';
  form.style.display = 'none';
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = String(value ?? '');
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
  window.setTimeout(() => form.remove(), 3000);
}
export function downloadTextAttachment(content, filename, contentType = 'application/json;charset=utf-8') {
  if (typeof content !== 'string') throw new Error('导出内容无效');
  if (content.length > 55 * 1024 * 1024) throw new Error('文件超过服务器附件下载上限');
  submitAttachment({ content, filename, contentType });
}
export function downloadDataUrlAttachment(dataUrl, filename, contentType) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) throw new Error('媒体数据无效');
  if (dataUrl.length > 58 * 1024 * 1024) throw new Error('文件超过服务器附件下载上限');
  submitAttachment({ data: dataUrl, filename, contentType: contentType || '' });
}
export async function downloadBlobAttachment(blob, filename, contentType) {
  if (!(blob instanceof Blob)) throw new Error('本地媒体文件不可用');
  if (blob.size > 40 * 1024 * 1024) throw new Error('单个文件超过 40MB 下载上限');
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地媒体失败'));
    reader.readAsDataURL(blob);
  });
  downloadDataUrlAttachment(dataUrl, filename, contentType || blob.type);
}
