// Supabase Auth (GoTrue) 客户端 —— 仅服务端使用，service_role key 永不暴露给前端。
// 邮箱注册/登录的密码校验委托给 Supabase Auth；本应用只校验通过后签发自己的 JWT。
// 实名注册（无邮箱）不走这里，仍由应用自管。
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';

function isEnabled() {
  return !!(SUPABASE_URL && SERVICE_KEY);
}

// 从 GoTrue 错误响应里提取可读信息（不同端点返回结构不一致）
function errMessage(body, fallback) {
  if (!body) return fallback;
  return body.msg || body.error_description || body.error || body.message || fallback;
}

async function goTrue(method, path, body) {
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
  };
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, init);
  } catch (e) {
    throw new Error(`Supabase Auth 网络错误: ${e.message}`);
  }
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 200) }; }
  if (!res.ok) {
    const msg = errMessage(data, `Supabase Auth 请求失败(${res.status})`);
    const err = new Error(msg);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

// 邮箱 + 密码登录。返回 { ok:true, user } 或 { ok:false, reason, message }
// reason: 'not_confirmed' | 'invalid' | 'other'
async function signIn(email, password) {
  try {
    const data = await goTrue('POST', '/token?grant_type=password', { email, password });
    const user = data.user || data;
    return { ok: true, user: { id: user.id, email: user.email, email_confirmed_at: user.email_confirmed_at } };
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    let reason = 'other';
    if (msg.includes('not confirmed')) reason = 'not_confirmed';
    else if (msg.includes('invalid login credentials') || msg.includes('invalid_grant')) reason = 'invalid';
    return { ok: false, reason, message: e.message };
  }
}

// 邮箱注册。开启确认时：成功后返回 user 且 confirmed=false，Supabase 自动发确认邮件。
// 返回 { ok:true, user, confirmed }；重复注册会抛错（message 含 already registered）。
async function signup(email, password) {
  const data = await goTrue('POST', '/signup', { email, password });
  const user = data.user || data;
  // 确认关闭时 signup 会直接返回 access_token，视为已确认可登录
  const confirmed = !!(data.access_token || user.email_confirmed_at);
  return { ok: true, user: { id: user.id, email: user.email, email_confirmed_at: user.email_confirmed_at }, confirmed };
}

// 管理员建号（service key）：email_confirm=true，免确认。若该邮箱已存在则取出并更新密码。
// 用于老用户迁移：登录后强制设置新密码时调用。
async function adminUpsertUser(email, password) {
  let user;
  try {
    user = await goTrue('POST', '/admin/users', { email, password, email_confirm: true });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (!msg.includes('already registered') && !msg.includes('already exists') && !msg.includes('user already')) {
      throw e;
    }
    // 已存在：查出来并更新密码
    const list = await goTrue('GET', `/admin/users?email=${encodeURIComponent(email)}`);
    const existing = (list && list.users && list.users[0]) || null;
    if (!existing) throw e;
    user = await goTrue('PUT', `/admin/users/${existing.id}`, { password });
  }
  return { ok: true, user: { id: user.id, email: user.email } };
}

// 邮箱注册（直接确认，不发送确认邮件）：使用 service key 创建已确认用户，
// 避免 Supabase 邮件频率限制或收不到邮件导致注册后无法登录。
async function signupConfirmed(email, password) {
  const user = await goTrue('POST', '/admin/users', { email, password, email_confirm: true });
  return { ok: true, user: { id: user.id, email: user.email }, confirmed: true };
}

// 删除 Supabase Auth 用户：优先按 supabase_uid，缺失时按邮箱查找后删除。
// 找不到（404）视为已删除，保证注销流程可重复执行。
async function adminDeleteUser({ id, email } = {}) {
  let targetId = id || null;
  if (!targetId && email) {
    try {
      const list = await goTrue('GET', `/admin/users?email=${encodeURIComponent(email)}`);
      const existing = (list && list.users && list.users[0]) || null;
      if (existing) targetId = existing.id;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  if (!targetId) return { ok: true, deleted: false };
  try {
    await goTrue('DELETE', `/admin/users/${targetId}`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  return { ok: true, deleted: true };
}

module.exports = { isEnabled, signIn, signup, signupConfirmed, adminUpsertUser, adminDeleteUser };
