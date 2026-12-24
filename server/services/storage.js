// 通用文件存储适配器
// 优先级：Supabase Storage > 本地磁盘
// 调用方只需 saveFile(file, key)，file 为 multer 文件对象（含 buffer/originalname/mimetype）
const path = require('path');
const fs = require('fs');
const config = require('../config');


const provider = config.supabase.enabled ? 'supabase' : 'local';

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml', '.heic': 'image/heic', '.heif': 'image/heif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.3gp': 'video/3gpp', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.flv': 'video/x-flv', '.wmv': 'video/x-ms-wmv',
  '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg', '.ts': 'video/mp2t', '.mts': 'video/mp2t',
  '.m2ts': 'video/mp2t', '.ogv': 'video/ogg', '.vob': 'video/mpeg', '.asf': 'video/x-ms-asf', '.f4v': 'video/mp4',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.aac': 'audio/aac',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.amr': 'audio/amr',
};
const EXT_BY_MIME = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
  'image/heic': '.heic', 'image/heif': '.heif', 'image/bmp': '.bmp',
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/3gpp': '.3gp',
  'video/x-matroska': '.mkv', 'video/x-msvideo': '.avi', 'video/x-flv': '.flv',
  'video/x-ms-wmv': '.wmv', 'video/mpeg': '.mpg', 'video/mp2t': '.ts', 'video/ogg': '.ogv', 'video/x-ms-asf': '.asf',
  'audio/mp4': '.m4a', 'audio/mpeg': '.mp3', 'audio/aac': '.aac', 'audio/wav': '.wav',
  'audio/ogg': '.ogg', 'audio/amr': '.amr',
};
function extMime(filename) {
  return MIME[path.extname(String(filename || '')).toLowerCase()] || '';
}
function contentType(file) {
  const mime = file && file.mimetype;
  // WebView 系统相机常见空 MIME / octet-stream，改按扩展名推断，避免存成无法预览的二进制
  if (mime && mime !== 'application/octet-stream') return mime;
  if (file && file.originalname) return extMime(file.originalname) || 'application/octet-stream';
  return 'application/octet-stream';
}
// 对象键缺少扩展名时补上，保证云端返回的 URL 与 Content-Type 可用于 <img>/<video>
function ensureExt(key, file) {
  const ext = path.extname(key);
  if (ext) return key;
  const mime = contentType(file);
  return key + (EXT_BY_MIME[mime] || '');
}
function fileBuffer(file) {
  if (file && file.buffer) return file.buffer;
  // 兼容传入路径的情况（旧调用）
  if (typeof file === 'string') return fs.readFileSync(file);
  return file;
}
function fileName(file) {
  if (file && file.originalname) return file.originalname;
  if (typeof file === 'string') return path.basename(file);
  return 'file';
}

async function uploadSupabase(file, key) {
  const base = config.supabase.url.replace(/\/+$/, '');
  const objectPath = key.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`${base}/storage/v1/object/${config.supabase.bucket}/${objectPath}`, {
    method: 'POST',
    headers: {
      apikey: config.supabase.serviceKey,
      Authorization: `Bearer ${config.supabase.serviceKey}`,
      'Content-Type': contentType(file),
      'x-upsert': 'true',
    },
    body: fileBuffer(file),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase 上传失败(${res.status}): ${text.slice(0, 200)}`);
  }
  return `${base}/storage/v1/object/public/${config.supabase.bucket}/${objectPath}`;
}

/**
 * 保存上传的文件
 * @param {object} file multer 文件对象（含 buffer/originalname/mimetype）或本地路径字符串
 * @param {string} key 对象键，如 posts/xxx.jpg
 * @returns {Promise<string>} 可访问 URL（云端）或 /uploads/xxx（本地）
 */
async function saveFile(file, key) {
  const safeKey = ensureExt(key, file);
  if (provider === 'supabase') {
    return await uploadSupabase(file, safeKey);
  }
  // 本地存储：写入 uploads 目录
  const buf = fileBuffer(file);
  const filename = path.basename(safeKey);
  const target = path.join(config.uploadsDir || '/tmp/uploads', filename);
  fs.writeFileSync(target, buf);
  return '/uploads/' + filename;
}

/**
 * 根据 URL 删除文件（本地或云端）
 */
async function deleteByUrl(url, uploadsDir) {
  if (!url) return;
  if (url.startsWith('/uploads/')) {
    const filename = path.basename(decodeURIComponent(url.slice('/uploads/'.length)));
    if (!filename || filename === '.' || filename === '..') throw new Error('无效的本地文件路径');
    const target = path.join(uploadsDir || config.uploadsDir || '/tmp/uploads', filename);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    return;
  }
  if (provider === 'supabase') {
    const base = config.supabase.url.replace(/\\/+$/, '');
    const prefix = `${base}/storage/v1/object/public/${config.supabase.bucket}/`;
    if (!url.startsWith(prefix)) return; // 不删除站外或其他 bucket 的资源
    const rawPath = url.slice(prefix.length);
    const objectPath = rawPath.split('/').map((part) => encodeURIComponent(decodeURIComponent(part))).join('/');
    const response = await fetch(`${base}/storage/v1/object/${config.supabase.bucket}/${objectPath}`, {
      method: 'DELETE',
      headers: {
        apikey: config.supabase.serviceKey,
        Authorization: `Bearer ${config.supabase.serviceKey}`,
      },
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`云端文件删除失败(${response.status}): ${detail.slice(0, 180)}`);
    }
  }
}

module.exports = {
  saveFile,
  deleteByUrl,
  provider,
  remoteEnabled: provider !== 'local',
};
