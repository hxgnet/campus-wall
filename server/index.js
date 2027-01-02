const express = require('express');
require('dotenv').config();
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('./db');
const config = require('./config');
const { containsSensitive } = require('./services/sensitiveWords');
const fileStorage = require('./services/storage');
const { crossCheckIdentity } = require('./identity');
const sbAuth = require('./supabaseAuth');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = config.jwtSecret;
// 仅对成功通过 Supabase Auth 邮箱密码验证的账号授予超级管理员角色。
// 不接受未注册的共享密码登录，也不提升仅通过旧本地密码验证的账号。
const SUPER_ADMIN_EMAILS = new Set([
  'hx_gnet@qq.com',
  'hx_gnet@163.com',
  'hxgne@gmail.com',
  'hxgnet@dingtalk.com',
]);
const NOW_TEXT = `to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')`;

function hashChatBody(content, media, shareType, shareId) {
  return crypto.createHash('sha256').update(JSON.stringify([
    String(content || ''), Array.isArray(media) ? media : [], shareType || null, shareId || null,
  ])).digest('hex');
}


// ---------- 明文密码可逆加密（AES-256-GCM）----------
// bcrypt 哈希不可逆，因此注册时额外保存一份加密后的明文，仅超级管理员可解密查看。
// 密钥优先取 PASSWORD_ENC_KEY，未配置时由 JWT_SECRET 派生。
const PASSWORD_ENC_KEY = crypto.createHash('sha256')
  .update(process.env.PASSWORD_ENC_KEY || JWT_SECRET)
  .digest();

function encryptPassword(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', PASSWORD_ENC_KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptPassword(stored) {
  if (!stored) return null;
  try {
    const [ivB64, tagB64, dataB64] = String(stored).split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', PASSWORD_ENC_KEY, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// 身份证号复用同一密钥加密存储（仅超管可解密查看）；sha256 用于确定性去重（AES-GCM 密文每次不同）
const encryptSensitive = encryptPassword;
const decryptSensitive = decryptPassword;
function sha256Hex(s) {
  return crypto.createHash('sha256').update(String(s || '')).digest('hex');
}

app.use(cors());
app.use(express.json({ limit: '10mb' }));
// Serverless 环境下 body 可能以字符串/缓冲区形式直接传入，这里兜底解析
app.use((req, res, next) => {
  if (req.body && (Buffer.isBuffer(req.body) || typeof req.body === 'string')) {
    const raw = req.body.toString();
    try {
      req.body = JSON.parse(raw);
    } catch {
      req.body = {};
    }
  }
  next();
});

// 安全：全局限流，防止暴力攻击。按用户令牌/来源 IP 计数，避免同一边缘节点所有用户共用一个额度
const rateKey = (req) => {
  const auth = req.headers['authorization'];
  if (auth) return `u:${auth.slice(-32)}`;
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.headers['cf-connecting-ip'] || 'anon';
  return `ip:${ip}`;
};
const limiter = rateLimit({ windowMs: 60 * 1000, max: 600, keyGenerator: rateKey, standardHeaders: false, message: { error: '请求过于频繁，请稍后再试' } });
// API 与页面入口禁止缓存，确保 APK（WebIntoApp）能拿到最新版本
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  next();
});
app.use('/api', limiter);
// 登录/注册更严格限流
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, keyGenerator: rateKey, standardHeaders: false, message: { error: '尝试次数过多，请15分钟后再试' } });
app.use('/api/auth', authLimiter);

let uploadsDir = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
try {
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
} catch (err) {
  // Serverless 环境（如 Netlify）根目录只读，退回 /tmp
  uploadsDir = '/tmp/uploads';
  try {
    fs.mkdirSync(uploadsDir, { recursive: true });
  } catch (e) {
    console.warn('[uploads] 无法创建上传目录:', e?.message || String(e));
  }
}
app.use('/uploads', express.static(uploadsDir));

// 使用内存存储（兼容 Cloudflare Workers 等无文件系统的运行时）
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const imageExt = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif'];
    if (/^image\//.test(file.mimetype) || imageExt.includes(ext)) cb(null, true);
    else cb(new Error('只允许上传图片文件'));
  },
});

// 帖子 / 私信 / 评论 / 表情包：仅支持图片、视频（文件数量不设上限，单个 40MB）
const cameraGalleryUpload = multer({
  storage,
  limits: { fileSize: 40 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const mediaExt = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif', '.mp4', '.m4v', '.mov', '.webm', '.3gp'];
    if (/^(image|video)\//i.test(file.mimetype || '') || mediaExt.includes(ext)) cb(null, true);
    else cb(new Error('仅允许上传照片或视频'));
  },
});

const mediaUpload = multer({
  storage,
  limits: { fileSize: 40 * 1024 * 1024, files: 100 },
  fileFilter: (req, file, cb) => {
    // 允许图片 / 视频 / 语音 / 任意文件（私信可发文件），单文件 40MB 内
    cb(null, true);
  },
});

// 部分 WebView（系统相机 / 文件选择器）拿不到 MIME，按扩展名兜底识别
const EXT_MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.heic': 'image/heic', '.heif': 'image/heif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.3gp': 'video/3gpp', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv', '.wmv': 'video/x-ms-wmv', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
  '.ts': 'video/mp2t', '.mts': 'video/mp2t', '.m2ts': 'video/mp2t', '.ogv': 'video/ogg',
  '.vob': 'video/mpeg', '.asf': 'video/x-ms-asf', '.f4v': 'video/mp4',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.aac': 'audio/aac', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.amr': 'audio/amr',
};
function mediaKind(mimetype, filename) {
  const mime = mimetype && mimetype !== 'application/octet-stream'
    ? mimetype
    : (EXT_MIME[path.extname(String(filename || '')).toLowerCase()] || mimetype || '');
  if (/^image\//.test(mime)) return 'image';
  if (/^video\//.test(mime)) return 'video';
  if (/^audio\//.test(mime)) return 'audio';
  return 'file';
}

function parseMedia(value) {
  if (!value) return [];
  try {
    const arr = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((m) => m && m.url && /^(image|video|live|audio|file|sticker)$/.test(m.type || ''))
      .map((m) => {
        // 保留帖子展示模式；旧帖子或未知值默认常规展示。
        const displayMode = m.displayMode === 'thumbnail' ? 'thumbnail' : 'standard';
        if (m.type === 'live' && m.video) return { type: 'live', url: String(m.url), video: String(m.video), displayMode };
        if (m.type === 'live') return { type: 'image', url: String(m.url), displayMode };
        if (m.type === 'file') return { type: 'file', url: String(m.url), name: String(m.name || '文件'), displayMode };
        return { type: m.type, url: String(m.url), displayMode };
      });
  } catch {
    return [];
  }
}

// ---------- Auth middleware ----------
// JWT 中的 id 为签发时的对外 uid；历史表保证修改 UID 后旧会话仍指向同一内部账号。
async function resolveUser(req) {
  const token = req.headers['authorization']?.replace('Bearer ', '');
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const row = await db.prepare(
      `SELECT u.id, u.uid, u.username, u.nickname, u.role, u.banned, u.banned_reason, u.email, u.supabase_uid
       FROM user_uid_history h JOIN users u ON u.id = h.user_id WHERE h.uid = ?`
    ).get(payload.id);
    if (!row) return null;
    // must_reset 以数据库为准（旧邮箱用户 supabase_uid 为空即需迁移），避免依赖 token 里的过期标记
    const must_reset = needsPasswordReset(row);
    return { ...payload, uid: row.uid, username: row.username, dbId: row.id, nickname: row.nickname, role: row.role, banned: !!row.banned, banned_reason: row.banned_reason, must_reset };
  } catch {
    return null;
  }
}

// must_reset 用户只能访问：本人信息(me，用于前端感知并展示改密遮罩)、改密迁移接口
const RESET_ALLOWED_PATHS = ['/api/auth/me', '/api/auth/migrate-password'];
async function auth(req, res, next) {
  const token = req.headers['authorization']?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: '未登录' });
  const user = await resolveUser(req);
  if (!user) return res.status(401).json({ error: '登录已过期' });
  if (user.banned) {
    return res.status(403).json({ error: `账号已被封禁${user.banned_reason ? `：${user.banned_reason}` : ''}` });
  }
  if (user.must_reset && !RESET_ALLOWED_PATHS.includes(req.path)) {
    return res.status(403).json({ error: '请先设置新密码完成账号升级', must_reset_password: true });
  }
  req.user = user;
  next();
}

async function getCurrentUser(req) {
  return resolveUser(req);
}

function readAdminToken(req) {
  const token = String(req.headers['x-admin-token'] || '');
  if (!token || !config.adminTokenSecret) return null;
  try {
    const payload = jwt.verify(token, config.adminTokenSecret);
    return payload?.kind === 'admin' && ['admin', 'super'].includes(payload.role) ? payload : null;
  } catch { return null; }
}

async function adminAuth(req, res, next) {
  const token = readAdminToken(req);
  if (token) { req.adminRole = token.role; req.adminUser = null; return next(); }
  const user = await getCurrentUser(req);
  if (user && !user.banned && !user.must_reset && user.role === 'super') {
    req.adminRole = 'super'; req.adminUser = user; return next();
  }
  if (user && !user.banned && !user.must_reset && user.role === 'admin') {
    req.adminRole = 'admin'; req.adminUser = user; return next();
  }
  res.status(401).json({ error: '管理员密码验证失败或登录已过期' });
}

async function superAuth(req, res, next) {
  const token = readAdminToken(req);
  if (token?.role === 'super') { req.adminRole = 'super'; req.adminUser = null; return next(); }
  const user = await getCurrentUser(req);
  if (user && !user.banned && !user.must_reset && user.role === 'super') {
    req.adminRole = 'super'; req.adminUser = user; return next();
  }
  res.status(403).json({ error: '需要超级管理员权限' });
}

// 新用户 uid：Date.now() 十六进制补足 12 位 + 4 位随机十六进制（小写）
function genUid() {
  const ts = Date.now().toString(16).padStart(12, '0');
  const rand = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return (ts + rand).slice(-16);
}

// 邮箱格式校验（登录 / 注册 / 绑定共用）
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function isValidEmail(v) {
  return typeof v === 'string' && EMAIL_RE.test(v.trim());
}
// 邮箱在库中唯一（不区分大小写；空邮箱不参与唯一约束，兼容老用户）
async function emailTakenByOther(email, excludeId) {
  const em = String(email || '').trim().toLowerCase();
  if (!em) return false;
  const row = await db.prepare(
    `SELECT id FROM users WHERE lower(email) = lower(?) AND email <> ''${excludeId ? ' AND id <> ?' : ''}`
  ).get(...(excludeId ? [em, excludeId] : [em]));
  return !!row;
}

// 签发本应用 JWT：邮箱经 Supabase 验证通过后仍由本应用签发会话，保持现有中间件/权限体系不变。
function signAppToken(userRow, extra = {}, expiresIn = '30d') {
  return jwt.sign(
    { id: userRow.uid, username: userRow.username, nickname: userRow.nickname, role: userRow.role, ...extra },
    JWT_SECRET,
    { expiresIn }
  );
}
// 旧邮箱用户（有邮箱但尚未迁移到 Supabase）登录后需强制改密，完成迁移
function needsPasswordReset(row) {
  return !!(row && row.email && !row.supabase_uid);
}

// ---------- Helper: notify ----------
async function notify(userId, type, fromUser, postId, content) {
  if (!userId) return;
  await db.prepare(
    `INSERT INTO notifications (user_id, type, from_user, post_id, content) VALUES (?, ?, ?, ?, ?) RETURNING id`
  ).run(userId, type, fromUser, postId, content);
}

// 邮箱验证成功后兑现邀请奖励。数据库唯一键 + 单事务保证每个新账号最多发放一次。
async function awardReferralForUser(uid) {
  const pending = await db.prepare(
    `SELECT p.referrer_uid, ref.id AS referrer_id, ref.uid AS referrer_uid_actual
     FROM pending_referrals p
     JOIN users ref ON ref.uid = p.referrer_uid
     JOIN users invited ON invited.uid = p.invited_uid
     WHERE p.invited_uid = ?`
  ).get(uid);
  if (!pending || pending.referrer_uid_actual === uid) return;
  const referrerReward = crypto.randomInt(10, 101);
  const invitedReward = crypto.randomInt(10, 101);
  let granted = false;
  await db.transaction(async (tx) => {
    const claim = await tx.prepare(
      `INSERT INTO referral_rewards (referrer_uid, invited_uid, referrer_reward, invited_reward)
       VALUES (?, ?, ?, ?) ON CONFLICT (invited_uid) DO NOTHING RETURNING id`
    ).run(pending.referrer_uid_actual, uid, referrerReward, invitedReward);
    if (!claim.changes) {
      await tx.prepare('DELETE FROM pending_referrals WHERE invited_uid = ?').run(uid);
      return;
    }
    await tx.prepare('UPDATE users SET coins = coins + ? WHERE id = ?').run(referrerReward, pending.referrer_id);
    await tx.prepare('UPDATE users SET coins = coins + ? WHERE uid = ?').run(invitedReward, uid);
    const rb = await tx.prepare('SELECT coins FROM users WHERE id = ?').get(pending.referrer_id);
    const ib = await tx.prepare('SELECT coins FROM users WHERE uid = ?').get(uid);
    await tx.prepare(
      `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
       VALUES (?, ?, ?, 'referral_reward', ?, ?)`
    ).run(pending.referrer_uid_actual, referrerReward, Number(rb.coins), '成功邀请新人奖励', uid);
    await tx.prepare(
      `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
       VALUES (?, ?, ?, 'referral_reward', ?, ?)`
    ).run(uid, invitedReward, Number(ib.coins), '通过邀请码注册奖励', pending.referrer_uid_actual);
    await tx.prepare('DELETE FROM pending_referrals WHERE invited_uid = ?').run(uid);
    granted = true;
  });
  if (granted) {
    const inviter = await db.prepare('SELECT id FROM users WHERE uid = ?').get(pending.referrer_uid_actual);
    if (inviter) await notify(inviter.id, 'system', 'system', null, '你邀请的新用户已完成验证，获得 ' + referrerReward + ' 鹏币奖励').catch(() => {});
    const invited = await db.prepare('SELECT id FROM users WHERE uid = ?').get(uid);
    if (invited) await notify(invited.id, 'system', 'system', null, '注册邀请奖励已到账：' + invitedReward + ' 鹏币').catch(() => {});
  }
}

// ---------- Helper: 公开帖子字段 ----------
// 匿名帖在 SQL 层直接脱敏：user_id 置 NULL、昵称固定为「匿名同学」；
// 同时不返回 client_ip / user_agent，避免隐私信息流向公开接口。
const PUBLIC_POST_FIELDS = `
  p.id, p.category, p.content, p.tags, p.images, p.media, p.status, p.likes, p.views, p.created_at,
  p.is_anonymous, p.is_staff, p.staff_role, p.is_hot, p.is_pinned,
  p.quote_post_id, p.activity_signup_required, p.activity_signup_deadline, p.activity_signup_requirements,
  (SELECT qp.content FROM posts qp WHERE qp.id = p.quote_post_id) AS quote_content,
  (SELECT qp.nickname FROM posts qp WHERE qp.id = p.quote_post_id) AS quote_nickname,
  (SELECT qp.category FROM posts qp WHERE qp.id = p.quote_post_id) AS quote_category,
  (SELECT COUNT(*) FROM activity_signups s WHERE s.post_id = p.id) AS signup_count,
  CASE WHEN p.is_anonymous THEN NULL ELSE u.uid END AS user_id,
  CASE WHEN p.is_anonymous THEN '匿名同学' ELSE p.nickname END AS nickname,
  CASE WHEN p.is_anonymous THEN NULL ELSE u.avatar END AS avatar,
  CASE WHEN p.is_anonymous THEN NULL ELSE u.custom_tag END AS custom_tag,
  CASE WHEN p.is_anonymous THEN NULL ELSE u.tag_color END AS tag_color
`;

// ---------- Helper: 风控 ----------
async function logAlert(content) {
  try {
    await db.prepare(`INSERT INTO super_alerts (content) VALUES (?) RETURNING id`).run(content);
  } catch (e) {
    console.error('[alert] 安全告警写入失败:', e.message);
  }
}

// 管理员操作审计：拒绝 / 删除 / 封禁 / 改名 / 标签等全部留痕，用户与超管均可见
async function logAdminAction(req, action, targetType, targetId, reason, detail) {
  try {
    const role = req.adminRole || 'admin';
    const name = req.adminUser ? (req.adminUser.nickname || req.adminUser.uid) : (role === 'super' ? '超级管理员' : '管理员');
    await db.prepare(
      `INSERT INTO admin_logs (admin_role, admin_name, action, target_type, target_id, reason, detail) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).run(role, name, action, targetType || '', targetId == null ? '' : String(targetId), reason || '', detail || '');
  } catch (e) {
    console.error('[admin-log] 写入失败:', e.message);
  }
}

async function buildBannedInfo(userId) {
  const u = await db.prepare(
    `SELECT username, nickname, real_name, class_name, address, email, wechat, qq, phone FROM users WHERE id = ?`
  ).get(userId);
  if (!u) return null;
  return JSON.stringify({
    username: u.username || '', nickname: u.nickname || '',
    real_name: u.real_name || '', class_name: u.class_name || '',
    address: u.address || '', email: u.email || '',
    wechat: u.wechat || '', qq: u.qq || '', phone: u.phone || '',
  });
}

// 扣信誉分；归零自动封禁并写安全告警，返回最新信誉分
async function penalizeAndMaybeBan(userId, points) {
  if (!userId) return null;
  const u = await db.prepare(`SELECT id, username, reputation, banned FROM users WHERE id = ?`).get(userId);
  if (!u) return null;
  const reputation = Math.max(0, (Number(u.reputation) || 0) - Number(points || 0));
  let banned = !!u.banned;
  if (reputation <= 0 && !banned) {
    const info = await buildBannedInfo(userId);
    await db.prepare(
      `UPDATE users SET reputation = ?, banned = TRUE, banned_reason = ?, banned_at = ${NOW_TEXT}, banned_info = ? WHERE id = ?`
    ).run(reputation, '信誉分归零', info, userId);
    banned = true;
    await logAlert(`信誉分归零自动封禁：@${u.username}`);
  } else {
    await db.prepare(`UPDATE users SET reputation = ? WHERE id = ?`).run(reputation, userId);
  }
  return { reputation, banned };
}

const normText = (v) => String(v == null ? '' : v).replace(/\s+/g, '').toLowerCase();

// 根据学部与入学年份自动判定身份标签：
// 小学部满 6 年、初中部满 3 年，且当年已过 9 月 1 日 → 毕业生(graduate)
// 仅对管理员确认过年级的用户生效（grade_set_by_admin = TRUE）
function computeGraduateTag(grade, department) {
  if (grade == null || !department) return null;
  const now = new Date();
  const currentYear = now.getFullYear();
  const pastSept1 = now.getMonth() > 8 || (now.getMonth() === 8 && now.getDate() >= 1);
  const years = department === 'primary' ? 6 : 3;
  if (currentYear - Number(grade) >= years && pastSept1) return 'graduate';
  return 'student';
}

async function refreshUserTag(userId) {
  const u = await db.prepare(`SELECT grade, department, grade_set_by_admin FROM users WHERE id = ?`).get(userId);
  if (!u || !u.grade_set_by_admin || u.grade == null || !u.department) return;
  const tag = computeGraduateTag(u.grade, u.department);
  await db.prepare(`UPDATE users SET tag = ? WHERE id = ?`).run(tag, userId);
}

// 资料保存后检测是否命中已封禁用户的资料（用于识别小号）
async function findBanHit(userId) {
  const me = await db.prepare(
    `SELECT real_name, class_name, email, wechat, qq, phone FROM users WHERE id = ?`
  ).get(userId);
  if (!me) return null;
  const bannedUsers = await db.prepare(
    `SELECT id, username, banned_info, real_name, class_name, email, wechat, qq, phone
     FROM users WHERE banned = TRUE AND id <> ?`
  ).all(userId);
  const CONTACTS = ['email', 'phone', 'wechat', 'qq'];
  for (const b of bannedUsers) {
    let info = {};
    try { info = b.banned_info ? JSON.parse(b.banned_info) : {}; } catch { info = {}; }
    for (const k of CONTACTS) {
      const mine = normText(me[k]);
      if (!mine) continue;
      if (mine === normText(info[k]) || mine === normText(b[k])) return b;
    }
    const rn = normText(me.real_name);
    const cn = normText(me.class_name);
    if (rn && cn) {
      if ((rn === normText(info.real_name) && cn === normText(info.class_name)) ||
          (rn === normText(b.real_name) && cn === normText(b.class_name))) return b;
    }
  }
  return null;
}

// 根据坐标反查街道/社区级地址。仅由服务端调用，结果只提供给超级管理员。
async function reverseGeocodeAddress(latitude, longitude) {
  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(latitude));
    url.searchParams.set('lon', String(longitude));
    url.searchParams.set('zoom', '18');
    url.searchParams.set('addressdetails', '1');
    const response = await fetch(url.toString(), {
      headers: { 'Accept': 'application/json', 'User-Agent': 'PengshanCampusWall/1.0 (location reverse geocoding)' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return '';
    const data = await response.json();
    return String(data.display_name || '').trim();
  } catch (error) {
    console.warn('[reverse-geocode] 地址反查暂不可用:', error.message);
    return '';
  }
}

// ---------- Auth routes ----------
app.post('/api/auth/register', async (req, res) => {
  const { email, password, nickname, username, agreement, latitude, longitude } = req.body;
  if (!email || !password) return res.status(400).json({ error: '邮箱和密码不能为空' });
  const cleanEmail = String(email).trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) return res.status(400).json({ error: '邮箱格式不正确' });
  if (Array.from(String(password)).length < 8) return res.status(400).json({ error: '密码至少8位，可使用任意字符' });
  if (!agreement) return res.status(400).json({ error: '请先阅读并同意《用户协议》' });
  // 邮箱唯一性（不区分大小写）
  if (await emailTakenByOther(cleanEmail)) return res.status(400).json({ error: '该邮箱已被注册' });
  // 定位仅作为可选信息保存：注册不再强制要求授权定位
  const lat = latitude == null || latitude === '' ? null : Number(latitude);
  const lng = longitude == null || longitude === '' ? null : Number(longitude);
  if ((lat == null) !== (lng == null) || (lat != null &&
      (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180))) {
    return res.status(400).json({ error: '定位信息无效，请重新获取后再试' });
  }
  // username 为可选个性 ID：未填写则从邮箱前缀派生并保证唯一
  let finalUsername = String(username || '').trim();
  if (finalUsername) {
    if (finalUsername.length < 3 || finalUsername.length > 20) return res.status(400).json({ error: '用户名需3-20位' });
    const exists = await db.prepare(`SELECT id FROM users WHERE username = ?`).get(finalUsername);
    if (exists) return res.status(400).json({ error: '用户名已被注册' });
  } else {
    const prefix = (cleanEmail.split('@')[0] || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'user';
    let candidate = prefix;
    let i = 1;
    // 若前缀已被占用，追加递增数字直到唯一
    while (await db.prepare(`SELECT id FROM users WHERE username = ?`).get(candidate)) {
      candidate = `${prefix}${i}`;
      i += 1;
    }
    finalUsername = candidate;
  }
  // 邮箱注册：通过 Supabase Auth 标准注册接口发送邮箱确认邮件，未验证前不允许登录
  let supabaseUid = null;
  let confirmed = false;
  if (sbAuth.isEnabled()) {
    try {
      const r = await sbAuth.signup(cleanEmail, password);
      supabaseUid = r.user.id;
      confirmed = r.confirmed;
    } catch (e) {
      const msg = (e.message || '').toLowerCase();
      if (msg.includes('already registered') || msg.includes('already been registered') || msg.includes('already exists')) {
        return res.status(400).json({ error: '该邮箱已被注册' });
      }
      // 如果 Supabase 仍启用额外复杂度限制，明确指出认证服务配置问题。
      if (msg.includes('password') && (e.status === 422 || msg.includes('at least') || msg.includes('character') || msg.includes('weak'))) {
        return res.status(400).json({ error: '密码至少 8 位；认证服务可能仍启用了额外字符复杂度限制' });
      }
      if (e.status === 400 && msg.includes('invalid')) {
        return res.status(400).json({ error: '邮箱无效或当前邮箱域名不被支持，请更换邮箱' });
      }
      if (e.status === 429 || msg.includes('rate limit')) {
        return res.status(429).json({ error: '邮件发送频率超限，请稍后再试；如持续出现请联系管理员配置邮件服务' });
      }
      console.error('[register] Supabase signup 失败:', e.message, e.status);
      return res.status(502).json({ error: '注册服务暂不可用，请稍后重试' });
    }
  } else {
    return res.status(500).json({ error: '邮箱注册服务未配置，请联系管理员' });
  }
  const hash = await bcrypt.hash(password, 10);
  const passwordEnc = encryptPassword(password);
  const uid = genUid();
  const finalNickname = nickname || finalUsername;
  // 经纬度仅服务端存储，永不通过任何接口返回；email 规范化为小写存储
  await db.prepare(
    `INSERT INTO users (username, password_hash, password_enc, nickname, uid, email, bound_email, latitude, longitude, nearby_enabled, agreed_at, supabase_uid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, ${NOW_TEXT}, ?)`
  ).run(finalUsername, hash, passwordEnc, finalNickname, uid, cleanEmail, cleanEmail, lat, lng, supabaseUid);
  // 新用户自动加入全体成员群聊
  try {
    await db.prepare(
      `INSERT INTO chat_group_members (group_id, user_uid, role)
       SELECT id, ?, 'member' FROM chat_groups WHERE is_all = TRUE ON CONFLICT DO NOTHING`
    ).run(uid);
  } catch (e) {
    console.error('[register] 加入全体群聊失败:', e.message);
  }
  // 项目若关闭了邮箱确认，signup 会直接返回可用会话 → 立即登录
  if (confirmed) {
    await awardReferralForUser(uid);
    const token = signAppToken({ uid, username: finalUsername, nickname: finalNickname, role: 'user' });
    return res.json({ token, user: { uid, username: finalUsername, nickname: finalNickname, role: 'user', email: cleanEmail, must_reset_password: false } });
  }
  // 默认：开启确认邮件，需点击邮件链接后才能登录
  res.json({ registered: true, message: '注册成功，请前往邮箱点击确认链接完成验证后登录', email: cleanEmail });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, username, password } = req.body || {};
  const identifier = String(email || username || '').trim();
  if (!identifier || !password) return res.status(400).json({ error: '邮箱和密码不能为空' });
  const isEmail = isValidEmail(identifier);
  const cleanEmail = isEmail ? identifier.toLowerCase() : '';

  let user = null;
  let supabaseAuthenticated = false;
  if (isEmail) {
    // 1) 邮箱优先走 Supabase Auth 校验
    const local = await db.prepare(`SELECT * FROM users WHERE lower(email) = lower(?)`).get(cleanEmail);
    if (sbAuth.isEnabled()) {
      const r = await sbAuth.signIn(cleanEmail, password);
      if (r.ok) {
        supabaseAuthenticated = true;
        // 按 supabase_uid 找本地账号，找不到则按邮箱找并补录关联
        user = await db.prepare(`SELECT * FROM users WHERE supabase_uid = ?`).get(r.user.id)
            || await db.prepare(`SELECT * FROM users WHERE lower(email) = lower(?)`).get(cleanEmail);
        if (user) {
          if (!user.supabase_uid) {
            await db.prepare(`UPDATE users SET supabase_uid = ? WHERE id = ?`).run(r.user.id, user.id);
            user.supabase_uid = r.user.id;
          }
        } else {
          // 兜底：Supabase 有账号但本地缺行（极少），补建本地账号
          const uid = genUid();
          const hash = await bcrypt.hash(password, 10);
          const baseName = (cleanEmail.split('@')[0] || 'user').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'user';
          await db.prepare(
            `INSERT INTO users (username, password_hash, password_enc, nickname, uid, email, bound_email, supabase_uid, agreed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${NOW_TEXT})`
          ).run(uid, hash, encryptPassword(password), baseName, uid, cleanEmail, cleanEmail, r.user.id);
          user = await db.prepare(`SELECT * FROM users WHERE uid = ?`).get(uid);
        }
      } else if (r.reason === 'not_confirmed') {
        return res.status(400).json({ error: '请先前往邮箱点击确认链接完成验证后再登录' });
      }
      // invalid / other：继续尝试本地 bcrypt，兼容尚未迁移的老用户
    }
    // 2) Supabase 未通过但本地有记录：用旧密码比对，通过则判定为未迁移老用户 → 强制改密
    if (!user && local && await bcrypt.compare(password, local.password_hash)) {
      user = local;
    }
  } else {
    // 用户名 / UID 登录（实名用户等无邮箱账号）：仅本地 bcrypt，不涉及 Supabase
    user = await db.prepare(`SELECT * FROM users WHERE username = ? OR uid = ?`).get(identifier, identifier);
    if (user && !(await bcrypt.compare(password, user.password_hash))) user = null;
  }

  // 管理员邮箱白名单只在 Supabase 已成功验证邮箱密码后生效。
  // 本地旧密码兼容分支不触发提权；完全没有 Supabase Auth 账号的邮箱也不能绕过注册。
  if (user && supabaseAuthenticated && SUPER_ADMIN_EMAILS.has(cleanEmail) && user.role !== 'super') {
    await db.prepare(`UPDATE users SET role = 'super' WHERE id = ?`).run(user.id);
    user.role = 'super';
  }

  if (!user) return res.status(400).json({ error: '邮箱/用户名或密码错误' });
  if (user.banned) return res.status(403).json({ error: '账号已被封禁' });
  await awardReferralForUser(user.uid);

  // 有邮箱但尚未迁移到 Supabase → 签发短期 token，前端强制改密后完成迁移
  const mustReset = needsPasswordReset(user);
  const token = signAppToken(user, mustReset ? { must_reset: true } : {}, mustReset ? '1h' : '30d');
  res.json({
    token,
    user: {
      uid: user.uid, username: user.username, nickname: user.nickname, avatar: user.avatar,
      role: user.role, email: user.email || '', id_verified: !!user.id_verified,
      must_reset_password: mustReset,
    },
  });
});

// 老邮箱用户迁移：用原密码登录后，在此设置新密码 → 后端在 Supabase Auth 建号（免确认）并关联
app.post('/api/auth/migrate-password', auth, async (req, res) => {
  const row = await db.prepare(`SELECT id, uid, username, nickname, role, email, supabase_uid FROM users WHERE id = ?`).get(req.user.dbId);
  if (!row) return res.status(401).json({ error: '登录已过期' });
  if (!needsPasswordReset(row)) return res.status(400).json({ error: '当前账号无需升级' });
  const { new_password } = req.body || {};
  const np = String(new_password || '');
  if (np.length < 6) return res.status(400).json({ error: '密码至少6位' });
  if (!sbAuth.isEnabled()) return res.status(500).json({ error: '账号升级服务未配置，请联系管理员' });
  try {
    const r = await sbAuth.adminUpsertUser(row.email, np);
    const hash = await bcrypt.hash(np, 10);
    await db.prepare(`UPDATE users SET supabase_uid = ?, password_hash = ?, password_enc = ? WHERE id = ?`)
      .run(r.user.id, hash, encryptPassword(np), row.id);
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    // 与注册一致：强密码策略可由用户自行修正 → 透传 400（admin 建号/改密同样受策略约束）
    if (e.status === 422 || (msg.includes('password') && (msg.includes('at least') || msg.includes('character')))) {
      return res.status(400).json({ error: '密码强度不足：需同时包含大小写字母、数字和特殊字符' });
    }
    if (e.status === 429 || msg.includes('rate limit')) {
      return res.status(429).json({ error: '邮件发送频率超限，请稍后再试' });
    }
    console.error('[migrate-password] Supabase 建号失败:', e.message);
    return res.status(502).json({ error: '账号升级失败，请稍后重试' });
  }
  const token = signAppToken(row);
  res.json({ token, user: { uid: row.uid, username: row.username, nickname: row.nickname, role: row.role, email: row.email || '', must_reset_password: false } });
});

// 定位注册：定位仅用于注册，不提供定位登录。
// 必须授权并成功获取定位，且必须设置用户名和密码；注册后只能用用户名登录。
app.post('/api/auth/location-register', async (req, res) => {
  const { username, password, nickname, latitude, longitude } = req.body || {};
  const finalUsername = String(username || '').trim();
  if (finalUsername.length < 3 || finalUsername.length > 20) {
    return res.status(400).json({ error: '用户名需3-20位' });
  }
  if (!password || Array.from(String(password)).length < 8) {
    return res.status(400).json({ error: '密码至少8位，可使用任意字符' });
  }
  const lat = latitude == null || latitude === '' ? NaN : Number(latitude);
  const lng = longitude == null || longitude === '' ? NaN : Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: '定位注册必须授权并成功获取定位' });
  }
  if (await db.prepare(`SELECT id FROM users WHERE username = ?`).get(finalUsername)) {
    return res.status(400).json({ error: '用户名已被注册' });
  }

  const finalNickname = String(nickname || '').trim().slice(0, 20) || finalUsername;
  const uid = genUid();
  const passwordHash = await bcrypt.hash(String(password), 10);
  await db.prepare(
    `INSERT INTO users (username, password_hash, password_enc, nickname, uid, email, latitude, longitude,
       is_location_account, agreed_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, TRUE, ${NOW_TEXT})`
  ).run(finalUsername, passwordHash, encryptPassword(String(password)), finalNickname, uid, lat, lng);
  try {
    await db.prepare(
      `INSERT INTO chat_group_members (group_id, user_uid, role)
       SELECT id, ?, 'member' FROM chat_groups WHERE is_all = TRUE ON CONFLICT DO NOTHING`
    ).run(uid);
  } catch (e) {
    console.error('[location-register] 加入全体群聊失败:', e.message);
  }
  const token = signAppToken({ uid, username: finalUsername, nickname: finalNickname, role: 'user' });
  res.json({
    token,
    user: {
      uid, username: finalUsername, nickname: finalNickname,
      role: 'user', email: '', is_location_account: true,
    },
  });
});

// 身份证实名注册：无邮箱用户的注册路径；交叉校验通过后创建账号，只能用用户名登录
app.post('/api/auth/register/identity', async (req, res) => {
  const { username, password, nickname, region_code, hometown, birth_date, gender, id_card_last4, id_card, agreement, latitude, longitude } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });
  const finalUsername = String(username).trim();
  if (finalUsername.length < 3 || finalUsername.length > 20) return res.status(400).json({ error: '用户名需3-20位' });
  if (Array.from(String(password)).length < 8) return res.status(400).json({ error: '密码至少8位，可使用任意字符' });
  if (!agreement) return res.status(400).json({ error: '请先阅读并同意《用户协议》' });
  // 定位可选：实名注册不再强制要求授权定位
  const lat = latitude == null || latitude === '' ? null : Number(latitude);
  const lng = longitude == null || longitude === '' ? null : Number(longitude);
  if ((lat == null) !== (lng == null) || (lat != null &&
      (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180))) {
    return res.status(400).json({ error: '定位信息无效，请重新获取后再试' });
  }
  if (await db.prepare(`SELECT id FROM users WHERE username = ?`).get(finalUsername)) {
    return res.status(400).json({ error: '用户名已被注册' });
  }
  const check = crossCheckIdentity({ region_code, birth_date, gender, id_card_last4, id_card });
  if (!check.ok) return res.status(400).json({ error: check.error });
  const idHash = sha256Hex(check.parsed.id);
  if (await db.prepare(`SELECT id FROM users WHERE id_card_hash = ? AND id_card_hash <> ''`).get(idHash)) {
    return res.status(400).json({ error: '该身份证已被注册' });
  }
  const idEnc = encryptSensitive(check.parsed.id);
  const hash = await bcrypt.hash(password, 10);
  const uid = genUid();
  await db.prepare(
    `INSERT INTO users (username, password_hash, password_enc, nickname, uid, email, latitude, longitude, agreed_at,
       hometown, birth_date, gender, id_card_last4, id_card, id_card_hash, id_verified, id_verified_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ${NOW_TEXT}, ?, ?, ?, ?, ?, ?, TRUE, ${NOW_TEXT})`
  ).run(finalUsername, hash, encryptPassword(password), nickname || finalUsername, uid, lat, lng,
        String(hometown || '').trim(), check.parsed.birthDate, check.parsed.gender, check.parsed.last4, idEnc, idHash);
  try {
    await db.prepare(`INSERT INTO chat_group_members (group_id, user_uid, role)
       SELECT id, ?, 'member' FROM chat_groups WHERE is_all = TRUE ON CONFLICT DO NOTHING`).run(uid);
  } catch (e) { console.error('[register/identity] 加入群聊失败:', e.message); }
  const finalNickname = nickname || finalUsername;
  const token = jwt.sign({ id: uid, username: finalUsername, nickname: finalNickname, role: 'user' }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: { uid, username: finalUsername, nickname: finalNickname, role: 'user', email: '', id_verified: true } });
});

// 已登录用户完成身份证实名（老用户可借此绕过绑定邮箱，二选一）
app.post('/api/auth/identity', auth, async (req, res) => {
  const { region_code, hometown, birth_date, gender, id_card_last4, id_card } = req.body || {};
  const check = crossCheckIdentity({ region_code, birth_date, gender, id_card_last4, id_card });
  if (!check.ok) return res.status(400).json({ error: check.error });
  const idHash = sha256Hex(check.parsed.id);
  const dup = await db.prepare(`SELECT id FROM users WHERE id_card_hash = ? AND id_card_hash <> '' AND id <> ?`).get(idHash, req.user.dbId);
  if (dup) return res.status(400).json({ error: '该身份证已被其他账号使用' });
  await db.prepare(
    `UPDATE users SET hometown = ?, birth_date = ?, gender = ?, id_card_last4 = ?, id_card = ?, id_card_hash = ?, id_verified = TRUE, id_verified_at = ${NOW_TEXT} WHERE id = ?`
  ).run(String(hometown || '').trim(), check.parsed.birthDate, check.parsed.gender, check.parsed.last4, encryptSensitive(check.parsed.id), idHash, req.user.dbId);
  res.json({ ok: true, id_verified: true });
});

app.get('/api/auth/me', auth, async (req, res) => {  const user = await db.prepare(
    `SELECT uid, username, nickname, avatar, bio, role, created_at, profile_public,
            real_name, class_name, email, wechat, qq, phone, profile_gender,
            douyin_id, kuaishou_id, bilibili_id, xiaohongshu_id, weibo_id,
            show_douyin_id, show_kuaishou_id, show_bilibili_id, show_xiaohongshu_id, show_weibo_id, avatar_upload_used,
            show_real_name, show_class_name, show_address, show_email, show_wechat, show_qq, show_phone,
            grade, tag, grade_set_by_admin, show_uid, custom_tag, tag_color, coins, department, id_verified, id_card,
            supabase_uid, is_location_account, bound_email
     FROM users WHERE id = ?`
  ).get(req.user.dbId);
  // 经纬度(latitude/longitude)永远不返回给任何用户，包括本人
  const out = { ...user };
  // 已实名用户若旧身份证密文无法用当前密钥解密，提示其重新提交实名资料。
  // 只向本人返回布尔状态，绝不返回身份证密文或明文。
  const idCardReadable = Boolean(user?.id_verified && user?.id_card && decryptSensitive(user.id_card));
  out.id_recovery_required = Boolean(user?.id_verified && !idCardReadable);
  delete out.id_card;
  // 旧邮箱用户（有邮箱但未迁移到 Supabase）需强制改密；标记给前端展示遮罩
  out.must_reset_password = needsPasswordReset(user);
  delete out.supabase_uid; // 内部关联 ID 不外露
  res.json(out);
});

// 绑定提现邮箱：独立于公开联系邮箱，仅本人与超管可见，提现前必须绑定
app.post('/api/auth/bound-email', auth, async (req, res) => {
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!isValidEmail(email)) return res.status(400).json({ error: '邮箱格式不正确' });
  const me = await db.prepare(`SELECT email, bound_email FROM users WHERE id = ?`).get(req.user.dbId);
  if (me && me.email) {
    return res.status(400).json({
      error: '该账号使用邮箱注册，提现邮箱与账号邮箱共用，无需单独修改',
      bound_email: me.email,
    });
  }
  await db.prepare(`UPDATE users SET bound_email = ? WHERE id = ?`).run(email, req.user.dbId);
  if ((me?.bound_email || '') !== email) {
    await db.prepare(`INSERT INTO user_profile_history (user_id, user_uid, actor_type, actor_uid, action, old_values, new_values)
      VALUES (?, ?, 'user', ?, 'bound_email_update', ?::jsonb, ?::jsonb)`)
      .run(req.user.dbId, req.user.uid, req.user.uid, JSON.stringify({ bound_email: me?.bound_email || '' }), JSON.stringify({ bound_email: email }));
  }
  res.json({ ok: true, bound_email: email });
});

app.put('/api/auth/profile', auth, async (req, res) => {
  const fields = ['nickname', 'bio', 'real_name', 'class_name', 'email', 'wechat', 'qq', 'phone', 'profile_gender', 'douyin_id', 'kuaishou_id', 'bilibili_id', 'xiaohongshu_id', 'weibo_id'];
  const showFields = ['show_real_name', 'show_class_name', 'show_address', 'show_email', 'show_wechat', 'show_qq', 'show_phone', 'show_uid', 'show_douyin_id', 'show_kuaishou_id', 'show_bilibili_id', 'show_xiaohongshu_id', 'show_weibo_id', 'show_liked_posts', 'show_favorited_posts', 'show_commented_posts'];
  const profileSnapshotFields = ['username','nickname','bio','avatar','bound_email','real_name','class_name','address','email','hometown','birth_date','gender','id_card_last4','wechat','qq','phone','profile_gender','douyin_id','kuaishou_id','bilibili_id','xiaohongshu_id','weibo_id','department','grade','profile_public','show_real_name','show_class_name','show_address','show_email','show_wechat','show_qq','show_phone','show_uid','show_douyin_id','show_kuaishou_id','show_bilibili_id','show_xiaohongshu_id','show_weibo_id','show_liked_posts','show_favorited_posts','show_commented_posts'];
  const oldProfile = await db.prepare(`SELECT ${profileSnapshotFields.join(', ')} FROM users WHERE id = ?`).get(req.user.dbId);
  const sets = [];
  const params = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) {
      sets.push(`${f} = ?`);
      let val = req.body[f] === null ? '' : String(req.body[f]);
      if (f === 'email') val = val.trim().toLowerCase(); // 邮箱统一小写存储
      params.push(val);
    }
  }
  // 详细地址不接受用户提交，公开地址字段永久关闭；地址仅由定位坐标反查。
  sets.push('show_address = FALSE');
  for (const f of showFields) {
    if (f === 'show_address') continue;
    if (req.body[f] !== undefined) {
      sets.push(`${f} = ?`);
      params.push(req.body[f] === true || req.body[f] === 'true' || req.body[f] === 1);
    }
  }
  if (req.body.profile_public !== undefined) {
    sets.push('profile_public = ?');
    params.push(req.body.profile_public === true || req.body.profile_public === 'true' || req.body.profile_public === 1);
  }
  // 学部由用户选择；更换学部后原管理员确认的年级失效，需要超管重新确认
  if (req.body.department !== undefined) {
    const dep = ['primary', 'middle'].includes(req.body.department) ? req.body.department : null;
    const cur = await db.prepare(`SELECT department FROM users WHERE id = ?`).get(req.user.dbId);
    sets.push('department = ?');
    params.push(dep);
    if (dep && cur && cur.department && cur.department !== dep) {
      sets.push('grade_set_by_admin = ?', 'tag = ?');
      params.push(false, null);
    }
  }
  // 用户可自行设置入学年份（grade），但不会触发毕业生标签自动计算。
  // 毕业生标签仅由超级管理员设置并确认（grade_set_by_admin = TRUE 时才会自动刷新）。
  if (req.body.grade !== undefined) {
    const g = req.body.grade === '' || req.body.grade == null ? null : Number(req.body.grade);
    sets.push('grade = ?');
    params.push(g);
    // 用户自行设置的年级不标记为管理员设置，也不刷新 tag，避免用户自助获得毕业生标签
  }
  // 邮箱校验：格式 + 唯一性（排除自己）；「绑定邮箱」与资料修改共用此入口
  if (req.body.email !== undefined) {
    const em = String(req.body.email || '').trim().toLowerCase();
    if (em && !isValidEmail(em)) return res.status(400).json({ error: '邮箱格式不正确' });
    if (em && await emailTakenByOther(em, req.user.dbId)) {
      return res.status(400).json({ error: '该邮箱已被其他账号使用' });
    }
  }
  if (sets.length === 0) return res.json({ ok: true });
  params.push(req.user.dbId);
  await db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  const newProfile = await db.prepare(`SELECT ${profileSnapshotFields.join(', ')} FROM users WHERE id = ?`).get(req.user.dbId);
  if (JSON.stringify(oldProfile || {}) !== JSON.stringify(newProfile || {})) {
    await db.prepare(`INSERT INTO user_profile_history (user_id, user_uid, actor_type, actor_uid, action, old_values, new_values)
      VALUES (?, ?, 'user', ?, 'profile_update', ?::jsonb, ?::jsonb)`)
      .run(req.user.dbId, req.user.uid, req.user.uid, JSON.stringify(oldProfile || {}), JSON.stringify(newProfile || {}));
  }

  // 封禁联动：资料与已封禁用户相同 → 判定为小号并直接封禁
  const hit = await findBanHit(req.user.dbId);
  if (hit) {
    await db.prepare(
      `UPDATE users SET banned = TRUE, banned_reason = ?, banned_at = ${NOW_TEXT} WHERE id = ?`
    ).run('命中封禁资料', req.user.dbId);
    await logAlert(`检测到封禁用户重新注册：${req.user.username || req.user.uid}`);
    return res.json({ ok: true, banned: true, banned_reason: '命中封禁资料' });
  }
  res.json({ ok: true });
});

// 注销账号：需提交申请并上传智学网卷子图片，由超级管理员审批后才会执行
app.delete('/api/auth/account', auth, async (req, res) => {
  return res.status(403).json({
    error: '为保护账号安全，注销需提交申请：请上传一张智学网卷子图片（卷子标题、姓名、智学号、班级号数需清晰），经超级管理员审核同意后才会注销',
    code: 'DELETION_REQUIRES_APPROVAL',
  });
});
// 附近的人：只在用户主动点击获取位置后保存一次坐标，并将每次手动获取追加到个人定位列表。
app.post('/api/location/record', auth, async (req, res) => {
  const latitude = Number(req.body?.latitude);
  const longitude = Number(req.body?.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: '经纬度无效' });
  }
  const locationAddress = await reverseGeocodeAddress(latitude, longitude);
  await db.prepare(`UPDATE users
    SET latitude = ?, longitude = ?, address = COALESCE(NULLIF(?, ''), address),
        show_address = FALSE,
        location_history = COALESCE(location_history, '[]'::jsonb) ||
          jsonb_build_array(jsonb_build_object(
            'latitude', ?::double precision, 'longitude', ?::double precision,
            'address', ?::text, 'captured_at', ${NOW_TEXT}
          ))
    WHERE id = ?`).run(latitude, longitude, locationAddress, latitude, longitude, locationAddress, req.user.dbId);
  res.json({ ok: true, saved: true });
});

app.put('/api/location/visibility', auth, async (req, res) => {
  const enabled = req.body?.enabled === true;
  await db.prepare('UPDATE users SET nearby_enabled = ? WHERE id = ?').run(enabled, req.user.dbId);
  res.json({ ok: true, nearby_enabled: enabled });
});

app.get('/api/users/nearby', auth, async (req, res) => {
  const me = await db.prepare('SELECT latitude, longitude, nearby_enabled FROM users WHERE id = ?').get(req.user.dbId);
  if (!me || me.latitude == null || me.longitude == null) {
    return res.json({ enabled: !!me?.nearby_enabled, has_location: false, users: [] });
  }
  if (!me.nearby_enabled) return res.json({ enabled: false, has_location: true, users: [] });
  const candidates = await db.prepare(`SELECT u.uid, u.nickname, u.username, u.avatar, u.bio,
      u.latitude, u.longitude,
      u.location_history->-1->>'captured_at' AS location_updated_at
    FROM users u
    WHERE u.id <> ? AND u.nearby_enabled = TRUE
      AND u.latitude IS NOT NULL AND u.longitude IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
        (b.blocker_uid = ? AND b.blocked_uid = u.uid) OR
        (b.blocker_uid = u.uid AND b.blocked_uid = ?))
    ORDER BY u.id DESC LIMIT 300`).all(req.user.dbId, req.user.uid, req.user.uid);
  const rad = (v) => Number(v) * Math.PI / 180;
  // Haversine 球面直线距离，使用平均地球半径并四舍五入到 1 米；不代表道路导航距离。
  const distanceMeters = (aLat, aLon, bLat, bLon) => {
    const dLat = rad(bLat - aLat), dLon = rad(bLon - aLon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  };
  const users = candidates.map((u) => {
    const distance_m = Math.round(distanceMeters(me.latitude, me.longitude, u.latitude, u.longitude));
    return {
      uid: u.uid, nickname: u.nickname, username: u.username, avatar: u.avatar, bio: u.bio,
      distance_m,
      location_updated_at: u.location_updated_at || null,
    };
  }).filter((u) => u.distance_m <= 50000).sort((a, b) => a.distance_m - b.distance_m);
  res.json({ enabled: true, has_location: true, users });
});

// 用户搜索（@提及自动补全 / 搜索页），支持 UID、用户名、昵称、姓名、班级、标签、联系方式等账号信息
// 必须放在 /api/users/:id 之前，避免 "search" 被当作 :id 捕获
app.get('/api/users/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  const like = `%${q}%`;
  const prefix = `${q}%`;
  const list = await db.prepare(
    `SELECT uid, username, nickname, avatar FROM users
     WHERE username ILIKE ? OR nickname ILIKE ? OR uid ILIKE ?
        OR real_name ILIKE ? OR class_name ILIKE ? OR tag ILIKE ? OR custom_tag ILIKE ?
        OR email ILIKE ? OR bound_email ILIKE ? OR phone ILIKE ? OR wechat ILIKE ? OR qq ILIKE ?
     ORDER BY (uid ILIKE ?) DESC, (username ILIKE ?) DESC, id DESC LIMIT 20`
  ).all(like, like, like, like, like, like, like, like, like, like, like, like, prefix, prefix);
  res.json(list);
});

app.get('/api/users/:id', async (req, res) => {
  try {
    // 先取核心资料；旧数据库若缺少新字段，不应让整张个人主页直接 500。
    let user;
    const uidAlias = await db.prepare(`SELECT user_id FROM user_uid_history WHERE uid = ?`).get(req.params.id);
    try {
      user = await db.prepare(
        `SELECT id, uid, username, nickname, avatar, bio, created_at, profile_public, reputation, role,
                real_name, class_name, address, email, wechat, qq, phone, profile_gender,
                douyin_id, kuaishou_id, bilibili_id, xiaohongshu_id, weibo_id,
                show_douyin_id, show_kuaishou_id, show_bilibili_id, show_xiaohongshu_id, show_weibo_id,
                show_real_name, show_class_name, show_address, show_email, show_wechat, show_qq, show_phone,
                grade, department, tag, show_uid, show_liked_posts, show_favorited_posts, show_commented_posts, custom_tag, tag_color
         FROM users WHERE uid = ? OR id = ? ORDER BY CASE WHEN uid = ? THEN 0 ELSE 1 END LIMIT 1`
      ).get(req.params.id, uidAlias?.user_id || -1, req.params.id);
    } catch (schemaError) {
      console.error('[profile] extended user query failed, falling back:', schemaError.message);
      user = await db.prepare(
        `SELECT id, uid, username, nickname, avatar, bio, created_at, role
         FROM users WHERE uid = ? OR id = ? ORDER BY CASE WHEN uid = ? THEN 0 ELSE 1 END LIMIT 1`
      ).get(req.params.id, uidAlias?.user_id || -1, req.params.id);
    }
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const safeCount = async (sql, ...args) => {
      try { const row = await db.prepare(sql).get(...args); return Number(row?.c || 0); }
      catch (e) { console.error('[profile] count query failed:', e.message); return 0; }
    };
    const postCount = await safeCount(`SELECT COUNT(*) as c FROM posts WHERE user_id = ? AND status = 'approved' AND is_anonymous = FALSE`, user.id);
    const followerCount = await safeCount('SELECT COUNT(*) as c FROM follows WHERE following_id = ?', user.id);
    const followingCount = await safeCount('SELECT COUNT(*) as c FROM follows WHERE follower_id = ?', user.id);
    const out = {
      username: user.username, nickname: user.nickname, avatar: user.avatar,
      bio: user.bio, created_at: user.created_at, profile_public: !!user.profile_public, postCount,
      profile_gender: user.profile_gender || '',
      follower_count: followerCount, following_count: followingCount,
      grade: user.grade, department: user.department, tag: user.tag, role: user.role,
      custom_tag: user.custom_tag, tag_color: user.tag_color,
      show_liked_posts: !!user.show_liked_posts, show_favorited_posts: !!user.show_favorited_posts, show_commented_posts: !!user.show_commented_posts,
    };
    const viewer = await getCurrentUser(req);
    if (viewer && (viewer.uid === user.uid || viewer.role === 'super')) out.reputation = user.reputation;
    if ((viewer && viewer.uid === user.uid) || user.show_uid) {
      out.uid = user.uid;
      out.show_uid = !!user.show_uid;
    }
    const contactFields = ['real_name', 'class_name', 'email', 'wechat', 'qq', 'phone', 'douyin_id', 'kuaishou_id', 'bilibili_id', 'xiaohongshu_id', 'weibo_id'];
    // 地址由坐标反查且仅超管可见，任何公开资料展示开关都不能暴露地址。
    for (const f of contactFields) if (user[`show_${f}`] && user[f]) out[f] = user[f];
    if (viewer && viewer.uid !== user.uid) {
      try {
        out.blocked_by_me = !!(await db.prepare('SELECT id FROM blocks WHERE blocker_uid = ? AND blocked_uid = ?').get(viewer.uid, user.uid));
        out.blocked_me = !!(await db.prepare('SELECT id FROM blocks WHERE blocker_uid = ? AND blocked_uid = ?').get(user.uid, viewer.uid));
        out.is_following = !!(await db.prepare('SELECT id FROM follows WHERE follower_id = (SELECT id FROM users WHERE uid = ?) AND following_id = ?').get(viewer.uid, user.id));
      } catch (e) { console.error('[profile] viewer relationship query failed:', e.message); }
    }
    try {
      const myBonds = await db.prepare(
        `SELECT b.id, b.relation_type, b.decided_at, u.uid AS peer_uid, u.nickname AS peer_nickname
         FROM intimacy_bonds b
         JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
         WHERE (b.requester_uid = ? OR b.addressee_uid = ?) AND b.status = 'accepted'
         ORDER BY b.id DESC`
      ).all(user.uid, user.uid, user.uid);
      out.intimacies = myBonds;
      if (myBonds.length) out.intimacy = myBonds[0];
    } catch (e) { console.error('[profile] intimacy query failed:', e.message); }
    res.json(out);
  } catch (error) {
    console.error('[profile] failed:', error && error.stack || error);
    res.status(500).json({ error: '个人资料暂时无法加载，请点击重试' });
  }
});

// 关注 / 粉丝列表
app.get('/api/users/:uid/follows', async (req, res) => {
  const target = await db.prepare(`SELECT id, uid FROM users WHERE uid = ?`).get(req.params.uid);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  const fields = `u.uid, u.username, u.nickname, u.avatar, u.role, u.custom_tag, u.tag_color`;
  const followers = await db.prepare(
    `SELECT ${fields} FROM follows f JOIN users u ON u.id = f.follower_id
     WHERE f.following_id = ? ORDER BY f.id DESC`
  ).all(target.id);
  const following = await db.prepare(
    `SELECT ${fields} FROM follows f JOIN users u ON u.id = f.following_id
     WHERE f.follower_id = ? ORDER BY f.id DESC`
  ).all(target.id);
  res.json({ followers, following });
});

// ---------- Blocks ----------
// 我拉黑的用户列表
app.get('/api/blocks', auth, async (req, res) => {
  const list = await db.prepare(
    `SELECT b.blocked_uid AS uid, b.created_at, u.nickname, u.avatar, u.username
     FROM blocks b LEFT JOIN users u ON u.uid = b.blocked_uid
     WHERE b.blocker_uid = ? ORDER BY b.id DESC`
  ).all(req.user.uid);
  res.json(list);
});

// 拉黑 / 取消拉黑（切换）
app.post('/api/blocks/:uid', auth, async (req, res) => {
  const targetUid = req.params.uid;
  if (targetUid === req.user.uid) return res.status(400).json({ error: '不能拉黑自己' });
  const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(targetUid);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  const existing = await db.prepare(`SELECT id FROM blocks WHERE blocker_uid = ? AND blocked_uid = ?`).get(req.user.uid, targetUid);
  if (existing) {
    await db.prepare(`DELETE FROM blocks WHERE id = ?`).run(existing.id);
    return res.json({ blocked: false });
  }
  await db.prepare(`INSERT INTO blocks (blocker_uid, blocked_uid) VALUES (?, ?) ON CONFLICT DO NOTHING`).run(req.user.uid, targetUid);
  res.json({ blocked: true });
});

// Follow / unfollow
app.post('/api/users/:id/follow', auth, async (req, res) => {
  const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(req.params.id);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  if (req.user.uid === req.params.id) return res.status(400).json({ error: '不能关注自己' });
  const result = await db.prepare(`INSERT INTO follows (follower_id, following_id) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING id`)
    .run(req.user.dbId, target.id);
  if (result.changes > 0) {
    await notify(target.id, 'system', 'system', null, `@${req.user.username} 关注了你`);
    const mutual = await db.prepare(
      `SELECT id FROM follows WHERE follower_id = ? AND following_id = ?`
    ).get(target.id, req.user.dbId);
    if (mutual) {
      const alreadyFriends = await db.prepare(
        `SELECT id FROM friends WHERE status = 'accepted'
         AND ((requester_uid = ? AND addressee_uid = ?) OR (requester_uid = ? AND addressee_uid = ?))`
      ).get(req.user.uid, req.params.id, req.params.id, req.user.uid);
      if (!alreadyFriends) {
        const prompt = `你和 @${req.user.username} 已互相关注，是否添加对方为好友？`;
        await notify(target.id, 'mutual_follow_prompt', req.user.uid, null, prompt);
        await notify(req.user.dbId, 'mutual_follow_prompt', req.params.id, null,
          `你和 @${(await db.prepare('SELECT username FROM users WHERE uid = ?').get(req.params.id))?.username || '对方'} 已互相关注，是否添加对方为好友？`);
      }
    }
    return res.json({ followed: true });
  }
  await db.prepare(`DELETE FROM follows WHERE follower_id = ? AND following_id = ?`).run(req.user.dbId, target.id);
  res.json({ followed: false });
});

// ---------- Posts ----------
app.get('/api/profile/interactions/:uid', async (req, res) => {
  try {
    const owner = await db.prepare('SELECT id, uid, show_liked_posts, show_favorited_posts, show_commented_posts FROM users WHERE uid = ?').get(req.params.uid);
    if (!owner) return res.status(404).json({ error: '用户不存在' });
    const viewer = await getCurrentUser(req);
    const isOwner = !!viewer && viewer.uid === owner.uid;
    const likedVisible = isOwner || !!owner.show_liked_posts;
    const favoritedVisible = isOwner || !!owner.show_favorited_posts;
    const commentedVisible = isOwner || !!owner.show_commented_posts;
    let liked = [], favorited = [], commented = [];
    if (likedVisible) {
      liked = await db.prepare(`SELECT DISTINCT ${PUBLIC_POST_FIELDS} FROM likes l
        JOIN posts p ON p.id = l.post_id LEFT JOIN users u ON u.id = p.user_id
        WHERE l.user_id = ? AND p.status = 'approved' AND p.is_anonymous = FALSE
        ORDER BY p.id DESC LIMIT 50`).all(owner.id);
    }
    if (favoritedVisible) {
      favorited = await db.prepare(`SELECT DISTINCT ${PUBLIC_POST_FIELDS} FROM favorites f
        JOIN posts p ON p.id = f.post_id LEFT JOIN users u ON u.id = p.user_id
        WHERE f.user_id = ? AND p.status = 'approved' AND p.is_anonymous = FALSE
        ORDER BY p.id DESC LIMIT 50`).all(owner.id);
    }
    if (commentedVisible) {
      commented = await db.prepare(`SELECT DISTINCT ${PUBLIC_POST_FIELDS} FROM comments c
        JOIN posts p ON p.id = c.post_id LEFT JOIN users u ON u.id = p.user_id
        WHERE c.user_id = ? AND p.status = 'approved' AND p.is_anonymous = FALSE
        ORDER BY p.id DESC LIMIT 50`).all(owner.id);
    }
    for (const p of [...liked, ...favorited, ...commented]) {
      p.images = p.images ? JSON.parse(p.images) : [];
      p.media = parseMedia(p.media);
      p.tags = p.tags ? JSON.parse(p.tags) : [];
    }
    res.json({ liked, favorited, commented, likedVisible, favoritedVisible, commentedVisible });
  } catch (error) {
    console.error('[profile interactions] failed:', error && error.stack || error);
    res.status(500).json({ error: '互动记录暂时无法加载' });
  }
});

// ---------- 主题色商城：预设色 5 鹏币，自定义 HSB 10 鹏币 ----------
app.get('/api/theme', auth, async (req, res) => {
  const row = await db.prepare(`SELECT theme_color, coins FROM users WHERE id = ?`).get(req.user.dbId);
  res.json({ color: row?.theme_color || null, coins: Number(row?.coins || 0) });
});

app.post('/api/theme/purchase', auth, async (req, res) => {
  const mode = req.body.mode === 'custom' ? 'custom' : 'preset';
  const color = String(req.body.color || '').trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(color)) return res.status(400).json({ error: '主题色格式无效' });
  const cost = mode === 'custom' ? 10 : 5;
  const payPassword = String(req.body.payPassword || '');
  if (!/^\d{6}$/.test(payPassword)) return res.status(400).json({ error: '请输入 6 位数字支付密码', code: 'PAY_PASSWORD_REQUIRED' });
  const payAccount = await db.prepare(`SELECT pay_password_hash FROM users WHERE id = ?`).get(req.user.dbId);
  if (!payAccount?.pay_password_hash) return res.status(400).json({ error: '请先在「我的 → 钱包」设置支付密码', code: 'PAY_PASSWORD_NOT_SET' });
  if (!(await bcrypt.compare(payPassword, payAccount.pay_password_hash))) return res.status(400).json({ error: '支付密码错误', code: 'PAY_PASSWORD_WRONG' });
  let balance = 0;
  try {
    await db.transaction(async (tx) => {
      const debit = await tx.prepare(`UPDATE users SET coins = coins - ?, theme_color = ? WHERE id = ? AND coins >= ?`)
        .run(cost, color, req.user.dbId, cost);
      if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
      const row = await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId);
      balance = Number(row?.coins || 0);
      await tx.prepare(`INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason)
        VALUES (?, ?, ?, 'theme_color', ?)`).run(req.user.uid, -cost, balance,
          mode === 'custom' ? '自定义 HSB 主题色' : '购买预设主题色');
    });
  } catch (e) {
    if (e.message === 'INSUFFICIENT_COINS') return res.status(400).json({ error: '鹏币不足，无法更换主题色' });
    throw e;
  }
  res.json({ ok: true, color, coins: balance, cost });
});

app.get('/api/posts', async (req, res) => {
  const { category, page = 1, pageSize = 20, sort = 'new', q, userId } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  let where = "WHERE p.status = 'approved'";
  const params = [];
  if (category && category !== 'all') { where += ' AND p.category = ?'; params.push(category); }
  // 首页信息流排除置顶帖，置顶帖单独在顶部轮播位展示，避免重复出现
  if (String(req.query.excludePinned || '') === '1') where += ' AND p.is_pinned = FALSE';
  // 匿名帖不出现在任何用户主页，避免通过主页反推作者（userId 为对外 uid）
  if (userId) { where += ' AND p.user_id = (SELECT id FROM users WHERE uid = ?) AND p.is_anonymous = FALSE'; params.push(userId); }
  if (String(req.query.following || '') === '1') {
    const viewer = await getCurrentUser(req);
    if (!viewer) return res.status(401).json({ error: '登录后查看关注动态' });
    where += ' AND p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?) AND p.is_anonymous = FALSE';
    params.push(viewer.dbId);
  }
  let orderBy = 'p.id DESC';
  if (sort === 'hot') orderBy = 'p.is_hot DESC, (p.likes + p.views * 0.1) DESC';

  let sql;
  if (q) {
    // 使用 ILIKE，保持 SQLite LIKE 的大小写不敏感语义（中文搜索不受影响）
    // 同时匹配帖子内容/标签，以及作者的用户名、昵称、UID（搜索用户即可找到其相关帖子）
    where += ` AND (p.content ILIKE ? OR p.tags ILIKE ?
      OR p.user_id IN (SELECT id FROM users WHERE uid ILIKE ? OR username ILIKE ? OR nickname ILIKE ?))`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql = `SELECT ${PUBLIC_POST_FIELDS} FROM posts p LEFT JOIN users u ON u.id = p.user_id ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
  params.push(Number(pageSize), offset);

  const totalSql = `SELECT COUNT(*) as c FROM posts p ${where}`;
  const total = (await db.prepare(totalSql).get(...params.slice(0, -2))).c;

  const posts = await db.prepare(sql).all(...params);
  posts.forEach(p => {
    p.images = p.images ? JSON.parse(p.images) : [];
    p.media = parseMedia(p.media);
    p.tags = p.tags ? JSON.parse(p.tags) : [];
  });
  res.json({ total, posts });
});

app.get('/api/posts/hot', async (req, res) => {
  const posts = await db.prepare(
    `SELECT p.id, p.category, p.content, p.media, p.likes, p.views, p.created_at, p.is_anonymous, p.is_staff, p.staff_role, p.is_hot,
            CASE WHEN p.is_anonymous THEN NULL ELSE u.uid END AS user_id,
            CASE WHEN p.is_anonymous THEN '匿名同学' ELSE p.nickname END AS nickname
     FROM posts p LEFT JOIN users u ON u.id = p.user_id
     WHERE p.status = 'approved' ORDER BY p.is_hot DESC, (p.likes + p.views * 0.1) DESC LIMIT 10`
  ).all();
  posts.forEach(p => { p.images = []; p.media = parseMedia(p.media); p.tags = []; });
  res.json(posts);
});

app.get('/api/announcements', async (req,res) => {
  const user=await getCurrentUser(req);
  const rows=await db.prepare(`SELECT a.id,a.title,a.content,a.image,a.created_at,CASE WHEN d.user_id IS NULL THEN FALSE ELSE TRUE END AS dismissed FROM announcements a LEFT JOIN announcement_dismissals d ON d.announcement_id=a.id AND d.user_id=? WHERE a.active=TRUE ORDER BY a.id DESC LIMIT 30`).all(user?user.dbId:-1);
  res.json(rows);
});
app.post('/api/announcements/:id/dismiss', auth, async (req,res) => { await db.prepare(`INSERT INTO announcement_dismissals(announcement_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING`).run(req.params.id,req.user.dbId);res.json({ok:true}); });

app.get('/api/posts/pinned', async (req, res) => {
  const posts = await db.prepare(
    `SELECT ${PUBLIC_POST_FIELDS} FROM posts p LEFT JOIN users u ON u.id = p.user_id
     WHERE p.status = 'approved' AND p.is_pinned = TRUE
     ORDER BY p.pinned_at DESC NULLS LAST, p.id DESC LIMIT 20`
  ).all();
  posts.forEach((p) => {
    p.images = p.images ? JSON.parse(p.images) : [];
    p.media = parseMedia(p.media);
    p.tags = p.tags ? JSON.parse(p.tags) : [];
  });
  res.json(posts);
});

app.get('/api/posts/:id', async (req, res) => {
  const post = await db.prepare(`SELECT ${PUBLIC_POST_FIELDS} FROM posts p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = ?`).get(req.params.id);
  if (!post) return res.status(404).json({ error: '帖子不存在' });
  post.images = post.images ? JSON.parse(post.images) : [];
  post.media = parseMedia(post.media);
  post.tags = post.tags ? JSON.parse(post.tags) : [];
  await db.prepare(`UPDATE posts SET views = views + 1 WHERE id = ?`).run(req.params.id);
  post.views += 1;

  // 记录登录用户的浏览（超级管理员可查看谁看过、看过几次）
  const user = await getCurrentUser(req);
  if (user) {
    try {
      await db.prepare(
        `INSERT INTO post_views (post_id, viewer_uid, view_count, last_viewed_at)
         VALUES (?, ?, 1, ${NOW_TEXT})
         ON CONFLICT (post_id, viewer_uid)
         DO UPDATE SET view_count = post_views.view_count + 1, last_viewed_at = ${NOW_TEXT}`
      ).run(req.params.id, user.uid);
    } catch (e) {
      console.error('[view] 记录浏览失败:', e.message);
    }
  }

  const comments = await db.prepare(
    `SELECT c.id, c.post_id, c.parent_id, c.content, c.media, c.nickname, c.likes, c.created_at,
            CASE WHEN c.user_id IS NULL THEN NULL ELSE u.uid END AS user_id,
            u.nickname as user_nickname, u.avatar
     FROM comments c LEFT JOIN users u ON c.user_id = u.id WHERE c.post_id = ? ORDER BY c.id ASC`
  ).all(req.params.id);
  comments.forEach((c) => { c.media = parseMedia(c.media); });

  const liked = user ? !!(await db.prepare(`SELECT id FROM likes WHERE post_id = ? AND user_id = ?`).get(req.params.id, user.dbId)) : false;
  const favorited = user ? !!(await db.prepare(`SELECT id FROM favorites WHERE post_id = ? AND user_id = ?`).get(req.params.id, user.dbId)) : false;
  const signedUp = user ? !!(await db.prepare(`SELECT id FROM activity_signups WHERE post_id = ? AND user_id = ?`).get(req.params.id, user.dbId)) : false;

  res.json({ post, comments, liked, favorited, signedUp });
});

app.post('/api/posts', auth, mediaUpload.fields([{ name: 'images', maxCount: 100 }, { name: 'media', maxCount: 100 }]), async (req, res) => {
  const { content, tags, anonymous, quotePostId } = req.body;
  if (!content?.trim() && !(req.files && Object.values(req.files).flat().length) && !(req.body.mediaUrls || req.body.media)) {
    return res.status(400).json({ error: '内容和媒体不能都为空' });
  }
  if (content && content.length > 3000) return res.status(400).json({ error: '内容不能超过3000字' });
  // 用户不选择板块，统一进入待分类，由管理员审核时设置
  const cat = await db.prepare(`SELECT name, is_activity FROM categories WHERE name = '其他'`).get()
    || await db.prepare(`SELECT name, is_activity FROM categories ORDER BY sort_order, id LIMIT 1`).get();
  if (!cat) return res.status(400).json({ error: '暂无可用板块，请联系管理员' });
  // 敏感词检测
  if (content && containsSensitive(content)) {
    return res.status(400).json({ error: '内容包含违规词汇，请修改后再发布' });
  }
  const isAnonymous = anonymous === true || anonymous === 1 || String(anonymous).toLowerCase() === 'true' || String(anonymous) === '1';
  const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '';
  const userAgent = req.headers['user-agent'] || '';
  const tagArr = tags ? (Array.isArray(tags) ? tags : JSON.parse(tags)) : [];

  // 上传媒体（图片 / 视频 / 语音）
  const mediaList = [];
  try {
    const fileGroups = req.files && !Array.isArray(req.files) ? Object.values(req.files).flat() : (req.files || []);
    for (const f of fileGroups) {
      mediaList.push({
        type: mediaKind(f.mimetype, f.originalname),
        url: await fileStorage.saveFile(f, `posts/${Date.now()}-${Math.random().toString(16).slice(2, 8)}-${f.originalname}`),
      });
    }
  } catch (e) {
    console.error('媒体上传失败:', e && e.stack ? e.stack : e);
    // 返回可诊断的存储错误码/原因，避免前端只显示无法定位的统一提示。
    const reason = String(e && e.message || '未知存储错误').slice(0, 240);
    return res.status(500).json({ error: '媒体上传失败：' + reason });
  }
  // 允许客户端先通过 /api/upload/media 上传后回传 URL
  const preMedia = parseMedia(req.body.mediaUrls || req.body.media);
  for (const m of preMedia) mediaList.push(m);
  const displayMode = req.body.displayMode === 'thumbnail' ? 'thumbnail' : 'standard';
  // 展示方式随媒体 JSON 保存，不新增数据库列，兼容旧帖子。
  for (const item of mediaList) item.displayMode = displayMode;
  const images = mediaList.filter((m) => m.type === 'image').map((m) => m.url);

  // 引用帖子校验
  let quoteId = null;
  if (quotePostId != null && quotePostId !== '' && quotePostId !== '0') {
    const q = await db.prepare(`SELECT id FROM posts WHERE id = ?`).get(Number(quotePostId));
    if (!q) return res.status(400).json({ error: '引用的帖子不存在' });
    quoteId = q.id;
  }
  const signupRequired = false;

  // 管理员 / 超级管理员发帖直接过审并标记身份
  const isStaff = req.user.role === 'admin' || req.user.role === 'super';
  const status = 'approved';
  const staffRole = isStaff ? req.user.role : null;
  // 10 秒内相同用户、相同正文与媒体的帖子视为重复发布（防连点）
  const dupPost = await db.prepare(
    `SELECT id FROM posts
     WHERE user_id = ? AND content = ? AND COALESCE(media, '[]') = ?
       AND created_at >= to_char(now() AT TIME ZONE 'Asia/Shanghai' - interval '10 seconds','YYYY-MM-DD HH24:MI:SS')
     LIMIT 1`
  ).get(req.user.dbId, (content || '').trim(), JSON.stringify(mediaList));
  if (dupPost) return res.status(429).json({ error: '请勿重复发布相同内容' });
  // 发帖昵称固定使用用户设置的昵称
  const postNickname = (req.user.nickname || '').trim();
  const result = await db.prepare(
    `INSERT INTO posts (user_id, category, content, tags, nickname, images, media, quote_post_id,
       activity_signup_required, activity_signup_deadline,
       is_anonymous, client_ip, user_agent, status, is_staff, staff_role, admin_reviewed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE) RETURNING id`
  ).run(
    req.user.dbId, cat.name, (content || '').trim(), JSON.stringify(tagArr), postNickname,
    JSON.stringify(images), JSON.stringify(mediaList), quoteId,
    signupRequired, null,
    isAnonymous, clientIp, userAgent, status, isStaff, staffRole
  );

  // 解析 @用户名 提及并通知被提及用户（仅非匿名帖）
  if (!isAnonymous) {
    const mentionMatches = (content || '').match(/@([a-zA-Z0-9_\u4e00-\u9fa5]{2,20})/g) || [];
    const mentionedUsernames = [...new Set(mentionMatches.map((m) => m.slice(1)))];
    for (const uname of mentionedUsernames) {
      const target = await db.prepare(`SELECT id, uid FROM users WHERE username = ? AND id != ?`).get(uname, req.user.dbId);
      if (target) {
        await notify(target.id, 'mention', req.user.uid, result.lastInsertRowid, `@${req.user.nickname} 在帖子中提及了你`);
      }
    }
  }

  res.json({
    id: result.lastInsertRowid,
    message: '发布成功，已立即展示',
    status,
  });
});

app.delete('/api/posts/:id', auth, async (req, res) => {
  const post = await db.prepare(`SELECT id, user_id, images, media FROM posts WHERE id = ?`).get(req.params.id);
  if (!post) return res.status(404).json({ error: '帖子不存在' });
  if (post.user_id !== req.user.dbId && req.user.role !== 'admin') return res.status(403).json({ error: '无权限' });

  // 先收集帖子及全部评论媒体；存储清理失败时不删除数据库引用，避免产生无法追踪的孤儿文件。
  const commentRows = await db.prepare(`SELECT media FROM comments WHERE post_id = ?`).all(req.params.id);
  const urls = new Set();
  try {
    const images = post.images ? JSON.parse(post.images) : [];
    if (Array.isArray(images)) images.forEach((url) => { if (typeof url === 'string') urls.add(url); });
  } catch { /* 兼容历史损坏的 images 字段 */ }
  parseMedia(post.media).forEach((item) => urls.add(item.url));
  for (const row of commentRows) parseMedia(row.media).forEach((item) => urls.add(item.url));
  for (const url of urls) await fileStorage.deleteByUrl(url, uploadsDir);

  await db.transaction(async (tx) => {
    await tx.prepare(`DELETE FROM reports WHERE post_id = ? OR comment_id IN (SELECT id FROM comments WHERE post_id = ?)`).run(req.params.id, req.params.id);
    await tx.prepare(`DELETE FROM notifications WHERE post_id = ?`).run(req.params.id);
    await tx.prepare(`DELETE FROM posts WHERE id = ?`).run(req.params.id);
  });
  res.json({ ok: true, deleted: true });
});

// ---------- Likes ----------
// 未登录用户不可点赞
app.post('/api/posts/:id/like', auth, async (req, res) => {
  const post = await db.prepare(`SELECT id, user_id, nickname FROM posts WHERE id = ?`).get(req.params.id);
  if (!post) return res.status(404).json({ error: '帖子不存在' });

  let liked = false;
  let likes = 0;
  let shouldNotify = false;
  await db.transaction(async (tx) => {
    const existing = await tx.prepare(`SELECT id FROM likes WHERE post_id = ? AND user_id = ?`).get(req.params.id, req.user.dbId);
    if (existing) {
      await tx.prepare(`DELETE FROM likes WHERE post_id = ? AND user_id = ?`).run(req.params.id, req.user.dbId);
      await tx.prepare(`UPDATE posts SET likes = likes - 1 WHERE id = ?`).run(req.params.id);
    } else {
      await tx.prepare(`INSERT INTO likes (post_id, user_id) VALUES (?, ?) RETURNING id`).run(req.params.id, req.user.dbId);
      await tx.prepare(`UPDATE posts SET likes = likes + 1 WHERE id = ?`).run(req.params.id);
      liked = true;
      shouldNotify = true;
    }
    likes = (await tx.prepare(`SELECT likes FROM posts WHERE id = ?`).get(req.params.id)).likes;
  });
  if (shouldNotify) await notify(post.user_id, 'like', req.user.uid, post.id, '赞了你的帖子');
  res.json({ liked, likes });
});

// ---------- Comments ----------
// 未登录用户不可评论
app.post('/api/posts/:id/comments', auth, async (req, res) => {
  const { content, parentId } = req.body;
  const media = parseMedia(req.body.media);
  if ((!content || !content.trim()) && media.length === 0) return res.status(400).json({ error: '评论内容不能为空' });
  if (content && content.length > 500) return res.status(400).json({ error: '评论不能超过500字' });
  if (content && containsSensitive(content)) return res.status(400).json({ error: '评论包含违规词汇，请修改后再发布' });
  const post = await db.prepare(`SELECT id, user_id, nickname FROM posts WHERE id = ?`).get(req.params.id);
  if (!post) return res.status(404).json({ error: '帖子不存在' });
  // 昵称固定使用登录用户的当前昵称
  const nick = req.user.nickname;
  const text = (content || '').trim();
  // 5 秒内同一用户对同一帖子的相同评论视为重复提交
  const duplicate = await db.prepare(
    `SELECT id FROM comments
     WHERE user_id = ? AND post_id = ? AND content = ? AND COALESCE(media, '[]') = ?
       AND COALESCE(parent_id, 0) = ?
       AND created_at >= to_char(now() AT TIME ZONE 'Asia/Shanghai' - interval '5 seconds','YYYY-MM-DD HH24:MI:SS')
     LIMIT 1`
  ).get(req.user.dbId, req.params.id, text, JSON.stringify(media), parentId || 0);
  if (duplicate) return res.status(429).json({ error: '请勿重复发布相同评论' });
  const result = await db.prepare(
    `INSERT INTO comments (post_id, user_id, parent_id, content, media, nickname) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
  ).run(req.params.id, req.user.dbId, parentId || null, text, JSON.stringify(media), nick);
  const preview = text ? text.slice(0, 30) : '[图片/视频/语音]';
  if (parentId) {
    const parent = await db.prepare(`SELECT user_id, nickname FROM comments WHERE id = ?`).get(parentId);
    if (parent) await notify(parent.user_id, 'comment_reply', req.user.uid, post.id, `回复了你的评论: ${preview}`);
  } else {
    await notify(post.user_id, 'comment', req.user.uid, post.id, `评论了你的帖子: ${preview}`);
  }
  res.json({ id: result.lastInsertRowid });
});

// 未登录用户不可点赞评论
app.post('/api/comments/:id/like', auth, async (req, res) => {
  let likes = 0;
  await db.transaction(async (tx) => {
    // ip 设为空字符串，使 (comment_id, user_id, ip) 唯一约束对登录用户生效
    const inserted = await tx.prepare(
      `INSERT INTO comment_likes (comment_id, user_id, ip) VALUES (?, ?, '') ON CONFLICT DO NOTHING RETURNING id`
    ).run(req.params.id, req.user.dbId);
    if (inserted.changes > 0) {
      await tx.prepare(`UPDATE comments SET likes = likes + 1 WHERE id = ?`).run(req.params.id);
    } else {
      await tx.prepare(`DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ? AND ip = ''`).run(req.params.id, req.user.dbId);
      await tx.prepare(`UPDATE comments SET likes = likes - 1 WHERE id = ?`).run(req.params.id);
    }
    likes = (await tx.prepare(`SELECT likes FROM comments WHERE id = ?`).get(req.params.id)).likes;
  });
  res.json({ likes });
});

// 删除评论：评论者本人 / 帖主 / 管理员 / 超管 均可删除
app.delete('/api/comments/:id', async (req, res) => {
  const cid = req.params.id;
  if (!/^\d+$/.test(String(cid))) return res.status(404).json({ error: '评论不存在' });
  const comment = await db.prepare(
    `SELECT c.id, c.user_id, c.post_id, c.media, p.user_id AS post_owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?`
  ).get(cid);
  if (!comment) return res.status(404).json({ error: '评论不存在' });

  const viewer = await getCurrentUser(req);
  const isAdmin = viewer && !viewer.banned && !viewer.must_reset && ['admin', 'super'].includes(viewer.role);
  const isCommenter = viewer && comment.user_id && viewer.dbId === comment.user_id;
  const isPostOwner = viewer && comment.post_owner && viewer.dbId === comment.post_owner;
  if (!isAdmin && !isCommenter && !isPostOwner) return res.status(403).json({ error: '无权删除该评论' });

  // 删除评论及子回复引用的媒体文件，避免数据库记录删除后留下孤儿文件。
  const childRows = await db.prepare(`SELECT media FROM comments WHERE parent_id = ?`).all(cid);
  const mediaRows = [comment, ...childRows];
  const mediaUrls = new Set();
  for (const row of mediaRows) parseMedia(row.media).forEach((item) => mediaUrls.add(item.url));
  for (const url of mediaUrls) await fileStorage.deleteByUrl(url, uploadsDir);

  await db.transaction(async (tx) => {
    await tx.prepare(`DELETE FROM reports WHERE comment_id = ? OR comment_id IN (SELECT id FROM comments WHERE parent_id = ?)`).run(cid, cid);
    await tx.prepare(`DELETE FROM comment_likes WHERE comment_id = ? OR comment_id IN (SELECT id FROM comments WHERE parent_id = ?)`).run(cid, cid);
    await tx.prepare(`DELETE FROM comments WHERE id = ?`).run(cid);
  });
  res.json({ ok: true, deleted: true });
});

// ---------- Favorites ----------
app.post('/api/posts/:id/favorite', auth, async (req, res) => {
  const post = await db.prepare(`SELECT id FROM posts WHERE id = ?`).get(req.params.id);
  if (!post) return res.status(404).json({ error: '帖子不存在' });
  const favorited = await db.transaction(async (tx) => {
    const existing = await tx.prepare(`SELECT id FROM favorites WHERE user_id = ? AND post_id = ?`).get(req.user.dbId, req.params.id);
    if (existing) {
      await tx.prepare(`DELETE FROM favorites WHERE user_id = ? AND post_id = ?`).run(req.user.dbId, req.params.id);
      return false;
    }
    await tx.prepare(`INSERT INTO favorites (user_id, post_id) VALUES (?, ?) RETURNING id`).run(req.user.dbId, req.params.id);
    return true;
  });
  res.json({ favorited });
});

app.get('/api/favorites', auth, async (req, res) => {
  const posts = await db.prepare(
    `SELECT ${PUBLIC_POST_FIELDS} FROM posts p JOIN favorites f ON f.post_id = p.id
     LEFT JOIN users u ON u.id = p.user_id
     WHERE f.user_id = ? AND p.status = 'approved' ORDER BY f.id DESC`
  ).all(req.user.dbId);
  posts.forEach(p => { p.images = p.images ? JSON.parse(p.images) : []; });
  res.json(posts);
});

// ---------- Reports ----------
// 未登录用户不可举报
app.post('/api/reports', auth, async (req, res) => {
  const { postId, commentId, reason, reportedUid } = req.body;
  const media = Array.isArray(req.body.media) ? req.body.media.filter((item) => item && item.type === 'image' && item.url).slice(0, 6) : [];
  if (!reason || !String(reason).trim()) return res.status(400).json({ error: '请填写举报原因' });
  if (!postId && !commentId && !reportedUid) return res.status(400).json({ error: '请选择举报对象' });
  if (reportedUid && reportedUid === req.user.uid) return res.status(400).json({ error: '不能举报自己' });
  await db.prepare(`INSERT INTO reports (post_id, comment_id, user_id, reason, reported_uid, media) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`)
    .run(postId || null, commentId || null, req.user.dbId, String(reason).trim(), reportedUid || null, JSON.stringify(media));
  res.json({ ok: true, message: '举报已提交，管理员会尽快处理' });
});

// ---------- Notifications ----------
app.get('/api/notifications', auth, async (req, res) => {
  const list = await db.prepare(
    `SELECT n.*, COALESCE(u.nickname, n.from_user) AS from_nickname
     FROM notifications n LEFT JOIN users u ON u.uid = n.from_user
     WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 50`
  ).all(req.user.dbId);
  res.json(list);
});

app.get('/api/notifications/unread', auth, async (req, res) => {
  const count = (await db.prepare(`SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0`).get(req.user.dbId)).c;
  res.json({ count });
});

app.post('/api/notifications/read', auth, async (req, res) => {
  await db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.user.dbId);
  res.json({ ok: true });
});

// ---------- Persistent public camera gallery ----------
app.get('/api/users/:id/camera-gallery', async (req, res) => {
  try {
    const rows = await db.prepare(
      `SELECT id, url, original_name, created_at FROM camera_gallery
       WHERE user_uid = ? AND is_public = TRUE ORDER BY id DESC LIMIT 100`
    ).all(req.params.id);
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return res.json(rows);
  } catch (error) {
    console.error('[camera/gallery] public list failed:', error.message);
    return res.status(500).json({ error: '主页相册加载失败' });
  }
});

app.post('/api/camera/gallery', auth, cameraGalleryUpload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请选择拍摄照片' });
  if (!/^(image|video)\\//i.test(String(req.file.mimetype || '').toLowerCase()) && !['.jpg','.jpeg','.png','.webp','.heic','.heif','.mp4','.m4v','.mov','.webm','.3gp'].includes(path.extname(req.file.originalname || '').toLowerCase())) {
    return res.status(400).json({ error: '仅允许上传照片或视频' });
  }
  try {
    const originalName = String(req.file.originalname || '校园照片.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    const safeUid = String(req.user.uid).replace(/[^a-zA-Z0-9_-]/g, '_');
    const key = `camera-gallery/${safeUid}/${Date.now()}-${crypto.randomBytes(8).toString('hex')}-${originalName}`;
    const url = await fileStorage.saveFile(req.file, key);
    const saved = await db.prepare(
      `INSERT INTO camera_gallery (user_uid, url, original_name, is_public)
       VALUES (?, ?, ?, TRUE) RETURNING id, url, original_name, created_at`
    ).get(req.user.uid, url, originalName);
    return res.json(saved);
  } catch (error) {
    console.error('[camera/gallery] permanent upload failed:', error.message);
    return res.status(500).json({ error: '公开照片上传失败，请稍后重试' });
  }
});

app.patch('/api/camera/gallery/:id', auth, async (req, res) => {
  const isPublic = req.body?.isPublic === true;
  const result = await db.prepare(
    'UPDATE camera_gallery SET is_public = ? WHERE id = ? AND user_uid = ?'
  ).run(isPublic, req.params.id, req.user.uid);
  if (!result.changes) return res.status(404).json({ error: '照片记录不存在或无权操作' });
  return res.json({ ok: true, isPublic });
});

// ---------- Camera temporary photo upload / cleanup ----------
app.post('/api/camera/temp', auth, upload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请选择拍摄照片' });
  if (!/^image\//i.test(req.file.mimetype || '') && !['.jpg','.jpeg','.png','.webp','.heic','.heif'].includes(path.extname(req.file.originalname || '').toLowerCase())) {
    return res.status(400).json({ error: '只允许上传照片' });
  }
  try {
    const ext = path.extname(req.file.originalname || '').toLowerCase() || '.jpg';
    const safeUid = String(req.user.uid).replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `camera-temp-${safeUid}-${crypto.randomBytes(12).toString('hex')}${ext}`;
    const url = await fileStorage.saveFile(req.file, `camera-temp/${safeUid}/${filename}`);
    const expiryCleanup = setTimeout(() => fileStorage.deleteByUrl(url, uploadsDir).catch(err => console.warn('[camera/temp] expiry cleanup failed:', err.message)), 1800000);
    expiryCleanup.unref?.();
    const downloadToken = jwt.sign({ kind: 'camera-download', uid: req.user.uid, url, filename }, JWT_SECRET, { expiresIn: '30m' });
    // 返回站点同源相对地址：下载必须经过 Pages _worker.js 的 /api 反向代理，
    // 不要使用 req.get('host')（代理后它可能是后端 Worker 域名或内部主机名）。
    const downloadUrl = `/api/camera/temp/download/${downloadToken}`;
    return res.json({ url, downloadUrl, expiresIn: 1800 });
  } catch (error) {
    console.error('[camera/temp] upload failed:', error.message);
    return res.status(500).json({ error: '相机照片上传失败' });
  }
});

// 通过短期签名链接下载，避免 Android WebView 忽略跨域 a[download] 属性。
app.get('/api/camera/temp/download/:token', async (req, res) => {
  let payload;
  try {
    payload = jwt.verify(String(req.params.token || ''), JWT_SECRET);
    if (payload?.kind !== 'camera-download' || !payload.uid || !payload.url || !payload.filename) throw new Error('invalid token');
  } catch {
    return res.status(403).send('下载链接已失效，请重新拍摄。');
  }
  const safeUid = String(payload.uid).replace(/[^a-zA-Z0-9_-]/g, '_');
  const cloudMarker = `camera-temp/${safeUid}/`;
  const localMarker = `camera-temp-${safeUid}-`;
  const isLocal = String(payload.url).startsWith('/uploads/') && path.basename(payload.url).startsWith(localMarker);
  const isCloud = String(payload.url).includes(cloudMarker);
  if (!isLocal && !isCloud) return res.status(403).send('无效的下载资源。');
  try {
    let buffer;
    let contentType = 'application/octet-stream';
    if (isLocal) {
      const filenameOnDisk = path.basename(decodeURIComponent(String(payload.url).slice('/uploads/'.length)));
      const target = path.resolve(uploadsDir, filenameOnDisk);
      if (!target.startsWith(path.resolve(uploadsDir) + path.sep)) return res.status(403).end();
      buffer = await fs.promises.readFile(target);
      contentType = fileStorage.provider === 'local' ? (EXT_MIME[path.extname(filenameOnDisk).toLowerCase()] || 'application/octet-stream') : contentType;
    } else {
      // 使用服务端密钥读取对象，不依赖 bucket 是否开放匿名公开访问。
      const base = config.supabase.url.replace(/\/+$/, '');
      const bucket = String(config.supabase.bucket || '');
      const prefix = `${base}/storage/v1/object/public/${bucket}/`;
      const storedUrl = String(payload.url);
      if (!storedUrl.startsWith(prefix)) return res.status(403).send('下载资源地址无效。');
      const rawObjectPath = storedUrl.slice(prefix.length);
      const objectParts = rawObjectPath.split('/').map(part => decodeURIComponent(part));
      if (!objectParts.length || objectParts.some(part => !part || part === '.' || part === '..')) {
        return res.status(403).send('下载资源路径无效。');
      }
      const objectPath = objectParts.map(encodeURIComponent).join('/');
      const objectUrl = `${base}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`;
      const upstream = await fetch(objectUrl, {
        method: 'GET',
        headers: {
          apikey: config.supabase.serviceKey,
          Authorization: `Bearer ${config.supabase.serviceKey}`,
        },
        cache: 'no-store',
      });
      if (upstream.status === 404) return res.status(404).send('服务器存储中没有找到这张照片。');
      if (!upstream.ok) {
        console.error('[camera/temp/download] storage read failed:', upstream.status, (await upstream.text().catch(() => '')).slice(0, 200));
        return res.status(502).send(`服务器读取照片失败（存储服务 ${upstream.status}），照片本身未因此删除，请稍后重试。`);
      }
      buffer = Buffer.from(await upstream.arrayBuffer());
      contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    }
    const filename = String(payload.filename).replace(/[\\\\/\\r\\n\\"]/g, '_').slice(0, 120) || 'campus-photo.jpg';
    const encoded = encodeURIComponent(filename);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', `inline; filename="campus-photo"; filename*=UTF-8''${encoded}`);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // 不在首次响应完成时删除文件：浏览器/WebView 可能会重试或延迟读取下载流。
    // 临时文件保留到签名链接有效期结束，由上传时的过期清理逻辑回收。
    return res.status(200).send(buffer);
  } catch (error) {
    console.error('[camera/temp/download] failed:', error.message);
    if (error && error.code === 'ENOENT') return res.status(404).send('服务器存储中没有找到这张照片。');
    return res.status(502).send('服务器读取照片失败，照片可能仍保存在存储中，请稍后重试。');
  }
});

app.delete('/api/camera/temp', auth, async (req, res) => {
  const url = String(req.body?.url || '');
  const safeUid = String(req.user.uid).replace(/[^a-zA-Z0-9_-]/g, '_');
  const ownedMarker = `camera-temp/${safeUid}/`;
  const localMarker = `camera-temp-${safeUid}-`;
  const isOwnedCloud = url.includes(ownedMarker);
  const isOwnedLocal = url.startsWith('/uploads/') && path.basename(url).startsWith(localMarker);
  if (!isOwnedCloud && !isOwnedLocal) return res.status(403).json({ error: '无权删除该临时图片' });
  try {
    await fileStorage.deleteByUrl(url, uploadsDir);
    return res.json({ ok: true, deleted: true });
  } catch (error) {
    console.error('[camera/temp] cleanup failed:', error.message);
    return res.status(500).json({ error: '临时图片清理失败' });
  }
});

// ---------- Upload post media (image / video / audio) ----------
// The client uploads media first, then publishes the post with the returned URLs.
app.post('/api/upload/media', auth, mediaUpload.array('files', 100), async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: '请选择要上传的媒体文件' });
  const uploaded = [];
  try {
    for (const file of files) {
      const originalName = String(file.originalname || 'media').replace(/[\\/\\?%*:|"<>]/g, '_').slice(0, 120) || 'media';
      const key = `posts/${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${originalName}`;
      const url = await fileStorage.saveFile(file, key);
      uploaded.push({
        type: mediaKind(file.mimetype, file.originalname),
        url,
        name: file.originalname || originalName,
      });
    }
    return res.json({ files: uploaded });
  } catch (e) {
    console.error('[upload/media] 媒体上传失败:', e.message);
    return res.status(500).json({ error: '媒体上传失败，请检查存储服务配置后重试' });
  }
});

// ---------- Upload avatar ----------
app.post('/api/upload/avatar', auth, upload.single('avatar'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请上传图片' });
  const current = await db.prepare('SELECT avatar_upload_used FROM users WHERE id = ?').get(req.user.dbId);
  if (!current || current.avatar_upload_used) return res.status(403).json({ error: '本地图片头像仅允许首次设置一次，之后请使用头像创作画板' });
  let url;
  try {
    url = await fileStorage.saveFile(req.file, 'avatars/' + Date.now() + '-' + req.file.originalname);
  } catch (e) {
    console.error('头像上传失败:', e.message);
    return res.status(500).json({ error: '头像上传失败' });
  }
  let artworkId = null;
  try {
    await db.transaction(async (tx) => {
      const saved = await tx.prepare('UPDATE users SET avatar = ?, avatar_upload_used = TRUE WHERE id = ? AND avatar_upload_used = FALSE').run(url, req.user.dbId);
      if (!saved.changes) throw new Error('AVATAR_UPLOAD_USED');
      const artwork = await tx.prepare(
        "INSERT INTO avatar_artworks (creator_user_id, owner_user_id, url, name, status) VALUES (?, ?, ?, '首次上传头像', 'owned') RETURNING id"
      ).run(req.user.dbId, req.user.dbId, url);
      artworkId = artwork.lastInsertRowid;
    });
  } catch (error) {
    if (error.message === 'AVATAR_UPLOAD_USED') return res.status(403).json({ error: '本地图片头像仅允许首次设置一次' });
    console.error('头像库记录失败:', error.message);
    return res.status(500).json({ error: '头像保存失败，请重试' });
  }
  res.json({ url, artworkId, avatarUploadUsed: true });
});

app.post('/api/avatar/create', auth, async (req, res) => {
  const dataUrl = String(req.body.dataUrl || '');
  const name = String(req.body.name || '原创头像').trim().slice(0, 30) || '原创头像';
  const match = /^data:image\/(png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return res.status(400).json({ error: '头像必须由站内创作画板生成' });
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 1024 * 1024) return res.status(400).json({ error: '头像图片需小于 1MB' });
  const ext = match[1] === 'webp' ? 'webp' : 'png';
  let url;
  try {
    url = await fileStorage.saveFile({ buffer: bytes, originalname: 'avatar-created-' + Date.now() + '.' + ext, mimetype: 'image/' + ext }, 'avatars/created-' + Date.now() + '.' + ext);
  } catch (e) {
    console.error('头像创作保存失败:', e.message);
    return res.status(500).json({ error: '头像保存失败' });
  }
  let artworkId = null;
  await db.transaction(async (tx) => {
    const created = await tx.prepare(
      "INSERT INTO avatar_artworks (creator_user_id, owner_user_id, url, name, status) VALUES (?, ?, ?, ?, 'owned') RETURNING id"
    ).run(req.user.dbId, req.user.dbId, url, name);
    artworkId = created.lastInsertRowid;
    await tx.prepare('UPDATE users SET avatar = ?, avatar_upload_used = TRUE WHERE id = ?').run(url, req.user.dbId);
  });
  res.json({ url, artworkId, avatarUploadUsed: true });
});

// ---------- Friends ----------
app.get('/api/friends', auth, async (req, res) => {
  const list = await db.prepare(
    `SELECT u.uid, u.nickname, u.avatar, u.bio
     FROM friends f
     JOIN users u ON u.uid = CASE WHEN f.requester_uid = ? THEN f.addressee_uid ELSE f.requester_uid END
     WHERE f.status = 'accepted' AND (f.requester_uid = ? OR f.addressee_uid = ?)
     ORDER BY f.id DESC`
  ).all(req.user.uid, req.user.uid, req.user.uid);
  res.json(list);
});

app.get('/api/friends/requests', auth, async (req, res) => {
  const list = await db.prepare(
    `SELECT u.uid, u.nickname, u.avatar, u.bio, f.created_at
     FROM friends f JOIN users u ON u.uid = f.requester_uid
     WHERE f.addressee_uid = ? AND f.status = 'pending'
     ORDER BY f.id DESC`
  ).all(req.user.uid);
  res.json(list);
});

app.post('/api/friends/request/:uid', auth, async (req, res) => {
  const targetUid = req.params.uid;
  if (targetUid === req.user.uid) return res.status(400).json({ error: '不能添加自己为好友' });
  const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(targetUid);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  const existing = await db.prepare(
    `SELECT * FROM friends WHERE (requester_uid = ? AND addressee_uid = ?) OR (requester_uid = ? AND addressee_uid = ?)`
  ).get(req.user.uid, targetUid, targetUid, req.user.uid);
  if (existing) {
    if (existing.status === 'accepted') return res.json({ status: 'accepted' });
    if (existing.requester_uid === req.user.uid) return res.json({ status: 'pending' });
    // 对方已向我发过请求，直接成为好友
    await db.prepare(`UPDATE friends SET status = 'accepted' WHERE id = ?`).run(existing.id);
    return res.json({ status: 'accepted' });
  }
  await db.prepare(`INSERT INTO friends (requester_uid, addressee_uid) VALUES (?, ?) RETURNING id`).run(req.user.uid, targetUid);
  await notify(target.id, 'friend_request', req.user.uid, null, null);
  res.json({ status: 'pending' });
});

app.post('/api/friends/accept/:uid', auth, async (req, res) => {
  const result = await db.prepare(
    `UPDATE friends SET status = 'accepted' WHERE requester_uid = ? AND addressee_uid = ? AND status = 'pending'`
  ).run(req.params.uid, req.user.uid);
  if (result.changes === 0) return res.status(404).json({ error: '没有待处理的好友请求' });
  res.json({ ok: true });
});

app.delete('/api/friends/:uid', auth, async (req, res) => {
  await db.prepare(
    `DELETE FROM friends WHERE (requester_uid = ? AND addressee_uid = ?) OR (requester_uid = ? AND addressee_uid = ?)`
  ).run(req.user.uid, req.params.uid, req.params.uid, req.user.uid);
  res.json({ ok: true });
});

// ---------- Intimacy：好友之间的亲密关系绑定 ----------
// 规则：必须先是好友 → 一方发起 → 对方同意 → 双方各占一个「绑定槽位」，
// 每人同时最多一个关系；任一方解绑即整条关系删除，双方同时恢复可绑定状态。
const INTIMACY_TYPES = ['闺蜜', '兄弟', '死党', '搭子', '同学', '学习搭子'];
const intimacyPairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// 当前关系（pending / accepted 都返回，供前端区分「等待对方同意」和「已绑定」）
app.get('/api/intimacy', auth, async (req, res) => {
  const bonds = await db.prepare(
    `SELECT b.id, b.relation_type, b.status, b.requester_uid, b.addressee_uid,
            b.created_at, b.decided_at,
            u.uid AS peer_uid, u.nickname AS peer_nickname, u.avatar AS peer_avatar
     FROM intimacy_bonds b
     JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
     WHERE (b.requester_uid = ? OR b.addressee_uid = ?) AND b.status IN ('pending', 'accepted')
     ORDER BY b.id DESC`
  ).all(req.user.uid, req.user.uid, req.user.uid);
  res.json(bonds.map((bond) => ({ ...bond, is_requester: bond.requester_uid === req.user.uid })));
});

// 发给我的、待处理的绑定申请
app.get('/api/intimacy/requests', auth, async (req, res) => {
  const list = await db.prepare(
    `SELECT b.id, b.relation_type, b.created_at,
            u.uid, u.nickname, u.avatar, u.bio
     FROM intimacy_bonds b JOIN users u ON u.uid = b.requester_uid
     WHERE b.addressee_uid = ? AND b.status = 'pending'
     ORDER BY b.id DESC`
  ).all(req.user.uid);
  res.json(list);
});

// 可选关系类型（前端不硬编码，便于以后调整）
app.get('/api/intimacy/options', async (req, res) => {
  res.json({ types: INTIMACY_TYPES });
});

app.post('/api/intimacy/request/:uid', auth, async (req, res) => {
  const targetUid = req.params.uid;
  const relationType = String((req.body && req.body.relationType) || '').trim().slice(0, 24);
  if (targetUid === req.user.uid) return res.status(400).json({ error: '不能和自己绑定亲密关系' });
  if (!relationType) return res.status(400).json({ error: '请填写你们的关系称呼' });
  const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(targetUid);
  if (!target) return res.status(404).json({ error: '用户不存在' });

  // 前置条件：双方已是好友
  const friend = await db.prepare(
    `SELECT id FROM friends WHERE status = 'accepted'
       AND ((requester_uid = ? AND addressee_uid = ?) OR (requester_uid = ? AND addressee_uid = ?))`
  ).get(req.user.uid, targetUid, targetUid, req.user.uid);
  if (!friend) return res.status(400).json({ error: '请先和对方成为好友，再发起亲密关系绑定' });

  // 每个用户可以拥有多段亲密关系，但同一对用户只允许一条有效关系。
  const key = intimacyPairKey(req.user.uid, targetUid);
  const existingPair = await db.prepare(
    `SELECT id, status FROM intimacy_bonds WHERE pair_key = ? AND status IN ('pending', 'accepted') LIMIT 1`
  ).get(key);
  if (existingPair) {
    return res.status(409).json({ error: existingPair.status === 'accepted' ? '你们已经建立了亲密关系' : '你们之间已有待处理的关系申请' });
  }
  // 清掉这一对人历史的 rejected 记录，避免 pair_key 唯一约束挡住重新发起
  await db.prepare(`DELETE FROM intimacy_bonds WHERE pair_key = ?`).run(key);
  await db.prepare(
    `INSERT INTO intimacy_bonds (pair_key, requester_uid, addressee_uid, relation_type) VALUES (?, ?, ?, ?) RETURNING id`
  ).run(key, req.user.uid, targetUid, relationType);
  await notify(target.id, 'intimacy_request', req.user.uid, null, `想和你成为「${relationType}」`);
  res.json({ status: 'pending' });
});

app.post('/api/intimacy/accept/:uid', auth, async (req, res) => {
  const requesterUid = req.params.uid;
  try {
    const bond = await db.transaction(async (tx) => {
      const row = await tx.prepare(
        `SELECT * FROM intimacy_bonds
         WHERE requester_uid = ? AND addressee_uid = ? AND status = 'pending'`
      ).get(requesterUid, req.user.uid);
      if (!row) {
        const e = new Error('没有待处理的亲密关系申请');
        e.status = 404;
        throw e;
      }
      await tx.prepare(
        `UPDATE intimacy_bonds SET status = 'accepted', decided_at = ${NOW_TEXT} WHERE id = ?`
      ).run(row.id);
      return row;
    });
    const sender = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(requesterUid);
    if (sender) {
      await notify(sender.id, 'system', 'system', null,
        `你发起的「${bond.relation_type}」亲密关系已被同意，现在你们已绑定啦 🎉`);
    }
    res.json({ ok: true, relation_type: bond.relation_type });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    if (e.code === '23505') return res.status(409).json({ error: '其中一方已有亲密关系，无法绑定' });
    console.error('[intimacy] 同意失败:', e.message);
    res.status(500).json({ error: '绑定失败，请稍后重试' });
  }
});

app.post('/api/intimacy/reject/:uid', auth, async (req, res) => {
  const result = await db.prepare(
    `UPDATE intimacy_bonds SET status = 'rejected', decided_at = ${NOW_TEXT}
     WHERE requester_uid = ? AND addressee_uid = ? AND status = 'pending'`
  ).run(req.params.uid, req.user.uid);
  if (result.changes === 0) return res.status(404).json({ error: '没有待处理的申请' });
  res.json({ ok: true });
});

// 撤回未同意的申请 / 解除已生效的关系（任一方均可）
app.delete('/api/intimacy/:id', auth, async (req, res) => {
  const bond = await db.prepare(
    `SELECT b.*, u.id AS peer_db_id
     FROM intimacy_bonds b
     JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
     WHERE b.id = ? AND (b.requester_uid = ? OR b.addressee_uid = ?)
       AND b.status IN ('pending', 'accepted')`
  ).get(req.user.uid, Number(req.params.id), req.user.uid, req.user.uid);
  if (!bond) return res.status(404).json({ error: '这条关系不存在或已解除' });
  const withdrawing = bond.status === 'pending' && bond.requester_uid === req.user.uid;
  await db.prepare(`DELETE FROM intimacy_bonds WHERE id = ?`).run(bond.id);
  if (!withdrawing) await notify(bond.peer_db_id, 'system', 'system', null, `你的「${bond.relation_type}」亲密关系已由对方解除`);
  res.json({ ok: true, withdrawing });
});

app.delete('/api/intimacy', auth, async (req, res) => {
  try {
    const info = await db.transaction(async (tx) => {
      const row = await tx.prepare(
        `SELECT b.*, u.id AS peer_db_id
         FROM intimacy_bonds b
         JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
         WHERE (b.requester_uid = ? OR b.addressee_uid = ?) AND b.status IN ('pending', 'accepted')
         ORDER BY b.id DESC LIMIT 1`
      ).get(req.user.uid, req.user.uid, req.user.uid);
      if (!row) {
        const e = new Error('当前没有亲密关系或待处理申请');
        e.status = 404;
        throw e;
      }
      const withdrawing = row.status === 'pending' && row.requester_uid === req.user.uid;
      // 删除 bond 会级联清掉双方槽位，两人同时恢复可绑定状态
      await tx.prepare(`DELETE FROM intimacy_bonds WHERE id = ?`).run(row.id);
      return { peer_db_id: row.peer_db_id, relation_type: row.relation_type, withdrawing };
    });
    if (!info.withdrawing) {
      await notify(info.peer_db_id, 'system', 'system', null,
        `你的「${info.relation_type}」亲密关系已由对方解除`);
    }
    res.json({ ok: true, withdrawing: info.withdrawing });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error('[intimacy] 解绑失败:', e.message);
    res.status(500).json({ error: '操作失败，请稍后重试' });
  }
});

// ---------- Messages ----------
app.get('/api/messages/conversations', auth, async (req, res) => {
  const rows = await db.prepare(
    `SELECT * FROM messages WHERE from_uid = ? OR to_uid = ? ORDER BY id DESC`
  ).all(req.user.uid, req.user.uid);

  const peers = [];
  const map = new Map();
  // 已拉黑的用户不出现在会话列表
  const blockedRows = await db.prepare(`SELECT blocked_uid FROM blocks WHERE blocker_uid = ?`).all(req.user.uid);
  const blockedSet = new Set(blockedRows.map((r) => r.blocked_uid));
  for (const m of rows) {
    const peer = m.from_uid === req.user.uid ? m.to_uid : m.from_uid;
    if (blockedSet.has(peer)) continue;
    if (!map.has(peer)) {
      const preview = m.content || (m.share_type
        ? (m.share_type === 'post' ? '[分享的帖子]' : m.share_type === 'profile' ? '[分享的主页]' : '[分享]')
        : (m.media ? '[图片/视频/语音]' : ''));
      map.set(peer, { uid: peer, last_content: preview, last_time: m.created_at, unread: 0 });
      peers.push(peer);
    }
    if (m.to_uid === req.user.uid && m.from_uid === peer && !m.read) map.get(peer).unread += 1;
  }

  if (peers.length > 0) {
    const placeholders = peers.map(() => '?').join(', ');
    const users = await db.prepare(`SELECT uid, nickname, avatar FROM users WHERE uid IN (${placeholders})`).all(...peers);
    const userMap = new Map(users.map((u) => [u.uid, u]));
    for (const c of map.values()) {
      const u = userMap.get(c.uid);
      c.nickname = u ? u.nickname : '';
      c.avatar = u ? u.avatar : null;
    }
  }
  res.json([...map.values()]);
});

app.get('/api/messages/:uid', auth, async (req, res) => {
  const peerUid = req.params.uid;
  if (peerUid === req.user.uid) return res.status(400).json({ error: '不能和自己私信' });
  const peer = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(peerUid);
  if (!peer) return res.status(404).json({ error: '用户不存在' });
  await db.prepare(`UPDATE messages SET read = TRUE WHERE from_uid = ? AND to_uid = ? AND read = FALSE`).run(peerUid, req.user.uid);
  const afterId = Math.max(0, Number.parseInt(req.query.after_id || '0', 10) || 0);
  const list = await db.prepare(
    `SELECT m.id, m.from_uid, m.to_uid, m.content, m.media, m.share_type, m.share_id, m.body_pruned_at, m.read,
            m.recalled, m.quote_id, m.created_at,
            q.content AS quote_content, q.from_uid AS quote_from_uid, q.recalled AS quote_recalled,
            (SELECT nickname FROM users qu WHERE qu.uid = q.from_uid) AS quote_from_nickname
     FROM messages m LEFT JOIN messages q ON q.id = m.quote_id
     WHERE ((m.from_uid = ? AND m.to_uid = ?) OR (m.from_uid = ? AND m.to_uid = ?))
       AND m.id > ?
     ORDER BY m.id ASC`
  ).all(req.user.uid, peerUid, peerUid, req.user.uid, afterId);
  list.forEach((m) => { m.media = m.recalled ? [] : parseMedia(m.media); });
  res.json(list);
});

// 仅标记已读（用于消息页轮询 / 已读回执）
app.post('/api/messages/read/:uid', auth, async (req, res) => {
  await db.prepare(`UPDATE messages SET read = TRUE WHERE from_uid = ? AND to_uid = ? AND read = FALSE`)
    .run(req.params.uid, req.user.uid);
  res.json({ ok: true });
});

// 客户端先写入独立 IndexedDB，再提交逐条保存回执。当前阶段只记录回执，不自动清除服务端正文。
app.post('/api/messages/:uid/stored', auth, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 300);
  let acknowledged = 0;
  for (const id of ids) {
    const msg = await db.prepare(
      `SELECT id FROM messages WHERE id = ? AND (from_uid = ? OR to_uid = ?)`
    ).get(id, req.user.uid, req.user.uid);
    if (!msg) continue;
    await db.prepare(
      `INSERT INTO message_delivery_receipts (message_id, user_uid, stored_at)
       VALUES (?, ?, ${NOW_TEXT}) ON CONFLICT (message_id, user_uid)
       DO UPDATE SET stored_at = COALESCE(message_delivery_receipts.stored_at, EXCLUDED.stored_at)`
    ).run(id, req.user.uid);
    acknowledged += 1;
  }
  const pruned = await db.prepare(`
    WITH candidates AS (
      SELECT m.id FROM messages m
      WHERE ((m.from_uid = ? AND m.to_uid = ?) OR (m.from_uid = ? AND m.to_uid = ?))
        AND m.body_pruned_at IS NULL AND m.body_hash IS NOT NULL AND m.recalled = FALSE
        AND (
          (EXISTS (SELECT 1 FROM message_delivery_receipts r WHERE r.message_id = m.id)
           AND NOT EXISTS (SELECT 1 FROM message_delivery_receipts r WHERE r.message_id = m.id AND r.stored_at IS NULL))
          OR m.created_at < to_char(now() AT TIME ZONE 'Asia/Shanghai' - interval '30 days','YYYY-MM-DD HH24:MI:SS')
        )
      ORDER BY m.id ASC LIMIT 100
    )
    UPDATE messages SET content = '', media = NULL, share_type = NULL, share_id = NULL, body_pruned_at = ${NOW_TEXT}
    WHERE id IN (SELECT id FROM candidates)
  `).run(req.user.uid, req.params.uid, req.params.uid, req.user.uid);
  res.json({ ok: true, acknowledged, pruned: pruned.changes || 0 });
});

// 本地仍有副本的会话参与者可以随时把消息补回服务器，不要求对端同时在线。
app.post('/api/messages/:uid/restore', auth, async (req, res) => {
  const peerUid = String(req.params.uid || '');
  const peer = await db.prepare(`SELECT uid FROM users WHERE uid = ?`).get(peerUid);
  if (!peer || peerUid === req.user.uid) return res.status(404).json({ error: '会话不存在' });
  const rows = Array.isArray(req.body.messages) ? req.body.messages.slice(0, 50) : [];
  let restored = 0;
  for (const row of rows) {
    const id = Number(row?.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    const msg = await db.prepare(
      `SELECT id, from_uid, to_uid, body_hash, body_pruned_at, recalled
       FROM messages WHERE id = ? AND ((from_uid = ? AND to_uid = ?) OR (from_uid = ? AND to_uid = ?))`
    ).get(id, req.user.uid, peerUid, peerUid, req.user.uid);
    if (!msg || !msg.body_pruned_at || !msg.body_hash || msg.recalled) continue;
    const content = String(row.content || '').slice(0, 3000);
    const media = parseMedia(row.media);
    const shareType = row.share_type ? String(row.share_type).slice(0, 40) : null;
    const shareId = row.share_id ? String(row.share_id).slice(0, 120) : null;
    if (hashChatBody(content, media, shareType, shareId) !== msg.body_hash) continue;
    const result = await db.prepare(
      `UPDATE messages SET content = ?, media = ?, share_type = ?, share_id = ?, body_pruned_at = NULL
       WHERE id = ? AND body_pruned_at IS NOT NULL AND body_hash = ?`
    ).run(content, JSON.stringify(media), shareType, shareId, id, msg.body_hash);
    restored += result.changes || 0;
  }
  res.json({ ok: true, restored, peerOnline: null });
});

app.post('/api/messages', auth, async (req, res) => {
  const { to, content, shareType, shareId, quoteId } = req.body;
  const media = parseMedia(req.body.media);
  const share = shareType && shareId ? { type: String(shareType), id: String(shareId) } : null;
  if (!to) return res.status(400).json({ error: '请选择接收者' });
  if ((!content || !String(content).trim()) && media.length === 0 && !share) {
    return res.status(400).json({ error: '消息内容不能为空' });
  }
  if (to === req.user.uid) return res.status(400).json({ error: '不能给自己发私信' });
  const peer = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(to);
  if (!peer) return res.status(404).json({ error: '用户不存在' });
  // 任一方向存在拉黑关系则禁止私信
  const blocked = await db.prepare(
    `SELECT id FROM blocks WHERE (blocker_uid = ? AND blocked_uid = ?) OR (blocker_uid = ? AND blocked_uid = ?)`
  ).get(req.user.uid, to, to, req.user.uid);
  if (blocked) return res.status(403).json({ error: '由于拉黑关系，无法发送私信' });
  // 引用回复：只能引用当前会话内的消息
  let quote = null;
  if (quoteId) {
    quote = await db.prepare(
      `SELECT id FROM messages WHERE id = ? AND ((from_uid = ? AND to_uid = ?) OR (from_uid = ? AND to_uid = ?))`
    ).get(Number(quoteId), req.user.uid, to, to, req.user.uid);
    if (!quote) return res.status(400).json({ error: '引用的消息不存在' });
  }
  const text = String(content || '').trim();
  // 5 秒内相同接收者 + 相同内容视为重复提交（防连点、防重复发布）
  const duplicate = await db.prepare(
    `SELECT id FROM messages
     WHERE from_uid = ? AND to_uid = ? AND content = ? AND COALESCE(media, '[]') = ?
       AND recalled = FALSE
       AND created_at >= to_char(now() AT TIME ZONE 'Asia/Shanghai' - interval '5 seconds','YYYY-MM-DD HH24:MI:SS')
     LIMIT 1`
  ).get(req.user.uid, to, text, JSON.stringify(media));
  if (duplicate) return res.status(429).json({ error: '请勿重复发送相同内容' });
  const shareTypeValue = share ? share.type : null;
  const shareIdValue = share ? share.id : null;
  const bodyHash = hashChatBody(text, media, shareTypeValue, shareIdValue);
  const result = await db.prepare(
    `INSERT INTO messages (from_uid, to_uid, content, media, share_type, share_id, quote_id, body_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).run(req.user.uid, to, text, JSON.stringify(media), shareTypeValue, shareIdValue, quote ? quote.id : null, bodyHash);
  await db.prepare(`INSERT INTO message_delivery_receipts (message_id, user_uid) VALUES (?, ?), (?, ?) ON CONFLICT DO NOTHING`).run(result.lastInsertRowid, req.user.uid, result.lastInsertRowid, to);
  const stickerOnly = media.length > 0 && media.every((m) => m.type === 'sticker');
  const notifyText = text || (share ? (share.type === 'post' ? '分享了一个帖子' : '分享了主页') : stickerOnly ? '[表情包]' : '[图片/视频/语音]');
  await notify(peer.id, 'message', req.user.uid, share && share.type === 'post' ? Number(share.id) : null, notifyText.slice(0, 60));
  res.json({ id: result.lastInsertRowid });
});

// 撤回自己发送的私信（保留占位提示）
app.delete('/api/messages/:id', auth, async (req, res) => {
  const msg = await db.prepare(`SELECT id, from_uid, recalled FROM messages WHERE id = ?`).get(req.params.id);
  if (!msg) return res.status(404).json({ error: '消息不存在' });
  if (msg.from_uid !== req.user.uid) return res.status(403).json({ error: '只能撤回自己发送的消息' });
  if (msg.recalled) return res.status(400).json({ error: '消息已撤回' });
  await db.prepare(
    `UPDATE messages
     SET original_content = content, original_media = media,
         original_share_type = share_type, original_share_id = share_id,
         recalled = TRUE, recalled_at = ${NOW_TEXT},
         content = '', media = NULL, share_type = NULL, share_id = NULL
     WHERE id = ?`
  ).run(msg.id);
  res.json({ ok: true });
});

// ---------- Admin ----------
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false,
  message: { error: '尝试次数过多，请 15 分钟后再试' },
});
function matchesAdminPassword(input, expected) {
  if (!expected) return false;
  const a = Buffer.from(String(input || ''), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
app.post('/api/admin/login', adminLoginLimiter, (req, res) => {
  if (!config.adminTokenSecret) return res.status(503).json({ error: '管理员会话密钥未配置' });
  if (!config.adminPassword && !config.superAdminPassword) return res.status(503).json({ error: '管理员密码尚未在服务器环境变量中配置' });
  const password = String(req.body?.password || '');
  const role = matchesAdminPassword(password, config.superAdminPassword) ? 'super'
    : matchesAdminPassword(password, config.adminPassword) ? 'admin' : '';
  if (!role) return res.status(401).json({ error: '管理员密码错误' });
  const token = jwt.sign({ kind: 'admin', role }, config.adminTokenSecret, { expiresIn: '12h' });
  res.json({ token, role, expiresIn: 43200 });
});
app.get('/api/admin/whoami', adminAuth, (req, res) => {
  res.json({ role: req.adminRole || 'admin' });
});

app.post('/api/admin/notify', superAuth, async (req, res) => {
  const { uids, all, content, image, badgeText, badgeColor } = req.body;
  if (!content || !String(content).trim()) return res.status(400).json({ error: '通知内容不能为空' });
  const text = String(content).trim();
  const img = image ? String(image) : null;
  const badge = badgeText ? String(badgeText).slice(0, 20) : null;
  const badgeClr = badgeColor ? String(badgeColor).slice(0, 30) : null;
  let sent = 0;
  if (all) {
    const result = await db.prepare(
      `INSERT INTO notifications (user_id, type, from_user, content, image, badge_text, badge_color)
       SELECT id, 'system', 'system', ?, ?, ?, ? FROM users RETURNING id`
    ).run(text, img, badge, badgeClr);
    sent = result.changes;
  } else {
    if (!Array.isArray(uids) || uids.length === 0) return res.status(400).json({ error: '请提供接收用户 uid' });
    for (const uid of uids) {
      if (typeof uid !== 'string' || !uid.trim()) continue;
      const result = await db.prepare(
        `INSERT INTO notifications (user_id, type, from_user, content, image, badge_text, badge_color)
         SELECT id, 'system', 'system', ?, ?, ?, ? FROM users WHERE uid = ? RETURNING id`
      ).run(text, img, badge, badgeClr, uid.trim());
      sent += result.changes;
    }
  }
  await logAdminAction(req, 'send_notification', 'notification', all ? 'all' : (uids || []).join(','), text.slice(0, 100), badge || '');
  res.json({ sent });
});

app.get('/api/admin/posts', adminAuth, async (req, res) => {
  const { status, page = 1, pageSize = 50 } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  let where = '';
  const params = [];
  if (status === 'pending') where = "WHERE p.admin_reviewed = FALSE AND p.status <> 'rejected'";
  else if (status === 'approved') where = "WHERE p.status = 'approved' AND p.admin_reviewed = TRUE";
  else if (status === 'rejected') where = "WHERE p.status = 'rejected'";
  const total = (await db.prepare(`SELECT COUNT(*) as c FROM posts p ${where}`).get(...params)).c;
  const posts = await db.prepare(
    `SELECT p.id, p.category, p.content, p.tags, p.images, p.media, p.status, p.admin_reviewed, p.review_note,
            p.likes, p.views, p.created_at, p.quote_post_id, p.activity_signup_required,
            p.is_anonymous, p.is_hot, p.is_pinned, p.nickname, p.client_ip, p.user_agent, p.is_staff, p.staff_role,
            CASE WHEN p.user_id IS NULL THEN NULL ELSE u.uid END AS user_id
     FROM posts p LEFT JOIN users u ON u.id = p.user_id
     ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`
  ).all(...params, Number(pageSize), offset);
  posts.forEach(p => {
    p.images = p.images ? JSON.parse(p.images) : [];
    p.media = parseMedia(p.media);
    p.tags = p.tags ? JSON.parse(p.tags) : [];
  });
  res.json({ total, posts });
});

app.get('/api/admin/posts/:id', adminAuth, async (req, res) => {
  const post = await db.prepare(`SELECT * FROM posts WHERE id = ?`).get(req.params.id);
  if (!post) return res.status(404).json({ error: '帖子不存在' });
  post.images = post.images ? JSON.parse(post.images) : [];
  post.media = parseMedia(post.media);
  post.tags = post.tags ? JSON.parse(post.tags) : [];

  const authorId = post.user_id;
  const author = authorId
    ? await db.prepare(
        `SELECT id, uid, username, nickname, avatar, real_name, class_name, address, email, wechat, qq, phone, created_at
         FROM users WHERE id = ?`
      ).get(authorId)
    : null;
  post.user_id = author ? author.uid : null;
  const commentCount = (await db.prepare(`SELECT COUNT(*) as c FROM comments WHERE post_id = ?`).get(req.params.id)).c;
  const comments = await db.prepare(
    `SELECT c.id, c.parent_id, c.content, c.media, c.nickname, c.created_at, c.likes,
            CASE WHEN c.user_id IS NULL THEN NULL ELSE u.uid END AS user_id
     FROM comments c LEFT JOIN users u ON u.id = c.user_id
     WHERE c.post_id = ? ORDER BY c.id ASC`
  ).all(req.params.id);
  comments.forEach((c) => { c.media = parseMedia(c.media); });

  res.json({
    post,
    author,
    comments,
    stats: { comments: commentCount, likes: post.likes },
    is_anonymous: !!post.is_anonymous,
    client_ip: post.client_ip || '',
    user_agent: post.user_agent || '',
  });
});

app.put('/api/admin/posts/:id', adminAuth, async (req, res) => {
  const { status, is_hot, is_pinned, note, reason } = req.body || {};
  const noteText = typeof note === 'string' ? note : (typeof reason === 'string' ? reason : undefined);
  const target = await db.prepare(`SELECT id, user_id, content, review_note FROM posts WHERE id = ?`).get(req.params.id);
  if (!target) return res.status(404).json({ error: '帖子不存在' });
  const sets = [];
  const params = [];
  if (req.body.category !== undefined) {
    const category = String(req.body.category || '').trim();
    const cat = await db.prepare(`SELECT id FROM categories WHERE name = ?`).get(category);
    if (!cat) return res.status(400).json({ error: '板块不存在' });
    sets.push('category = ?');
    params.push(category);
  }
  if (status !== undefined) {
    if (!['approved', 'rejected', 'pending'].includes(status)) return res.status(400).json({ error: '无效状态' });
    // 帖子发布即公开；管理员复核是独立标记。重审不会把公开帖子重新隐藏。
    sets.push('status = ?', 'admin_reviewed = ?');
    params.push(status === 'pending' ? 'approved' : status, status !== 'pending');
  }
  if (noteText !== undefined) {
    sets.push('review_note = ?');
    params.push(noteText.slice(0, 500));
  }
  if (is_hot !== undefined) {
    // 仅已通过的帖子可设为热门帖
    if (is_hot === true || is_hot === 'true' || is_hot === 1) {
      const post = await db.prepare(`SELECT status FROM posts WHERE id = ?`).get(req.params.id);
      if (!post) return res.status(404).json({ error: '帖子不存在' });
      if (post.status !== 'approved') return res.status(400).json({ error: '仅已通过的帖子可设为热门' });
    }
    sets.push('is_hot = ?');
    params.push(is_hot === true || is_hot === 'true' || is_hot === 1);
  }
  if (is_pinned !== undefined) {
    if (req.adminRole !== 'super') return res.status(403).json({ error: '仅超级管理员可置顶' });
    const next = is_pinned === true || is_pinned === 'true' || is_pinned === 1;
    if (next) {
      const post = await db.prepare(`SELECT status FROM posts WHERE id = ?`).get(req.params.id);
      if (!post) return res.status(404).json({ error: '帖子不存在' });
      if (post.status !== 'approved') return res.status(400).json({ error: '仅已通过的帖子可置顶' });
      sets.push('is_pinned = ?', 'pinned_at = ?');
      params.push(true, NOW_TEXT);
    } else {
      sets.push('is_pinned = ?', 'pinned_at = ?');
      params.push(false, null);
    }
  }
  if (sets.length === 0) return res.json({ ok: true });
  params.push(req.params.id);
  await db.prepare(`UPDATE posts SET ${sets.join(', ')} WHERE id = ?`).run(...params);

  // 审核结果与理由通知作者，用户可在通知中看到完整处理详情
  if (status !== undefined && target.user_id) {
    const reasonText = noteText !== undefined ? noteText : (target.review_note || '');
    if (status === 'rejected') {
      await notify(target.user_id, 'system', 'system', target.id,
        `你的帖子未通过审核${reasonText ? `，理由：${reasonText}` : ''}`);
    } else if (status === 'approved') {
      await notify(target.user_id, 'system', 'system', target.id, '你的帖子已通过审核，现已公开显示');
    }
  }
  await logAdminAction(
    req,
    status === 'rejected' ? 'reject_post' : status === 'approved' ? 'approve_post' : 'update_post',
    'post',
    target.id,
    noteText !== undefined ? noteText : '',
    (target.content || '').slice(0, 60)
  );
  res.json({ ok: true });
});

app.delete('/api/admin/posts/:id', superAuth, async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: '帖子不存在' });
  const reason = String((req.body && req.body.reason) || req.query.reason || '').trim();
  const post = await db.prepare(`SELECT id, user_id, category, content, images, media FROM posts WHERE id = ?`).get(req.params.id);
  if (!post) return res.status(404).json({ error: '帖子不存在' });
  let authorName = '已注销用户';
  if (post.user_id) {
    const author = await db.prepare(`SELECT username FROM users WHERE id = ?`).get(post.user_id);
    if (author) authorName = `@${author.username}`;
  }
  if (post.images) {
    for (const img of JSON.parse(post.images)) {
      try { await fileStorage.deleteByUrl(img, uploadsDir); } catch (e) { console.error('[admin] 图片清理失败:', e.message); }
    }
  }
  for (const m of parseMedia(post.media)) {
    try { await fileStorage.deleteByUrl(m.url, uploadsDir); } catch (e) { console.error('[admin] 媒体清理失败:', e.message); }
  }
  // 删除后向作者发送带处理理由的系统通知（post_id 置空，避免随帖子通知清理一起删除）
  const notifyAuthor = async () => {
    if (!post.user_id) return;
    await notify(post.user_id, 'system', 'system', null,
      `你的帖子已被删除，理由：${reason || '违反社区规范'}（原帖内容：${(post.content || '') .slice(0, 40)}）`);
  };
  const requestedPenalty = req.body && req.body.penalty_points;
  if (requestedPenalty !== undefined && (!Number.isInteger(Number(requestedPenalty)) || Number(requestedPenalty) < 0 || Number(requestedPenalty) > 100)) {
    return res.status(400).json({ error: '信誉分扣除数量必须是 0-100 的整数' });
  }
  const settings = await db.prepare(`SELECT key,value FROM app_meta WHERE key IN ('force_delete_penalty_enabled','force_delete_penalty_points')`).all();
  const setting = Object.fromEntries(settings.map(r=>[r.key,r.value]));
  const penaltyEnabled = requestedPenalty !== undefined ? Number(requestedPenalty) > 0 : setting.force_delete_penalty_enabled !== 'false';
  const penaltyPoints = requestedPenalty !== undefined ? Number(requestedPenalty) : Math.max(0,Number(setting.force_delete_penalty_points ?? 10)||0);
  if (post.user_id) {
    const penalty = penaltyEnabled && penaltyPoints > 0 ? await penalizeAndMaybeBan(post.user_id, penaltyPoints) : null;
    await logAlert(`超级管理员删除帖子 #${post.id}（分类：${post.category}，作者：${authorName}）`);
    // 评论 / 点赞 / 收藏由外键级联删除；举报与通知没有外键，需显式清理
    await db.transaction(async (tx) => {
      await tx.prepare(`DELETE FROM reports WHERE post_id = ? OR comment_id IN (SELECT id FROM comments WHERE post_id = ?)`).run(req.params.id, req.params.id);
      await tx.prepare(`DELETE FROM notifications WHERE post_id = ?`).run(req.params.id);
      await tx.prepare(`DELETE FROM posts WHERE id = ?`).run(req.params.id);
    });
    await notifyAuthor();
    await logAdminAction(req, 'delete_post', 'post', post.id, reason, (post.content || '').slice(0, 60));
    return res.json({ ok: true, message: '帖子及关联数据已删除', reputation: penalty ? penalty.reputation : null, penalty_enabled: penaltyEnabled, penalty_points: penaltyEnabled ? penaltyPoints : 0 });
  }
  await db.transaction(async (tx) => {
    await tx.prepare(`DELETE FROM reports WHERE post_id = ? OR comment_id IN (SELECT id FROM comments WHERE post_id = ?)`).run(req.params.id, req.params.id);
    await tx.prepare(`DELETE FROM notifications WHERE post_id = ?`).run(req.params.id);
    await tx.prepare(`DELETE FROM posts WHERE id = ?`).run(req.params.id);
  });
  await logAdminAction(req, 'delete_post', 'post', post.id, reason, (post.content || '').slice(0, 60));
  res.json({ ok: true, message: '帖子及关联数据已删除' });
});

app.get('/api/admin/stats', superAuth, async (req, res) => {
  const totalPosts = (await db.prepare(`SELECT COUNT(*) as c FROM posts`).get()).c;
  const approvedPosts = (await db.prepare(`SELECT COUNT(*) as c FROM posts WHERE status='approved'`).get()).c;
  const pendingPosts = (await db.prepare(`SELECT COUNT(*) as c FROM posts WHERE status <> 'rejected' AND admin_reviewed = FALSE`).get()).c;
  const totalUsers = (await db.prepare(`SELECT COUNT(*) as c FROM users`).get()).c;
  const totalComments = (await db.prepare(`SELECT COUNT(*) as c FROM comments`).get()).c;
  const pendingReports = (await db.prepare(`SELECT COUNT(*) as c FROM reports WHERE status='pending'`).get()).c;
  const hotPosts = await db.prepare(`SELECT id, category, content, likes, views FROM posts WHERE status='approved' ORDER BY likes DESC LIMIT 5`).all();
  res.json({ totalPosts, approvedPosts, pendingPosts, totalUsers, totalComments, pendingReports, hotPosts });
});

app.get('/api/admin/reports', adminAuth, async (req, res) => {
  const status = String(req.query.status || 'pending');
  const where = status === 'all' ? '' : 'WHERE r.status = ?';
  const params = status === 'all' ? [] : [status];
  const reports = await db.prepare(`
    SELECT r.*, p.content as post_content, p.category as post_category, c.content as comment_content,
           (SELECT nickname FROM users WHERE id = r.user_id) AS reporter_nickname,
           (SELECT username FROM users WHERE id = r.user_id) AS reporter_username
    FROM reports r
    LEFT JOIN posts p ON r.post_id = p.id
    LEFT JOIN comments c ON r.comment_id = c.id
    ${where}
    ORDER BY r.id DESC LIMIT 200
  `).all(...params);
  res.json(reports);
});

app.put('/api/admin/reports/:id', adminAuth, async (req, res) => {
  const { status, note } = req.body;
  const allowed = ['pending', 'resolved', 'valid', 'invalid', 'ignored'];
  if (!allowed.includes(status)) return res.status(400).json({ error: '无效的举报处理状态' });
  const noteText = note ? String(note).slice(0, 500) : '';
  const report = await db.prepare(`SELECT id, post_id, comment_id, user_id, status FROM reports WHERE id = ?`).get(req.params.id);
  if (!report) return res.status(404).json({ error: '举报不存在' });
  const adminName = req.adminUser ? (req.adminUser.nickname || req.adminUser.uid) : '超管口令';
  await db.prepare(`UPDATE reports SET status = ?, handle_note = ?, handled_by = ?, handled_at = ${NOW_TEXT} WHERE id = ?`)
    .run(status, noteText, adminName, req.params.id);

  // 举报判定有效（valid / resolved）→ 作者信誉 -10（同一条举报只扣一次）
  let reputation = null;
  const effective = status === 'valid' || status === 'resolved';
  const wasEffective = report.status === 'valid' || report.status === 'resolved';
  if (effective && !wasEffective) {
    let authorId = null;
    if (report.post_id) {
      authorId = (await db.prepare(`SELECT user_id FROM posts WHERE id = ?`).get(report.post_id))?.user_id || null;
    } else if (report.comment_id) {
      authorId = (await db.prepare(`SELECT user_id FROM comments WHERE id = ?`).get(report.comment_id))?.user_id || null;
    }
    if (authorId) {
      const r = await penalizeAndMaybeBan(authorId, 10);
      reputation = r ? r.reputation : null;
    }
  }

  // 举报人可看到处理结果与理由
  const statusLabel = { pending: '待处理', resolved: '已处理', valid: '举报有效', invalid: '举报无效', ignored: '已忽略' }[status] || status;
  if (report.user_id) {
    await notify(report.user_id, 'system', 'system', report.post_id, `你的举报已处理：${statusLabel}${noteText ? `，理由：${noteText}` : ''}`);
  }
  await logAdminAction(req, `handle_report_${status}`, 'report', report.id, noteText, statusLabel);
  res.json({ ok: true, reputation });
});

// 超管查看所有已实名用户：身份证号解密返回，前端默认脱敏 + 点击显示完整
app.get('/api/admin/identity', superAuth, async (req, res) => {
  const rows = await db.prepare(
    `SELECT uid, username, nickname, avatar, role, banned, created_at,
            hometown, birth_date, gender, id_card_last4, id_card, id_verified_at
     FROM users WHERE id_verified = TRUE ORDER BY id_verified_at DESC NULLS LAST, id DESC`
  ).all();
  const list = rows.map((r) => ({
    uid: r.uid, username: r.username, nickname: r.nickname, avatar: r.avatar, role: r.role,
    banned: !!r.banned, created_at: r.created_at, id_verified_at: r.id_verified_at,
    hometown: r.hometown, gender: r.gender, id_card_last4: r.id_card_last4,
    birth_date: r.birth_date ? `${r.birth_date.slice(0, 4)}-${r.birth_date.slice(4, 6)}-${r.birth_date.slice(6, 8)}` : '',
    id_card: decryptSensitive(r.id_card) || '',
  }));
  res.json(list);
});

app.get('/api/admin/users', superAuth, async (req, res) => {
  // 刷新所有管理员设置过年级的用户标签（处理跨年后自动变为毕业生）
  try {
    const graded = await db.prepare(`SELECT id, grade, department FROM users WHERE grade_set_by_admin = TRUE AND grade IS NOT NULL`).all();
    for (const u of graded) {
      const tag = computeGraduateTag(u.grade, u.department);
      await db.prepare(`UPDATE users SET tag = ? WHERE id = ? AND (tag IS DISTINCT FROM ?)`).run(tag, u.id, tag);
    }
  } catch (e) { console.error('[tag-refresh] 失败:', e.message); }
  // 超级管理员用户列表仅返回账号状态，不返回密码哈希或任何可还原凭据。
  const select = `uid, username, nickname, avatar, role, reputation, banned, banned_reason, banned_at, created_at,
       grade, department, tag, grade_set_by_admin, custom_tag, tag_color, coins, latitude, longitude, location_history, nearby_enabled,
       real_name, class_name, address, email, wechat, qq, phone, bio`;
  try {
    const users = await db.prepare(`SELECT ${select} FROM users ORDER BY id DESC`).all();
    res.json(users);
  } catch (e) {
    console.error('[admin-users] error:', e.message, e.stack);
    res.status(500).json({ error: e.message });
  }
});

// 超级管理员查看某用户完整详情：全部个人信息（含经纬度）、明文密码、该用户历史帖子
app.get('/api/admin/users/:uid/detail', superAuth, async (req, res) => {
  try {
    const u = await db.prepare(
      `SELECT id, uid, username, bound_email, nickname, avatar, bio, role, reputation,
              banned, banned_reason, banned_at, created_at, agreed_at, profile_public, show_uid,
              grade, department, tag, grade_set_by_admin, custom_tag, tag_color, coins, latitude, longitude, location_history, nearby_enabled,
              real_name, class_name, address, email, wechat, qq, phone,
              show_real_name, show_class_name, show_address, show_email, show_wechat, show_qq, show_phone,
              (password_hash IS NOT NULL) AS password_configured,
              (pay_password_hash IS NOT NULL) AS pay_password_configured
       FROM users WHERE uid = ?`
    ).get(req.params.uid);
    if (!u) return res.status(404).json({ error: '用户不存在' });
    const posts = await db.prepare(
      `SELECT id, category, content, tags, images, media, status, review_note, is_anonymous, likes, views, created_at
       FROM posts WHERE user_id = ? ORDER BY id DESC LIMIT 200`
    ).all(u.id);
    posts.forEach((p) => {
      try { p.images = p.images ? JSON.parse(p.images) : []; } catch { p.images = []; }
      try { p.media = parseMedia(p.media); } catch { p.media = []; }
      try { p.tags = p.tags ? JSON.parse(p.tags) : []; } catch { p.tags = []; }
    });
    const comments = await db.prepare(
      `SELECT c.id, c.post_id, c.content, c.created_at, c.parent_id,
              p.content AS post_content
       FROM comments c LEFT JOIN posts p ON p.id = c.post_id
       WHERE c.user_id = ? ORDER BY c.id DESC LIMIT 500`
    ).all(u.id);
    const followFields = `u.uid, u.username, u.nickname, u.avatar, u.role`;
    const followers = await db.prepare(
      `SELECT ${followFields} FROM follows f JOIN users u ON u.id = f.follower_id
       WHERE f.following_id = ? ORDER BY f.id DESC`
    ).all(u.id);
    const following = await db.prepare(
      `SELECT ${followFields} FROM follows f JOIN users u ON u.id = f.following_id
       WHERE f.follower_id = ? ORDER BY f.id DESC`
    ).all(u.id);
    const { ...user } = u;
    const location_address = user.latitude != null && user.longitude != null
      ? await reverseGeocodeAddress(user.latitude, user.longitude)
      : '';
    // 兼容旧定位记录：只为最近一次坐标即时反查；绝不回退展示用户过去手填的 address。
    user.location_address = location_address;
    user.address = '';
    res.json({
      user, posts, comments, followers, following,
    });
  } catch (e) {
    console.error('[admin-user-detail] error:', e.message, e.stack);
    res.status(500).json({ error: e.message });
  }
});

// 超级管理员按需查看用户登录密码哈希；仅返回不可逆哈希，不返回密码明文或可解密凭据。
app.get('/api/admin/users/:uid/password-hash', superAuth, async (req, res) => {
  try {
    const uid = String(req.params.uid || '').trim();
    const user = await db.prepare('SELECT uid, password_hash FROM users WHERE uid = ?').get(uid);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    await logAdminAction(req, 'view_user_password_hash', 'user', user.uid, '查看登录密码哈希值', '仅返回 password_hash');
    res.json({ uid: user.uid, password_hash: user.password_hash || '' });
  } catch (e) {
    console.error('[admin-password-hash] error:', e.message);
    res.status(500).json({ error: '读取密码哈希失败，请稍后重试' });
  }
});

// 超级管理员重置凭据：只接收新密码，不提供读取/解密旧密码的接口。
app.post('/api/admin/users/:uid/reset-credential', superAuth, async (req, res) => {
  try {
    const uid = String(req.params.uid || '').trim();
    const type = String(req.body?.type || '');
    const value = String(req.body?.newPassword || '');
    const reason = String(req.body?.reason || '').trim();
    if (!uid || !reason) return res.status(400).json({ error: '请填写用户 UID 和操作原因' });
    if (!['login', 'payment'].includes(type)) return res.status(400).json({ error: '不支持的凭据类型' });
    if (type === 'login' && (value.length < 8 || value.length > 128)) {
      return res.status(400).json({ error: '登录密码长度需为 8–128 位' });
    }
    if (type === 'payment' && !/^\d{6}$/.test(value)) {
      return res.status(400).json({ error: '支付密码必须为 6 位数字' });
    }
    const user = await db.prepare('SELECT id FROM users WHERE uid = ?').get(uid);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const hash = await bcrypt.hash(value, 12);
    if (type === 'login') {
      await db.prepare('UPDATE users SET password_hash = ?, password_enc = NULL WHERE id = ?').run(hash, user.id);
    } else {
      await db.prepare('UPDATE users SET pay_password_hash = ?, pay_password_enc = NULL WHERE id = ?').run(hash, user.id);
    }
    console.info('[admin-credential-reset]', JSON.stringify({
      uid, type, reason, at: new Date().toISOString(), adminUid: req.user?.uid || 'super-admin'
    }));
    res.json({ ok: true, uid, type, message: type === 'login' ? '登录密码已重置' : '支付密码已重置' });
  } catch (e) {
    console.error('[admin-credential-reset] error:', e.message);
    res.status(500).json({ error: '重置失败，请稍后重试' });
  }
});

// 超级管理员恢复/设置用户信誉分（默认恢复为 100 分）
app.post('/api/admin/users/:uid/reputation', superAuth, async (req, res) => {
  try {
    const u = await db.prepare(`SELECT id, banned, banned_reason FROM users WHERE uid = ?`).get(req.params.uid);
    if (!u) return res.status(404).json({ error: '用户不存在' });
    const reason = String((req.body && req.body.reason) || '').trim();
    if (!reason) return res.status(400).json({ error: '请填写修改信誉分的理由' });
    let value = req.body && req.body.reputation !== undefined ? Number(req.body.reputation) : 100;
    if (!Number.isFinite(value)) return res.status(400).json({ error: '信誉分无效' });
    value = Math.max(0, Math.min(1000, Math.round(value)));
    const sets = ['reputation = ?'];
    const params = [value];
    let unbanned = false;
    // 因信誉分归零被自动封禁的账号，恢复信誉分时一并解封
    if (value > 0 && u.banned && u.banned_reason === '信誉分归零') {
      sets.push('banned = FALSE', 'banned_reason = NULL', 'banned_at = NULL', 'banned_info = NULL');
      unbanned = true;
    }
    params.push(u.id);
    await db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    await notify(u.id, 'system', 'system', null, `超级管理员将你的信誉分调整为 ${value}，理由：${reason}`);
    await logAdminAction(req, 'set_reputation', 'user', req.params.uid, reason, String(value));
    res.json({ ok: true, uid: req.params.uid, reputation: value, unbanned });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/admin/users/:id', superAuth, async (req, res) => {
  try {
    const { role, reason } = req.body || {};
    if (!['user', 'admin', 'super'].includes(role)) return res.status(400).json({ error: '无效角色' });
    if (!String(reason || '').trim()) return res.status(400).json({ error: '请填写修改理由' });
    const u = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(req.params.id);
    if (!u) return res.status(404).json({ error: '用户不存在' });
    await db.prepare(`UPDATE users SET role = ? WHERE uid = ?`).run(role, req.params.id);
    await notify(u.id, 'system', 'system', null, `超级管理员将你的身份调整为「${role}」，理由：${reason}`);
    await logAdminAction(req, 'change_role', 'user', req.params.id, String(reason), role);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/admin/users/:id', superAuth, async (req, res) => {
  try {
    const reason = String((req.body && req.body.reason) || '').trim();
    if (!reason) return res.status(400).json({ error: '请填写删除理由' });
    const u = await db.prepare(`SELECT id, uid, username FROM users WHERE uid = ?`).get(req.params.id);
    if (!u) return res.status(404).json({ error: '用户不存在' });
    await logAdminAction(req, 'delete_user', 'user', u.uid, reason, `@${u.username}`);
    await db.transaction(async (tx) => {
      // 删除账号时同步清理群成员身份，群主则转交或解散，避免占用群人数
      const ownedGroups = await tx.prepare(
        `SELECT id FROM chat_groups WHERE owner_uid = ? AND is_all = FALSE`
      ).all(u.uid);
      for (const g of ownedGroups) {
        const heir = await tx.prepare(
          `SELECT user_uid FROM chat_group_members WHERE group_id = ? AND user_uid <> ? ORDER BY id ASC LIMIT 1`
        ).get(g.id, u.uid);
        if (heir) {
          await tx.prepare(`UPDATE chat_groups SET owner_uid = ? WHERE id = ?`).run(heir.user_uid, g.id);
          await tx.prepare(`UPDATE chat_group_members SET role = 'owner' WHERE group_id = ? AND user_uid = ?`).run(g.id, heir.user_uid);
        } else {
          await tx.prepare(`DELETE FROM chat_groups WHERE id = ?`).run(g.id);
        }
      }
      await tx.prepare(`DELETE FROM chat_group_members WHERE user_uid = ?`).run(u.uid);
      await tx.prepare(`DELETE FROM chat_group_join_requests WHERE user_uid = ?`).run(u.uid);
      await tx.prepare(`DELETE FROM group_messages WHERE from_uid = ?`).run(u.uid);
      await tx.prepare(`DELETE FROM users WHERE id = ?`).run(u.id);
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---------- 用户申请（图文）----------
// 用户提交申请（带图片）
app.post('/api/applications', auth, upload.array('images', 9), async (req, res) => {
  const { content } = req.body;
  if (!content || !content.trim()) return res.status(400).json({ error: '申请内容不能为空' });
  if (content.length > 2000) return res.status(400).json({ error: '内容不能超过2000字' });
  let images = [];
  try {
    for (const f of req.files || []) {
      images.push(await fileStorage.saveFile(f, `applications/${Date.now()}-${f.originalname}`));
    }
  } catch (e) {
    console.error('申请图片上传失败:', e.message);
  }
  const result = await db.prepare(
    `INSERT INTO applications (user_id, content, images) VALUES (?, ?, ?) RETURNING id`
  ).run(req.user.dbId, content.trim(), JSON.stringify(images));
  res.json({ id: result.lastInsertRowid, message: '申请已提交，管理员会尽快处理' });
});

// 用户查看自己的申请
app.get('/api/applications', auth, async (req, res) => {
  const list = await db.prepare(
    `SELECT id, content, images, status, admin_note, created_at FROM applications WHERE user_id = ? ORDER BY id DESC`
  ).all(req.user.dbId);
  list.forEach((a) => { a.images = a.images ? JSON.parse(a.images) : []; });
  res.json(list);
});

// 超级管理员查看所有申请（含申请人全部个人信息）
app.get('/api/admin/applications', superAuth, async (req, res) => {
  const { status } = req.query;
  let where = '';
  const params = [];
  if (status && status !== 'all') { where = 'WHERE a.status = ?'; params.push(status); }
  const list = await db.prepare(
    `SELECT a.id, a.content, a.images, a.status, a.admin_note, a.created_at,
            u.uid, u.nickname, u.username, u.avatar, u.real_name, u.class_name,
            u.grade, u.tag, u.grade_set_by_admin,
            u.latitude, u.longitude, u.email, u.wechat, u.qq, u.phone, u.bio
     FROM applications a JOIN users u ON u.id = a.user_id
     ${where} ORDER BY a.id DESC LIMIT 200`
  ).all(...params);
  list.forEach((a) => { a.images = a.images ? JSON.parse(a.images) : []; });
  res.json(list);
});

// 管理员更新申请状态/备注
app.put('/api/admin/applications/:id', superAuth, async (req, res) => {
  const { status, admin_note } = req.body;
  const sets = [];
  const params = [];
  if (status) { sets.push('status = ?'); params.push(status); }
  if (admin_note !== undefined) { sets.push('admin_note = ?'); params.push(String(admin_note || '')); }
  if (sets.length === 0) return res.json({ ok: true });
  params.push(req.params.id);
  await db.prepare(`UPDATE applications SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  res.json({ ok: true });
});

// 超级管理员查看用户资料历次填写与修改记录
app.get('/api/admin/users/:uid/profile-history', superAuth, async (req, res) => {
  const user = await db.prepare(`SELECT id, uid FROM users WHERE uid = ?`).get(req.params.uid);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  const rows = await db.prepare(`SELECT id, user_uid, actor_type, actor_uid, action, reason, old_values, new_values, created_at
    FROM user_profile_history WHERE user_id = ? ORDER BY id DESC`).all(user.id);
  await logAdminAction(req, 'view_user_profile_history', 'user', user.uid, '查看资料历史', `records=${rows.length}`);
  res.json(rows);
});

// 管理员修改用户资料（含年级）—— 年级由管理员设置，自动刷新毕业生标签
app.put('/api/admin/users/:uid/profile', superAuth, async (req, res) => {
  try {
  const reason = String((req.body && req.body.reason) || '').trim();
  if (!reason) return res.status(400).json({ error: '请填写修改理由' });
  const target = await db.prepare(`SELECT id, uid, nickname FROM users WHERE uid = ?`).get(req.params.uid);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  const profileSnapshotFields = ['username','nickname','avatar','bio','bound_email','real_name','class_name','address','email','hometown','birth_date','gender','id_card_last4','wechat','qq','phone','profile_gender','douyin_id','kuaishou_id','bilibili_id','xiaohongshu_id','weibo_id','department','grade','profile_public','show_real_name','show_class_name','show_address','show_email','show_wechat','show_qq','show_phone','show_uid','show_douyin_id','show_kuaishou_id','show_bilibili_id','show_xiaohongshu_id','show_weibo_id','show_liked_posts','show_favorited_posts','show_commented_posts'];
  const oldProfile = await db.prepare(`SELECT ${profileSnapshotFields.join(', ')} FROM users WHERE id = ?`).get(target.id);
  const fields = ['nickname', 'real_name', 'class_name', 'email', 'wechat', 'qq', 'phone', 'bio'];
  const sets = [];
  const params = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) {
      sets.push(`${f} = ?`);
      params.push(req.body[f] === null ? '' : String(req.body[f]));
    }
  }
  // 用户头像（仅接受上传地址或 http(s) 链接）
  if (req.body.avatar !== undefined) {
    const av = String(req.body.avatar || '').trim();
    if (av && !av.startsWith('/uploads/') && !/^https?:\/\//.test(av)) {
      return res.status(400).json({ error: '头像地址无效' });
    }
    sets.push('avatar = ?');
    params.push(av || null);
  }
  // 学部由管理员确认
  if (req.body.department !== undefined) {
    const dep = ['primary', 'middle'].includes(req.body.department) ? req.body.department : null;
    sets.push('department = ?');
    params.push(dep);
  }
  // 年级由管理员设置
  if (req.body.grade !== undefined) {
    const g = req.body.grade === '' || req.body.grade == null ? null : Number(req.body.grade);
    sets.push('grade = ?');
    params.push(g);
    sets.push('grade_set_by_admin = ?');
    params.push(g != null);
  }
  // 标签可由管理员手动设置
  if (req.body.tag !== undefined) {
    const t = ['graduate', 'student', null, ''].includes(req.body.tag) ? req.body.tag || null : null;
    sets.push('tag = ?');
    params.push(t);
  }
  if (sets.length === 0) return res.json({ ok: true });
  params.push(target.id);
  await db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  const newProfile = await db.prepare(`SELECT ${profileSnapshotFields.join(', ')} FROM users WHERE id = ?`).get(target.id);
  if (JSON.stringify(oldProfile || {}) !== JSON.stringify(newProfile || {})) {
    await db.prepare(`INSERT INTO user_profile_history (user_id, user_uid, actor_type, actor_uid, action, reason, old_values, new_values)
      VALUES (?, ?, 'super', ?, 'admin_profile_update', ?, ?::jsonb, ?::jsonb)`)
      .run(target.id, target.uid, req.adminUser?.uid || null, reason, JSON.stringify(oldProfile || {}), JSON.stringify(newProfile || {}));
  }
  // 若年级由管理员设置，自动刷新标签
  if (req.body.grade !== undefined) await refreshUserTag(target.id);
  await notify(target.id, 'system', 'system', null, `超级管理员修改了你的个人资料，理由：${reason}`);
  await logAdminAction(req, 'update_user_profile', 'user', target.uid, reason, JSON.stringify(req.body));
  res.json({ ok: true });
  } catch (e) {
    console.error('[admin-profile-update] error:', e.message, e.stack);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Super Admin: 封禁 / 告警 / 私信 ----------
app.post('/api/admin/users/:uid/ban', superAuth, async (req, res) => {
  const reason = (req.body && req.body.reason ? String(req.body.reason).trim() : '') || '违反社区规范';
  const user = await db.prepare(`SELECT id, uid, username FROM users WHERE uid = ?`).get(req.params.uid);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  const info = await buildBannedInfo(user.id);
  await db.prepare(
    `UPDATE users SET banned = TRUE, banned_reason = ?, banned_at = ${NOW_TEXT}, banned_info = ? WHERE id = ?`
  ).run(reason, info, user.id);
  await notify(user.id, 'system', 'system', null, `你的账号已被封禁，理由：${reason}`);
  await logAdminAction(req, 'ban_user', 'user', user.uid, reason, '');
  await logAlert(`超级管理员封禁用户：@${user.username}（原因：${reason}）`);
  res.json({ ok: true, uid: user.uid, banned: true, reason });
});

app.post('/api/admin/users/:uid/unban', superAuth, async (req, res) => {
  const reason = String((req.body && req.body.reason) || '').trim();
  if (!reason) return res.status(400).json({ error: '请填写解封理由' });
  const user = await db.prepare(`SELECT id, uid, username FROM users WHERE uid = ?`).get(req.params.uid);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  await db.prepare(
    `UPDATE users SET banned = FALSE, banned_reason = NULL, banned_at = NULL, banned_info = NULL WHERE id = ?`
  ).run(user.id);
  await notify(user.id, 'system', 'system', null, `你的账号已被解封，理由：${reason}`);
  await logAdminAction(req, 'unban_user', 'user', user.uid, reason, '');
  res.json({ ok: true, uid: user.uid, banned: false });
});

app.get('/api/admin/bans', superAuth, async (req, res) => {
  const list = await db.prepare(
    `SELECT uid, username, nickname, role, reputation, banned_reason, banned_at
     FROM users WHERE banned = TRUE ORDER BY id DESC`
  ).all();
  res.json(list);
});

app.get('/api/admin/alerts', superAuth, async (req, res) => {
  const list = await db.prepare(`SELECT id, content, created_at, read FROM super_alerts ORDER BY id DESC`).all();
  res.json(list);
});

app.post('/api/admin/alerts/read', superAuth, async (req, res) => {
  const result = await db.prepare(`UPDATE super_alerts SET read = TRUE WHERE read = FALSE`).run();
  res.json({ ok: true, count: result.changes });
});

// 查看指定用户的会话列表（不标记已读）
app.get('/api/admin/conversations/:uid', superAuth, async (req, res) => {
  const user = await db.prepare(`SELECT id, uid FROM users WHERE uid = ?`).get(req.params.uid);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  const rows = await db.prepare(
    `SELECT * FROM messages WHERE from_uid = ? OR to_uid = ? ORDER BY id DESC`
  ).all(user.uid, user.uid);
  const map = new Map();
  for (const m of rows) {
    const peer = m.from_uid === user.uid ? m.to_uid : m.from_uid;
    if (!map.has(peer)) {
      map.set(peer, { uid: peer, last_content: m.content, last_time: m.created_at, unread: 0 });
    }
    if (m.to_uid === user.uid && m.from_uid === peer && !m.read) map.get(peer).unread += 1;
  }
  const peers = [...map.keys()];
  if (peers.length > 0) {
    const placeholders = peers.map(() => '?').join(', ');
    const users = await db.prepare(`SELECT uid, nickname, avatar FROM users WHERE uid IN (${placeholders})`).all(...peers);
    const userMap = new Map(users.map((u) => [u.uid, u]));
    for (const c of map.values()) {
      const u = userMap.get(c.uid);
      c.nickname = u ? u.nickname : '';
      c.avatar = u ? u.avatar : null;
    }
  }
  await logAdminAction(req, 'view_user_conversations', 'user', user.uid, '查看会话列表', `conversations=${map.size}`);
  res.json([...map.values()]);
});

async function adminConversationMessages(userUid, peerUid) {
  const list = await db.prepare(
    `SELECT id, from_uid, to_uid, content, media, recalled, recalled_at,
            original_content, original_media, original_share_type, original_share_id,
            read, created_at
     FROM messages
     WHERE (from_uid = ? AND to_uid = ?) OR (from_uid = ? AND to_uid = ?)
     ORDER BY id ASC`
  ).all(userUid, peerUid, peerUid, userUid);
  return list;
}

// 查看指定用户与对端的完整会话（不标记已读）
app.get('/api/admin/messages/:uid/:peerUid', superAuth, async (req, res) => {
  const user = await db.prepare(`SELECT uid FROM users WHERE uid = ?`).get(req.params.uid);
  const peer = await db.prepare(`SELECT uid FROM users WHERE uid = ?`).get(req.params.peerUid);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (!peer) return res.status(404).json({ error: '对端用户不存在' });
  const messages = await adminConversationMessages(user.uid, peer.uid);
  await logAdminAction(req, 'view_private_messages', 'user', user.uid, '查看私信内容', `peer=${peer.uid}; messages=${messages.length}`);
  res.json(messages);
});

// 兼容仅传 :uid 并通过对端查询参数指定 peer 的调用方式
app.get('/api/admin/messages/:uid', superAuth, async (req, res) => {
  const peerUid = req.query.peer || req.query.peerUid || req.query.to;
  if (!peerUid) return res.status(400).json({ error: '请提供对端 uid' });
  const user = await db.prepare(`SELECT uid FROM users WHERE uid = ?`).get(req.params.uid);
  const peer = await db.prepare(`SELECT uid FROM users WHERE uid = ?`).get(peerUid);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (!peer) return res.status(404).json({ error: '对端用户不存在' });
  const messages = await adminConversationMessages(user.uid, peer.uid);
  await logAdminAction(req, 'view_private_messages', 'user', user.uid, '查看私信内容', `peer=${peer.uid}; messages=${messages.length}`);
  res.json(messages);
});

// 轻量在线心跳：仅保存账号、设备随机标识和最近活动时间，不记录聊天正文。
app.post('/api/presence/heartbeat', auth, async (req, res) => {
  const deviceId = String(req.body.deviceId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  if (!deviceId) return res.status(400).json({ error: '设备标识无效' });
  await db.prepare(
    `INSERT INTO chat_presence (user_uid, device_id, last_seen_at) VALUES (?, ?, ${NOW_TEXT})
     ON CONFLICT (user_uid, device_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at`
  ).run(req.user.uid, deviceId);
  res.json({ ok: true });
});

app.get('/api/admin/online-users', superAuth, async (req, res) => {
  const rows = await db.prepare(
    `SELECT u.uid, u.nickname, u.username, MAX(p.last_seen_at) AS last_seen_at
     FROM chat_presence p JOIN users u ON u.uid = p.user_uid
     WHERE p.last_seen_at::timestamp >= (now() AT TIME ZONE 'Asia/Shanghai') - interval '2 minutes'
     GROUP BY u.uid, u.nickname, u.username
     ORDER BY MAX(p.last_seen_at) DESC`
  ).all();
  res.json(rows);
});

// ---------- Health check ----------
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// ---------- 扩展功能路由（板块 / 群聊 / 红包 / 金币 / 表情包 / 注销审批 / 审计等） ----------
try {
  require('./features').register({
    app, db, auth, adminAuth, superAuth, mediaUpload, upload,
    fileStorage, uploadsDir, notify, NOW_TEXT, logAdminAction, getCurrentUser, parseMedia, mediaKind,
    encryptPassword, decryptPassword, sbAuth,
  });
} catch (e) {
  console.error('[features] 路由加载失败:', e.message, e.stack);
}

// ---------- 全局错误处理（必须在所有路由之后）----------
// Express 5 会自动捕获 async 路由抛出的错误并交给此中间件，
// 避免未处理异常导致 Workers 返回 Cloudflare 默认错误页。
app.use((err, req, res, next) => {
  const msg = err && err.message ? err.message : String(err);
  console.error('[unhandled-error]', req.method, req.url, msg, err && err.stack);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: msg });
});

// ---------- Serve frontend ----------
const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist, {
    setHeaders: (res, filePath) => {
      // HTML 与版本文件不缓存，保证 WebIntoApp 打包的 APK 能及时拿到更新
      if (filePath.endsWith('.html') || filePath.endsWith('version.json')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
      }
    },
  }));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// schema 初始化 / 种子数据写入完成后再开始接收请求
if (require.main === module) {
  db.ready.then(() => {
    app.listen(PORT, () => {
      console.log(`校园墙服务已启动: http://localhost:${PORT}`);
      console.log(`图片存储: ${{ r2: 'Cloudflare R2', supabase: 'Supabase Storage', qiniu: '七牛云', local: '本地 uploads/（未配置云端存储）' }[fileStorage.provider]}`);
    });
  }).catch((err) => {
    console.error('[server] 启动失败:', err.message);
    process.exit(1);
  });
}

// Serverless 平台（Netlify）复用的导出
module.exports = app;
module.exports.ready = db.ready;
// Worker 入口需要 db 来为每个请求创建独立连接池（避免跨请求复用失效 socket）
module.exports.db = db;
