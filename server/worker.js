// Cloudflare Worker 入口：手动适配 Express 到 Workers fetch 生命周期
import { IncomingMessage, ServerResponse } from 'node:http';

// ESM 环境下 __dirname 不存在，补一个
globalThis.__dirname = '.';
globalThis.__filename = 'worker.js';

let cachedApp = null;

async function getApp(env) {
  if (cachedApp) return cachedApp;
  for (const k of Object.keys(env)) process.env[k] = env[k];
  const { default: app } = await import('./index.js');
  await app.ready;
  cachedApp = app;
  return app;
}

// 将 Web Request 转为 Node IncomingMessage，并捕获 ServerResponse 输出为 Web Response
async function runExpress(app, request) {
  const url = new URL(request.url);
  const headers = {};
  for (const [k, v] of request.headers) headers[k] = v;

  const req = new IncomingMessage(null);
  req.method = request.method;
  req.url = url.pathname + url.search;
  req.headers = headers;
  req.httpVersionMajor = 1;
  req.httpVersionMinor = 1;
  req.httpVersion = '1.1';

  const res = new ServerResponse(req);
  const chunks = [];
  let ended = false;
  let responseResolve;
  const responsePromise = new Promise((r) => { responseResolve = r; });
  const finish = () => {
    if (ended) return;
    ended = true;
    const body = chunks.length ? Buffer.concat(chunks) : null;
    const outHeaders = {};
    for (const [k, v] of Object.entries(res.getHeaders())) {
      outHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v);
    }
    responseResolve(new Response(body, { status: res.statusCode, headers: outHeaders }));
  };
  res.write = (chunk, encoding, cb) => {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    if (typeof cb === 'function') cb();
    return true;
  };
  res.end = (chunk, encoding, cb) => {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    if (typeof cb === 'function') cb();
    finish();
    return res;
  };

  // 先完整读取请求体
  let bodyBuf = null;
  if (request.body) {
    const reader = request.body.getReader();
    const bodyChunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bodyChunks.push(value);
    }
    bodyBuf = bodyChunks.length ? Buffer.concat(bodyChunks) : null;
  }

  const ct = (headers['content-type'] || '').toLowerCase();
  const isMultipart = ct.includes('multipart/form-data');

  if (isMultipart) {
    // multipart 交给 multer 解析：把请求体灌进 IncomingMessage 流
    if (bodyBuf) req.push(bodyBuf);
    req.push(null);
    req.body = {};
  } else {
    // JSON / urlencoded：在适配器内直接解析，并删除 content-type/content-length，
    // 让 express.json()/urlencoded() 的 shouldParse/hasBody 判定为 false 从而跳过，
    // 避免它重新从已被消费的流读取导致 req.body 被清空或覆盖。
    if (bodyBuf && bodyBuf.length > 0) {
      try {
        if (ct.includes('application/json')) {
          req.body = JSON.parse(bodyBuf.toString('utf8'));
        } else if (ct.includes('application/x-www-form-urlencoded')) {
          const params = new URLSearchParams(bodyBuf.toString('utf8'));
          req.body = Object.fromEntries(params);
        } else {
          req.body = bodyBuf;
        }
      } catch {
        req.body = {};
      }
    } else {
      req.body = {};
    }
    delete req.headers['content-type'];
    delete req.headers['content-length'];
    delete req.headers['transfer-encoding'];
  }

  app(req, res);
  return responsePromise;
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const method = request.method.toUpperCase();

      // 只返回配置是否存在与依赖是否可用，不返回任何密钥、连接串或底层错误详情。
      if (method === 'GET' && url.pathname === '/__diagnostics') {
        const config = {
          databaseUrlConfigured: !!env.DATABASE_URL,
          supabaseUrlConfigured: !!env.SUPABASE_URL,
          serviceKeyConfigured: !!env.SUPABASE_SERVICE_KEY,
          jwtSecretConfigured: !!env.JWT_SECRET,
        };
        let databaseQueryOk = false;
        let failure = null;
        try {
          const app = await getApp(env);
          await app.db.runInRequestContext(() => app.db.prepare('SELECT 1 AS ok').get());
          databaseQueryOk = true;
        } catch (err) {
          const message = String(err && err.message || '').toLowerCase();
          if (!config.databaseUrlConfigured) failure = 'database_url_missing';
          else if (/timeout|timed out|etimedout/.test(message)) failure = 'database_connection_timeout';
          else if (/password authentication|authentication failed|28p01/.test(message)) failure = 'database_authentication_failed';
          else failure = 'database_initialization_failed';
        }
        let supabaseAuthReachable = false;
        if (config.supabaseUrlConfigured && config.serviceKeyConfigured) {
          try {
            const base = String(env.SUPABASE_URL).replace(/\/+$/, '');
            const probe = await fetch(base + '/auth/v1/settings', {
              headers: { apikey: env.SUPABASE_SERVICE_KEY },
              signal: AbortSignal.timeout(5000),
            });
            supabaseAuthReachable = probe.ok;
          } catch { supabaseAuthReachable = false; }
        }
        const ok = databaseQueryOk && config.supabaseUrlConfigured && config.serviceKeyConfigured;
        return new Response(JSON.stringify({
          status: ok ? 'ok' : 'degraded',
          worker: env.CF_PAGES ? 'campus-wall' : undefined,
          ...config,
          databaseQueryOk,
          supabaseAuthReachable,
          failure,
        }), {
          status: ok ? 200 : 503,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }

      // 统一附件下载入口：所有本机生成的数据/媒体均由服务器返回 attachment，兼容 Android WebView。
      if (method === 'POST' && url.pathname === '/api/media/download-attachment') {
        let form;
        try { form = await request.formData(); } catch { return new Response('无效的附件请求', { status: 400 }); }
        const requestedName = String(form.get('filename') || 'campus-wall-export');
        const requestedType = String(form.get('contentType') || 'application/octet-stream').slice(0, 120);
        const dataUrl = String(form.get('data') || '');
        const content = form.get('content');
        let bytes;
        let contentType = requestedType;
        if (dataUrl) {
          if (dataUrl.length > 58 * 1024 * 1024 || !/^data:[^;,]+;base64,/i.test(dataUrl)) {
            return new Response('媒体数据无效或文件过大', { status: 413 });
          }
          const comma = dataUrl.indexOf(',');
          const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || requestedType;
          let binary;
          try { binary = atob(dataUrl.slice(comma + 1)); } catch { return new Response('媒体编码无效', { status: 400 }); }
          if (!binary.length || binary.length > 40 * 1024 * 1024) return new Response('文件超过 40MB 限制', { status: 413 });
          bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          contentType = mime;
        } else if (typeof content === 'string') {
          if (content.length > 55 * 1024 * 1024) return new Response('导出文件过大', { status: 413 });
          bytes = new TextEncoder().encode(content);
          if (bytes.length > 40 * 1024 * 1024) return new Response('导出文件超过 40MB 限制', { status: 413 });
        } else {
          return new Response('缺少附件内容', { status: 400 });
        }
        const filename = requestedName.split('/').join('_').split('\\').join('_').replaceAll('\r', '_').replaceAll('\n', '_').replaceAll('"', '_').slice(0, 120) || 'campus-wall-export';
        const asciiName = Array.from(filename).map(ch => { const code = ch.charCodeAt(0); return code >= 32 && code <= 126 ? ch : '_'; }).join('');
        const headers = new Headers();
        headers.set('Content-Type', contentType);
        headers.set('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
        headers.set('Content-Length', String(bytes.length));
        headers.set('Cache-Control', 'private, no-store');
        headers.set('X-Content-Type-Options', 'nosniff');
        return new Response(bytes, { status: 200, headers });
      }

      // 二维码 PNG 下载：通过真实 HTTP attachment 响应交给 Android WebView 下载器，确保文件名和 .png 后缀不丢失。
      if (method === 'POST' && url.pathname === '/api/media/download-png') {
        let form;
        try { form = await request.formData(); } catch { return new Response('无效的下载请求', { status: 400 }); }
        const dataUrl = String(form.get('data') || '');
        const requestedName = String(form.get('filename') || 'pengshan-qr.png');
        if (!dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > 12 * 1024 * 1024) {
          return new Response('PNG 数据无效或文件过大', { status: 400 });
        }
        const encoded = dataUrl.slice(dataUrl.indexOf(',') + 1);
        let binary;
        try { binary = atob(encoded); } catch { return new Response('PNG 编码无效', { status: 400 }); }
        if (!binary.length || binary.length > 8 * 1024 * 1024) return new Response('PNG 文件过大', { status: 413 });
        const signature = [137, 80, 78, 71, 13, 10, 26, 10];
        if (!signature.every((value, index) => binary.charCodeAt(index) === value)) {
          return new Response('PNG 文件签名校验失败', { status: 400 });
        }
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        const baseName = requestedName.replace(/[\\/\r\n"\\]/g, '_').replace(/\.png$/i, '').slice(0, 80) || 'pengshan-qr';
        const filename = baseName + '.png';
        const asciiName = Array.from(filename).map(ch => { const code = ch.charCodeAt(0); return code >= 32 && code <= 126 ? ch : '_'; }).join('');
        const headers = new Headers();
        headers.set('Content-Type', 'image/png');
        headers.set('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
        headers.set('Content-Length', String(bytes.length));
        headers.set('Cache-Control', 'no-store');
        headers.set('X-Content-Type-Options', 'nosniff');
        return new Response(bytes, { status: 200, headers });
      }

      // 站内媒体下载代理：只允许读取本站配置的 Supabase 公共存储桶，避免跨域下载失败及开放代理风险。
      if (method === 'GET' && url.pathname === '/api/media/download') {
        const source = url.searchParams.get('url');
        const supabaseBase = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
        const configuredBucket = String(env.SUPABASE_BUCKET || '').trim();
        const allowedBuckets = new Set([configuredBucket, 'campus-images', 'szxyq-images'].filter(Boolean));
        if (!source || !supabaseBase || !allowedBuckets.size) return new Response('下载配置不可用', { status: 503 });
        let target;
        try { target = new URL(source); } catch { return new Response('无效媒体地址', { status: 400 }); }
        const expected = new URL(supabaseBase);
        const allowedPath = [...allowedBuckets].some(bucket => {
          const encodedBucket = encodeURIComponent(bucket);
          return [
            `/storage/v1/object/public/${encodedBucket}/`,
            `/storage/v1/object/sign/${encodedBucket}/`,
            `/storage/v1/object/authenticated/${encodedBucket}/`,
          ].some(prefix => target.pathname.startsWith(prefix));
        });
        if (target.origin !== expected.origin || !allowedPath) {
          return new Response('不允许下载该媒体地址', { status: 403 });
        }
        const upstreamHeaders = new Headers();
        if (request.headers.get('Range')) upstreamHeaders.set('Range', request.headers.get('Range'));
        if (target.pathname.includes('/storage/v1/object/authenticated/')) {
          if (env.SUPABASE_SERVICE_KEY) {
            upstreamHeaders.set('apikey', env.SUPABASE_SERVICE_KEY);
            upstreamHeaders.set('Authorization', `Bearer ${env.SUPABASE_SERVICE_KEY}`);
          }
        }
        const upstream = await fetch(target.toString(), { headers: upstreamHeaders });
        if (!upstream.ok && upstream.status !== 206) return new Response('媒体下载失败', { status: upstream.status });
        const rawName = decodeURIComponent(target.pathname.split('/').pop() || 'media');
        const requestedName = url.searchParams.get('filename') || rawName;
        const safeName = requestedName.split('/').join('_').split('\\').join('_').replaceAll('\r', '_').replaceAll('\n', '_').replaceAll('"', '_').slice(0, 120) || rawName;
        const headers = new Headers();
        headers.set('Content-Type', upstream.headers.get('Content-Type') || 'application/octet-stream');
        const asciiName = Array.from(safeName).map(ch => { const code = ch.charCodeAt(0); return code >= 32 && code <= 126 ? ch : '_'; }).join('');
        headers.set('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
        headers.set('Cache-Control', 'private, no-store');
        if (upstream.headers.get('Content-Length')) headers.set('Content-Length', upstream.headers.get('Content-Length'));
        if (upstream.headers.get('Content-Range')) headers.set('Content-Range', upstream.headers.get('Content-Range'));
        if (upstream.headers.get('Accept-Ranges')) headers.set('Accept-Ranges', upstream.headers.get('Accept-Ranges'));
        return new Response(upstream.body, { status: upstream.status, headers });
      }
      const isPublicRead = method === 'GET' && (
        url.pathname === '/api/categories' ||
        url.pathname === '/api/posts' ||
        url.pathname === '/api/posts/hot' ||
        url.pathname === '/api/posts/pinned'
      );
      // 公共内容在 Cloudflare 边缘缓存短暂保存，避免每次打开首页都重新建立
      // Supabase TCP/TLS 连接；不缓存登录态、私信、钱包等任何私人接口。
      const cache = isPublicRead && typeof caches !== 'undefined' ? caches.default : null;
      const cacheKey = cache ? new Request(request.url, { method: 'GET' }) : null;
      if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit) return hit;
      }
      const app = await getApp(env);
      // 每个请求使用独立数据库连接池：Workers 的 TCP socket 不能跨请求复用，
      // 复用失效 socket 会导致查询异常（线上表现为 1101 / 超时）。
      const response = await app.db.runInRequestContext(() => runExpress(app, request));
      if (cache && response.ok) {
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'public, max-age=0, s-maxage=20');
        const cachedResponse = new Response(response.clone().body, {
          status: response.status, statusText: response.statusText, headers,
        });
        ctx.waitUntil(cache.put(cacheKey, cachedResponse));
      }
      return response;
    } catch (err) {
      const detail = err && err.stack ? err.stack : String(err && err.message || err);
      console.error('[worker] 请求失败:', detail);
      return new Response(
        JSON.stringify({ error: '服务繁忙，请稍后重试' }),
        { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }
  },
};
