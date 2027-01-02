require('dotenv').config();
const pg = require('pg');
const { Pool, types } = pg;
const bcrypt = require('bcryptjs');
const { AsyncLocalStorage } = require('node:async_hooks');

// Workers 中 TCP socket 与创建它的请求绑定，请求结束后 socket 失效。
// 因此不能跨请求复用连接池：这里用 AsyncLocalStorage 给每个请求一个独立连接池。
const requestPoolStore = new AsyncLocalStorage();

// Cloudflare Workers 环境下用 pg-cloudflare 的 TCP Socket 替代 Node net（Workers 无 fs/net）
let CFCloudflareSocket = null;
try {
  const cfMod = require('pg-cloudflare');
  CFCloudflareSocket = (cfMod && cfMod.CloudflareSocket) || (cfMod && cfMod.default && cfMod.default.CloudflareSocket) || null;
} catch { /* Node 环境下 pg-cloudflare 为空模块，忽略 */ }

// node-pg 默认把 int8/COUNT 返回成字符串，前端要求是数字
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));

const DATABASE_URL = process.env.DATABASE_URL || '';
const DB_CONFIG_MISSING = !DATABASE_URL;
if (DB_CONFIG_MISSING) {
  console.error('[db] 错误：环境变量 DATABASE_URL 为空。请配置 Supabase → Project Settings → Database → Connection string。');
}

// 解析连接串：sslmode=require 时显式开启 SSL，并从 URL 中移除该参数，
// 避免 pg-connection-string 的解析结果覆盖我们设置的 ssl 选项
function buildPoolConfig(rawUrl) {
  const cfg = {
    // Workers 每个 isolate 都有独立连接池，Supabase 免费版连接数有限。
    // 单 isolate 限制为 2 条连接，空闲 2s 释放，显著降低「连接超时」与复用失效连接的概率。
    max: Number(process.env.PG_POOL_MAX) || (CFCloudflareSocket ? 2 : 10),
    idleTimeoutMillis: CFCloudflareSocket ? 2000 : 30000,
    connectionTimeoutMillis: CFCloudflareSocket ? 4000 : 10000,
    keepAlive: true,
  };
  try {
    const u = new URL(rawUrl);
    const sslmode = (u.searchParams.get('sslmode') || '').toLowerCase();
    u.searchParams.delete('sslmode');
    // Supabase Supavisor 的 5432 是 session 模式：每个客户端独占一条数据库连接，
    // Serverless 下多个 isolate 很快会把 15 个会话槽占满（EMAXCONNSESSION）。
    // 统一改用 6543 事务模式，可让大量短连接复用少量真实连接。
    if (/\.pooler\.supabase\.com$/i.test(u.hostname) && (!u.port || u.port === '5432')) {
      u.port = '6543';
      u.searchParams.set('pgbouncer', 'true');
    }
    cfg.connectionString = u.toString();
    if (sslmode === 'require' || sslmode === 'prefer' || sslmode === 'verify-ca' || sslmode === 'verify-full') {
      cfg.ssl = { rejectUnauthorized: false };
    }
  } catch {
    cfg.connectionString = rawUrl;
    if (/sslmode=require/i.test(rawUrl)) cfg.ssl = { rejectUnauthorized: false };
  }
  // Workers：用 CloudflareSocket 建立 TCP（含 SSL/STARTTLS）
  if (CFCloudflareSocket) {
    cfg.stream = () => new CFCloudflareSocket(!!cfg.ssl);
  }
  return cfg;
}

const pool = DB_CONFIG_MISSING
  ? {
      query: async () => { throw new Error('DATABASE_URL 未配置，无法连接数据库'); },
      on: () => {},
      end: async () => {},
    }
  : new Pool(buildPoolConfig(DATABASE_URL));
pool.on('error', (err) => {
  // 空闲连接异常时不能静默，否则线上会表现为所有查询挂起
  console.error('[db] 连接池空闲连接错误:', err.message);
});
// 为每个新建的连接绑定 error 监听，避免未处理的连接错误导致 Worker 崩溃（1101）
if (!DB_CONFIG_MISSING) {
  pool.on('connect', (client) => {
    client.on('error', (err) => {
      console.error('[db] 连接错误:', err && err.message ? err.message : err);
    });
  });
}

const LOCAL_NOW = `to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')`;

// 每个请求独立的连接池（Workers 下 socket 不能跨请求复用）
function createRequestPool() {
  const p = new Pool(buildPoolConfig(DATABASE_URL));
  p.on('error', (err) => console.error('[db] 请求连接池错误:', err && err.message ? err.message : err));
  p.on('connect', (client) => {
    client.on('error', (err) => console.error('[db] 连接错误:', err && err.message ? err.message : err));
  });
  return p;
}

function activePool() {
  return requestPoolStore.getStore() || pool;
}

// ---------- SQLite → PostgreSQL 方言转换 ----------
function transformSql(sql) {
  let s = sql;
  s = s.replace(/datetime\s*\(\s*'now'\s*,\s*'localtime'\s*\)/gi, LOCAL_NOW);

  let ignoreInsert = false;
  s = s.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, () => {
    ignoreInsert = true;
    return 'INSERT INTO';
  });
  if (ignoreInsert && !/ON\s+CONFLICT/i.test(s)) {
    s = /\bRETURNING\b/i.test(s)
      ? s.replace(/\bRETURNING\b/i, 'ON CONFLICT DO NOTHING RETURNING')
      : s.trimEnd() + ' ON CONFLICT DO NOTHING';
  }
  return s;
}

// 把 ? 占位符按顺序转成 $1..$n，跳过字符串字面量/引号标识符/注释中的 ?
function convertPlaceholders(sql) {
  let out = '';
  let i = 0;
  let n = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];

    // 单引号字符串（支持 '' 转义）
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < len) {
        const c = sql[i];
        out += c;
        i += 1;
        if (c === "'") {
          if (sql[i] === "'") { out += "'"; i += 1; continue; }
          break;
        }
      }
      continue;
    }

    // 双引号标识符
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < len) {
        const c = sql[i];
        out += c;
        i += 1;
        if (c === '"') {
          if (sql[i] === '"') { out += '"'; i += 1; continue; }
          break;
        }
      }
      continue;
    }

    // -- 行注释
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < len && sql[i] !== '\n') { out += sql[i]; i += 1; }
      continue;
    }

    // /* */ 块注释
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) { out += sql.slice(i); break; }
      out += sql.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    // 美元引号 $$...$$ 或 $tag$...$tag$
    if (ch === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end !== -1) {
          out += sql.slice(i, end + tag.length);
          i = end + tag.length;
          continue;
        }
      }
    }

    if (ch === '?') {
      n += 1;
      out += `$${n}`;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function normalizeParams(args) {
  if (args.length === 0) return [];
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return args;
}

// 与 better-sqlite3 用法兼容的异步门面：
//   db.prepare(sql).get(param...) / .all(param...) / .run(param...)
function createFacade(runner) {
  return {
    prepare(sql) {
      const text = convertPlaceholders(transformSql(sql));
      return {
        async get(...args) {
          const result = await runner(text, normalizeParams(args), { write: false });
          return result.rows[0];
        },
        async all(...args) {
          const result = await runner(text, normalizeParams(args), { write: false });
          return result.rows;
        },
        async run(...args) {
          const result = await runner(text, normalizeParams(args), { write: true });
          const row = result.rows && result.rows[0];
          return {
            lastInsertRowid: row && typeof row.id !== 'undefined' ? row.id : undefined,
            changes: result.rowCount || 0,
          };
        },
      };
    },
  };
}

// ---------- 连接重试 ----------
// Workers 中 TCP socket 与创建它的请求绑定：请求结束后 socket 会被关闭，
// 而连接池仍把旧连接当作可用，导致「下一条请求」首次查询失败并抛出 1101。
// 这类错误都发生在 SQL 执行之前，因此读/写都可以安全重试（换一条新连接）。
const CONNECT_PHASE_RE = /timeout exceeded when trying to connect|Connection terminated|server closed the connection|socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|Client has encountered a connection error|Cannot use a pool after/i;
const TRANSIENT_RE = CONNECT_PHASE_RE;
const TRANSIENT_CODES = ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', '57P01', '57P02', '57P03'];

function isTransient(err, strict) {
  const msg = String((err && err.message) || '');
  const code = err && err.code;
  if (TRANSIENT_RE.test(msg) || TRANSIENT_CODES.includes(code)) return true;
  if (strict) return false;
  return false;
}

async function runWithRetry(fn, strict, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransient(err, strict) || i === attempts - 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 200 * (i + 1)));
    }
  }
  throw lastErr;
}

const db = createFacade((text, params, opts) => runWithRetry(() => activePool().query(text, params), !!(opts && opts.write)));
db.pool = pool;

// 在独立连接池上下文中执行一个请求（Workers 专用；Node 本地开发直接执行）
db.runInRequestContext = async (fn) => {
  if (!CFCloudflareSocket || DB_CONFIG_MISSING) return fn();
  const reqPool = createRequestPool();
  try {
    return await requestPoolStore.run(reqPool, fn);
  } finally {
    try { await reqPool.end(); } catch (e) { console.error('[db] 关闭请求连接池失败:', e && e.message); }
  }
};

// 事务：传入一个绑定到同一连接的 tx 门面
db.transaction = async (fn) => {
  let client;
  // 连接池可能返回已失效的旧连接；BEGIN 失败时销毁该连接并重连
  for (let attempt = 0; ; attempt += 1) {
    client = await runWithRetry(() => activePool().connect(), true);
    try {
      await client.query('BEGIN');
      break;
    } catch (err) {
      client.release(true);
      if (!isTransient(err, true) || attempt >= 2) throw err;
    }
  }
  try {
    const tx = createFacade((text, params) => client.query(text, params));
    const result = await fn(tx);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (e) { console.error('[db] 回滚失败:', e.message); }
    throw err;
  } finally {
    client.release();
  }
};

// ---------- schema ----------
const DDL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    nickname TEXT NOT NULL,
    avatar TEXT,
    bio TEXT DEFAULT '',
    role TEXT DEFAULT 'user',
    reputation INTEGER NOT NULL DEFAULT 100,
    banned BOOLEAN NOT NULL DEFAULT FALSE,
    banned_reason TEXT,
    banned_at TEXT,
    banned_info TEXT,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW}
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    tags TEXT,
    nickname TEXT DEFAULT '匿名同学',
    images TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    likes INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    is_staff BOOLEAN NOT NULL DEFAULT FALSE,
    staff_role TEXT,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    post_id INTEGER NOT NULL,
    user_id INTEGER,
    parent_id INTEGER DEFAULT NULL,
    content TEXT NOT NULL,
    nickname TEXT DEFAULT '匿名同学',
    likes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS likes (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    post_id INTEGER NOT NULL,
    user_id INTEGER,
    ip TEXT,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS comment_likes (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    comment_id INTEGER NOT NULL,
    user_id INTEGER,
    ip TEXT,
    CONSTRAINT comment_likes_unique UNIQUE (comment_id, user_id, ip),
    FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS favorites (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    CONSTRAINT favorites_unique UNIQUE (user_id, post_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    post_id INTEGER,
    comment_id INTEGER,
    user_id INTEGER,
    reported_uid TEXT,
    reason TEXT NOT NULL,
    media TEXT NOT NULL DEFAULT '[]',
    status TEXT DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW}
  );

  -- 用户拉黑关系（私信场景）：blocker 主动拉黑 blocked
  CREATE TABLE IF NOT EXISTS blocks (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    blocker_uid TEXT NOT NULL,
    blocked_uid TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    UNIQUE (blocker_uid, blocked_uid)
  );

  ALTER TABLE reports ADD COLUMN IF NOT EXISTS reported_uid TEXT;
  ALTER TABLE reports ADD COLUMN IF NOT EXISTS media TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_liked_posts BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_commented_posts BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_favorited_posts BOOLEAN NOT NULL DEFAULT FALSE;

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    from_user TEXT,
    post_id INTEGER,
    content TEXT,
    is_read INTEGER DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW}
  );

  CREATE TABLE IF NOT EXISTS follows (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    follower_id INTEGER NOT NULL,
    following_id INTEGER NOT NULL,
    CONSTRAINT follows_unique UNIQUE (follower_id, following_id)
  );

  CREATE TABLE IF NOT EXISTS friends (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    requester_uid TEXT NOT NULL,
    addressee_uid TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    CONSTRAINT friends_unique UNIQUE (requester_uid, addressee_uid)
  );

  -- 亲密关系：好友之间一对一绑定，双方确认后生效。
  -- pair_key 为两个 UID 排序后拼接，保证同一对人只有一条记录（无论谁发起）。
  CREATE TABLE IF NOT EXISTS intimacy_bonds (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    pair_key TEXT NOT NULL,
    requester_uid TEXT NOT NULL,
    addressee_uid TEXT NOT NULL,
    relation_type TEXT NOT NULL DEFAULT '死党',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    decided_at TEXT,
    CONSTRAINT intimacy_bonds_pair_unique UNIQUE (pair_key)
  );

  -- 绑定槽位：uid 为主键，数据库层强制每人最多同时存在一个已生效的亲密关系。
  -- 同意时在同一事务里写入双方两行，任一方已有绑定即主键冲突并整体回滚。
  CREATE TABLE IF NOT EXISTS intimacy_bond_members (
    bond_id INTEGER NOT NULL,
    uid TEXT NOT NULL,
    PRIMARY KEY (uid),
    FOREIGN KEY (bond_id) REFERENCES intimacy_bonds(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS intimacy_bonds_status_idx ON intimacy_bonds (status);

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    from_uid TEXT NOT NULL,
    to_uid TEXT NOT NULL,
    content TEXT NOT NULL,
    read BOOLEAN DEFAULT FALSE,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW}
  );

  CREATE TABLE IF NOT EXISTS super_alerts (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${LOCAL_NOW},
    read BOOLEAN NOT NULL DEFAULT FALSE
  );
`;

// ---------- 幂等迁移（在 CREATE TABLE 之后追加，兼容已有库）----------
const MIGRATIONS = `
  CREATE TABLE IF NOT EXISTS camera_gallery (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_uid TEXT NOT NULL,
    url TEXT NOT NULL,
    original_name TEXT DEFAULT '',
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );
  CREATE INDEX IF NOT EXISTS camera_gallery_user_idx ON camera_gallery (user_uid, is_public, id DESC);
  CREATE TABLE IF NOT EXISTS user_profile_history (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    user_uid TEXT NOT NULL,
    actor_type TEXT NOT NULL DEFAULT 'user',
    actor_uid TEXT,
    action TEXT NOT NULL DEFAULT 'update',
    reason TEXT,
    old_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );
  CREATE INDEX IF NOT EXISTS user_profile_history_user_idx ON user_profile_history (user_id, id DESC);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS theme_color TEXT;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS admin_reviewed BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE sticker_packs ADD COLUMN IF NOT EXISTS admin_reviewed BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE sticker_pack_items ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
  CREATE TABLE IF NOT EXISTS weekly_checkins (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_uid TEXT NOT NULL, week_key TEXT NOT NULL, checkin_date TEXT NOT NULL,
    day_index INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'normal',
    reward INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    CONSTRAINT weekly_checkins_user_date_unique UNIQUE (user_uid, checkin_date)
  );
  CREATE INDEX IF NOT EXISTS weekly_checkins_user_week_idx ON weekly_checkins (user_uid, week_key, day_index);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS real_name TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS class_name TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '';
  -- 邮箱登录：非空邮箱唯一且不区分大小写（WHERE email <> '' 允许多个空邮箱，兼容未绑定的老用户）
  CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email)) WHERE email <> '';
  -- 身份证实名（无邮箱用户的替代验证路径）：完整身份证号加密存储，hash 用于去重（AES-GCM 密文每次不同，不能判重）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS hometown TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS gender TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS id_card_last4 TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS id_card TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS id_card_hash TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS id_verified BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS id_verified_at TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS users_id_card_hash_unique ON users (id_card_hash) WHERE id_card_hash <> '';
  -- Supabase Auth 关联：邮箱用户的密码交由 Supabase Auth 托管，supabase_uid 对应 auth.users.id；
  -- 为空表示该用户尚未迁移到 Supabase（老用户需登录后强制改密迁移，或为无邮箱的实名用户）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS supabase_uid TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS users_supabase_uid_unique ON users (supabase_uid) WHERE supabase_uid IS NOT NULL;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS wechat TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS qq TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_gender TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS douyin_id TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS kuaishou_id TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS bilibili_id TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS xiaohongshu_id TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS weibo_id TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_douyin_id BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_kuaishou_id BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_bilibili_id BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_xiaohongshu_id BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_weibo_id BOOLEAN NOT NULL DEFAULT FALSE;

  ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS client_ip TEXT;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS user_agent TEXT;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_staff BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS staff_role TEXT;

  ALTER TABLE users ADD COLUMN IF NOT EXISTS uid CHAR(16);
  ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_public BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS reputation INTEGER NOT NULL DEFAULT 100;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS banned BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_reason TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_info TEXT;

  -- 个人信息单项公开开关
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_real_name BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_class_name BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_address BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_email BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_wechat BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_qq BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_phone BOOLEAN NOT NULL DEFAULT FALSE;

  -- 注册时获取的经纬度（仅服务端存储，不对任何用户返回）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
  -- 用户主动授权的定位历史：每次点击获取位置时追加一条，不进行后台持续追踪。
  ALTER TABLE users ADD COLUMN IF NOT EXISTS location_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS nearby_enabled BOOLEAN NOT NULL DEFAULT TRUE;
  ALTER TABLE users ALTER COLUMN nearby_enabled SET DEFAULT TRUE;

  -- 定位登录：无邮箱、无身份证，仅凭设备定位创建/进入的账号
  ALTER TABLE users ADD COLUMN IF NOT EXISTS is_location_account BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS location_token_hash TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS users_location_token_hash_unique ON users (location_token_hash) WHERE location_token_hash IS NOT NULL;

  -- 用户协议同意时间
  ALTER TABLE users ADD COLUMN IF NOT EXISTS agreed_at TEXT;

  -- 年级（入学年份，如 2022）与身份标签（graduate 毕业生 / student 在校生）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS grade INTEGER;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS tag TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS grade_set_by_admin BOOLEAN NOT NULL DEFAULT FALSE;

  -- 明文密码的可逆加密存储（仅超级管理员可查看；历史账号无此字段则无法还原）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS password_enc TEXT;

  -- 支付密码（6 位数字，bcrypt 哈希存储；用于转账、红包、购买付费表情包等支出）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS pay_password_hash TEXT;
  -- 支付密码可还原密文（仅超管可解密查看，与登录密码明文策略一致）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS pay_password_enc TEXT;
  -- 提现绑定邮箱：与公开联系邮箱（email）相互独立，不对外展示
  ALTER TABLE users ADD COLUMN IF NOT EXISTS bound_email TEXT DEFAULT '';
  -- 邮箱注册账号：提现邮箱与账号邮箱共用（回填历史数据）
  UPDATE users SET bound_email = lower(email)
   WHERE COALESCE(bound_email, '') = '' AND COALESCE(email, '') <> '';

  -- 用户是否公开自己的 ID（默认不公开）
  ALTER TABLE users ADD COLUMN IF NOT EXISTS show_uid BOOLEAN NOT NULL DEFAULT FALSE;

  -- 管理员/超管手动设置为热门帖
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_hot BOOLEAN NOT NULL DEFAULT FALSE;
  -- 超管置顶帖（首页轮播位）
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS pinned_at TEXT;

  -- 学部：primary 小学部 / middle 初中部
  ALTER TABLE users ADD COLUMN IF NOT EXISTS department TEXT;

  -- 鹏币流水（含超管发放/收回与用户转账）
  CREATE TABLE IF NOT EXISTS coin_logs (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_uid TEXT NOT NULL,
    delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    type TEXT NOT NULL,
    reason TEXT DEFAULT '',
    peer_uid TEXT,
    admin_name TEXT,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );

  -- 鹏币提现申请（200 鹏币 = 1 元，人工打款）
  CREATE TABLE IF NOT EXISTS coin_withdrawals (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    uid TEXT NOT NULL,
    order_no TEXT NOT NULL UNIQUE,
    verify_code TEXT NOT NULL,
    coins INTEGER NOT NULL,
    amount_cny NUMERIC(12,2) NOT NULL,
    account TEXT NOT NULL,
    email TEXT DEFAULT '',
    real_name TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT DEFAULT '',
    admin_name TEXT,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    updated_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_coin_withdrawals_user ON coin_withdrawals (user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_coin_withdrawals_status ON coin_withdrawals (status, id DESC);
  ALTER TABLE coin_withdrawals ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '';
  ALTER TABLE coin_withdrawals ADD COLUMN IF NOT EXISTS fee_cny NUMERIC(12,2) NOT NULL DEFAULT 0;

  -- 一次性系统设置标记（如金币收回）
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );

  -- 用户向管理员提交的图文申请
  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    images TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    admin_note TEXT,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- ---------- 板块（分类）管理 ----------
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    icon TEXT NOT NULL DEFAULT 'FileText',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_activity BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );

  -- ---------- 管理员操作审计（拒绝 / 删除 / 封禁等均留痕） ----------
  CREATE TABLE IF NOT EXISTS admin_logs (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    admin_role TEXT,
    admin_name TEXT,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    reason TEXT,
    detail TEXT,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );

  -- 帖子审核备注（用户可见的拒绝理由）
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS review_note TEXT;
  -- 帖子多媒体（JSON: [{type,url}]，兼容旧 images 字段）
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS media TEXT;
  -- 引用其他帖子
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS quote_post_id INTEGER;
  -- 活动是否需要报名
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS activity_signup_required BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS activity_signup_deadline TEXT;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS activity_signup_requirements TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE activity_signups ADD COLUMN IF NOT EXISTS files TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE IF NOT EXISTS announcements (id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL, image TEXT, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'));
  CREATE TABLE IF NOT EXISTS announcement_dismissals (announcement_id INTEGER NOT NULL, user_id INTEGER NOT NULL, dismissed_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'), PRIMARY KEY (announcement_id,user_id), FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE, FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE);

  CREATE TABLE IF NOT EXISTS activity_signups (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    CONSTRAINT activity_signups_unique UNIQUE (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  -- 评论多媒体
  ALTER TABLE comments ADD COLUMN IF NOT EXISTS media TEXT;

  -- 举报处理详情
  ALTER TABLE reports ADD COLUMN IF NOT EXISTS handle_note TEXT;
  ALTER TABLE reports ADD COLUMN IF NOT EXISTS handled_by TEXT;
  ALTER TABLE reports ADD COLUMN IF NOT EXISTS handled_at TEXT;

  -- 私信多媒体与转发
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS media TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS share_type TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS share_id TEXT;
  -- 消息撤回与引用回复
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS recalled BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS quote_id INTEGER;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS recalled BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS quote_id INTEGER;

  -- 群聊 UID 与加入验证
  ALTER TABLE chat_groups ADD COLUMN IF NOT EXISTS uid TEXT;
  ALTER TABLE chat_groups ADD COLUMN IF NOT EXISTS join_approval BOOLEAN NOT NULL DEFAULT FALSE;
  CREATE TABLE IF NOT EXISTS chat_group_join_requests (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    group_id INTEGER NOT NULL,
    user_uid TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    handled_at TEXT,
    handled_by TEXT,
    CONSTRAINT chat_group_join_requests_unique UNIQUE (group_id, user_uid),
    FOREIGN KEY (group_id) REFERENCES chat_groups(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_chat_group_join_requests_group
    ON chat_group_join_requests (group_id, status);

  -- 撤回消息保留原文，供超管审计查看
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS original_content TEXT;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS original_media TEXT;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS original_share_type TEXT;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS original_share_id TEXT;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS recalled_at TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS original_content TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS original_media TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS original_share_type TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS original_share_id TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS recalled_at TEXT;

  -- 通知增强：图片、大标签
  ALTER TABLE notifications ADD COLUMN IF NOT EXISTS image TEXT;
  ALTER TABLE notifications ADD COLUMN IF NOT EXISTS badge_text TEXT;
  ALTER TABLE notifications ADD COLUMN IF NOT EXISTS badge_color TEXT;

  -- 用户自定义标签、标签颜色、金币
  ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_tag TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS tag_color TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS coins INTEGER NOT NULL DEFAULT 100;

  -- 用户自定义 GIF 表情包
  CREATE TABLE IF NOT EXISTS user_stickers (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    url TEXT NOT NULL,
    name TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 从表情包库保存来的表情记录来源编号（sticker_pack_items.id），用于显示编号与去重
  ALTER TABLE user_stickers ADD COLUMN IF NOT EXISTS pack_item_id INTEGER;
  CREATE UNIQUE INDEX IF NOT EXISTS user_stickers_pack_item_unique
    ON user_stickers (user_id, pack_item_id) WHERE pack_item_id IS NOT NULL;


  -- ---------- 用户原创头像库与唯一所有权交易 ----------
  CREATE TABLE IF NOT EXISTS avatar_artworks (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    creator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '原创头像',
    status TEXT NOT NULL DEFAULT 'owned' CHECK (status IN ('owned', 'listed')),
    price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0 AND price <= 10000),
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    updated_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    UNIQUE (owner_user_id, url)
  );
  CREATE INDEX IF NOT EXISTS avatar_artworks_owner_idx ON avatar_artworks (owner_user_id, id DESC);
  CREATE INDEX IF NOT EXISTS avatar_artworks_market_idx ON avatar_artworks (status, id DESC);
  CREATE TABLE IF NOT EXISTS avatar_transactions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    artwork_id INTEGER NOT NULL REFERENCES avatar_artworks(id) ON DELETE RESTRICT,
    seller_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    buyer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    price INTEGER NOT NULL CHECK (price > 0),
    seller_income INTEGER NOT NULL CHECK (seller_income >= 0),
    platform_tax INTEGER NOT NULL CHECK (platform_tax >= 0),
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );
  CREATE INDEX IF NOT EXISTS avatar_transactions_buyer_idx ON avatar_transactions (buyer_user_id, id DESC);
  CREATE INDEX IF NOT EXISTS avatar_transactions_seller_idx ON avatar_transactions (seller_user_id, id DESC);
  INSERT INTO avatar_artworks (creator_user_id, owner_user_id, url, name, status)
  SELECT id, id, avatar, '我的头像', 'owned'
  FROM users
  WHERE avatar IS NOT NULL AND btrim(avatar) <> ''
  ON CONFLICT (owner_user_id, url) DO NOTHING;

  -- ---------- 表情包库（用户投稿，管理员审核，可定价出售） ----------
  CREATE TABLE IF NOT EXISTS sticker_packs (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    cover_url TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    review_note TEXT,
    downloads INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    reviewed_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sticker_pack_items (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    pack_id INTEGER NOT NULL,
    url TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (pack_id) REFERENCES sticker_packs(id) ON DELETE CASCADE
  );

  -- 下载记录：免费包价格记为 0；唯一约束保证同一用户只扣一次费
  CREATE TABLE IF NOT EXISTS sticker_purchases (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    pack_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    CONSTRAINT sticker_purchases_unique UNIQUE (pack_id, user_id),
    FOREIGN KEY (pack_id) REFERENCES sticker_packs(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sticker_packs_status_id ON sticker_packs (status, id DESC);
  CREATE INDEX IF NOT EXISTS idx_sticker_packs_user_id ON sticker_packs (user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_sticker_pack_items_pack ON sticker_pack_items (pack_id, sort_order);

  -- 金币转账记录
  CREATE TABLE IF NOT EXISTS coin_transfers (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    from_uid TEXT NOT NULL,
    to_uid TEXT NOT NULL,
    amount INTEGER NOT NULL,
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );

  -- ---------- 群聊 ----------
  CREATE TABLE IF NOT EXISTS chat_groups (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    owner_uid TEXT,
    avatar TEXT,
    is_all BOOLEAN NOT NULL DEFAULT FALSE,
    uid TEXT,
    join_approval BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );

  CREATE TABLE IF NOT EXISTS chat_group_members (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    group_id INTEGER NOT NULL,
    user_uid TEXT NOT NULL,
    role TEXT DEFAULT 'member',
    last_read_at TEXT,
    joined_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    CONSTRAINT chat_group_members_unique UNIQUE (group_id, user_uid),
    FOREIGN KEY (group_id) REFERENCES chat_groups(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS group_messages (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    group_id INTEGER NOT NULL,
    from_uid TEXT NOT NULL,
    content TEXT DEFAULT '',
    media TEXT,
    share_type TEXT,
    share_id TEXT,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    FOREIGN KEY (group_id) REFERENCES chat_groups(id) ON DELETE CASCADE
  );

  -- 消息本地优先存储：逐条设备确认；超时清正文但保留消息元数据
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS body_pruned_at TEXT;
  ALTER TABLE messages ADD COLUMN IF NOT EXISTS body_hash TEXT;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS body_pruned_at TEXT;
  ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS body_hash TEXT;

  CREATE TABLE IF NOT EXISTS message_delivery_receipts (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_uid TEXT NOT NULL,
    stored_at TEXT,
    PRIMARY KEY (message_id, user_uid)
  );
  CREATE INDEX IF NOT EXISTS message_delivery_receipts_user_idx
    ON message_delivery_receipts (user_uid, stored_at);

  CREATE TABLE IF NOT EXISTS group_message_delivery_receipts (
    message_id INTEGER NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL,
    user_uid TEXT NOT NULL,
    stored_at TEXT,
    PRIMARY KEY (message_id, user_uid)
  );
  CREATE INDEX IF NOT EXISTS group_message_delivery_receipts_user_idx
    ON group_message_delivery_receipts (group_id, user_uid, stored_at);

  -- 旧消息也进入逐条回执体系；历史成员关系只能按迁移时的现有群成员回填
  INSERT INTO message_delivery_receipts (message_id, user_uid)
    SELECT id, from_uid FROM messages
    ON CONFLICT DO NOTHING;
  INSERT INTO message_delivery_receipts (message_id, user_uid)
    SELECT id, to_uid FROM messages
    ON CONFLICT DO NOTHING;
  INSERT INTO group_message_delivery_receipts (message_id, group_id, user_uid)
    SELECT gm.id, gm.group_id, m.user_uid
    FROM group_messages gm
    JOIN chat_group_members m ON m.group_id = gm.group_id
    ON CONFLICT DO NOTHING;

  CREATE TABLE IF NOT EXISTS chat_presence (
    user_uid TEXT NOT NULL,
    device_id TEXT NOT NULL,
    last_seen_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    PRIMARY KEY (user_uid, device_id)
  );
  CREATE INDEX IF NOT EXISTS chat_presence_last_seen_idx ON chat_presence (last_seen_at);

  -- 群红包
  CREATE TABLE IF NOT EXISTS red_packets (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    group_id INTEGER NOT NULL,
    sender_uid TEXT NOT NULL,
    note TEXT DEFAULT '恭喜发财，大吉大利',
    total INTEGER NOT NULL,
    remaining INTEGER NOT NULL,
    count INTEGER NOT NULL,
    remaining_count INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    FOREIGN KEY (group_id) REFERENCES chat_groups(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS red_packet_claims (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    packet_id INTEGER NOT NULL,
    claimer_uid TEXT NOT NULL,
    amount INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    CONSTRAINT red_packet_claims_unique UNIQUE (packet_id, claimer_uid),
    FOREIGN KEY (packet_id) REFERENCES red_packets(id) ON DELETE CASCADE
  );

  -- 帖子浏览记录（超级管理员可查看谁看过、看了几次）
  CREATE TABLE IF NOT EXISTS post_views (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    post_id INTEGER NOT NULL,
    viewer_uid TEXT NOT NULL,
    view_count INTEGER NOT NULL DEFAULT 1,
    last_viewed_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    CONSTRAINT post_views_unique UNIQUE (post_id, viewer_uid),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  );

  -- 注销申请（需上传智学网卷子图片并由超管审批）
  CREATE TABLE IF NOT EXISTS deletion_requests (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    images TEXT,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    admin_note TEXT,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
    INSERT INTO user_profile_history (user_id, user_uid, actor_type, action, new_values)
    SELECT u.id, u.uid, 'system', 'baseline',
      jsonb_build_object(
        'username',u.username,'nickname',u.nickname,'avatar',u.avatar,'bio',u.bio,'bound_email',u.bound_email,
        'real_name',u.real_name,'class_name',u.class_name,'address',u.address,'email',u.email,'hometown',u.hometown,'birth_date',u.birth_date,'gender',u.gender,'id_card_last4',u.id_card_last4,
        'wechat',u.wechat,'qq',u.qq,'phone',u.phone,'profile_gender',u.profile_gender,
        'douyin_id',u.douyin_id,'kuaishou_id',u.kuaishou_id,'bilibili_id',u.bilibili_id,
        'xiaohongshu_id',u.xiaohongshu_id,'weibo_id',u.weibo_id,'department',u.department,'grade',u.grade,
        'profile_public',u.profile_public,'show_real_name',u.show_real_name,'show_class_name',u.show_class_name,
        'show_address',u.show_address,'show_email',u.show_email,'show_wechat',u.show_wechat,
        'show_qq',u.show_qq,'show_phone',u.show_phone,'show_uid',u.show_uid
      )
    FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM user_profile_history h WHERE h.user_id = u.id);

  ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_upload_used BOOLEAN NOT NULL DEFAULT FALSE;
  UPDATE users SET avatar_upload_used = TRUE WHERE avatar IS NOT NULL AND btrim(avatar) <> '';

  CREATE TABLE IF NOT EXISTS intimacy_bond_state (
    bond_id INTEGER PRIMARY KEY REFERENCES intimacy_bonds(id) ON DELETE CASCADE,
    intimacy_points INTEGER NOT NULL DEFAULT 0,
    streak_days INTEGER NOT NULL DEFAULT 0,
    last_interaction_date DATE,
    streak_lost_at TIMESTAMPTZ,
    last_revived_at TIMESTAMPTZ,
    freeze_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS intimacy_inventory (
    uid TEXT NOT NULL,
    item_key TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (uid, item_key)
  );
  CREATE TABLE IF NOT EXISTS intimacy_item_logs (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    uid TEXT NOT NULL,
    bond_id INTEGER REFERENCES intimacy_bonds(id) ON DELETE SET NULL,
    item_key TEXT NOT NULL,
    action TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    coins_delta INTEGER NOT NULL DEFAULT 0,
    points_delta INTEGER NOT NULL DEFAULT 0,
    peer_uid TEXT,
    details TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );
  CREATE INDEX IF NOT EXISTS intimacy_item_logs_uid_idx ON intimacy_item_logs (uid, id DESC);
  CREATE TABLE IF NOT EXISTS intimacy_gifts (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    bond_id INTEGER NOT NULL REFERENCES intimacy_bonds(id) ON DELETE CASCADE,
    sender_uid TEXT NOT NULL,
    receiver_uid TEXT NOT NULL,
    gift_key TEXT NOT NULL,
    gift_name TEXT NOT NULL,
    emoji TEXT NOT NULL,
    price INTEGER NOT NULL,
    points INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  );
  CREATE INDEX IF NOT EXISTS intimacy_gifts_bond_idx ON intimacy_gifts (bond_id, id DESC);

`;

const DEFAULT_CATEGORIES = [
  ['表白墙', 'Heart', 10, false],
  ['失物招领', 'Search', 20, false],
  ['二手交易', 'ShoppingBag', 30, false],
  ['吐槽', 'MessageCircle', 40, false],
  ['问答', 'CircleHelp', 50, false],
  ['求助', 'LifeBuoy', 60, false],
  ['活动', 'CalendarDays', 70, true],
  ['其他', 'FileText', 80, false],
];

const ALL_GROUP_NAME = '全体成员群聊';

// 对外用户 ID：Date.now() 十六进制补足 12 位 + 4 位随机十六进制（小写）
function genUid() {
  const ts = Date.now().toString(16).padStart(12, '0');
  const rand = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return (ts + rand).slice(-16);
}

// ---------- 种子数据（空库时写入，保留原有测试账号与示例帖子）----------
async function seed() {
  const { rows } = await pool.query('SELECT COUNT(*) AS c FROM users');
  if (rows[0].c > 0) return;

  const hash = await bcrypt.hash('123456', 10);
  const insertUser = async (username, nickname) => {
    const r = await pool.query(
      'INSERT INTO users (username, password_hash, nickname, uid) VALUES ($1, $2, $3, $4) RETURNING id',
      [username, hash, nickname, genUid()]
    );
    return r.rows[0].id;
  };
  const ming = await insertUser('xiaoming', '小明');
  const hong = await insertUser('xiaohong', '小红');

  const { rows: postRows } = await pool.query('SELECT COUNT(*) AS c FROM posts');
  if (postRows[0].c > 0) return;

  const samples = [
    [ming, '表白墙', '今天在图书馆看到一个穿白色卫衣的女生，笑起来很好看，想认识一下～', '["心动"]', '小明', 1, 2],
    [hong, '失物招领', '在东区食堂捡到一个黑色钱包，里面有学生卡，失主请联系我！', '["失物","钱包"]', '小红', 1, 0],
    [ming, '二手交易', '出一台九成新的机械键盘，青轴，100块带走，可小刀。', '["键盘","二手"]', '小明', 1, 0],
    [hong, '问答', '想问下大家，英语四级考试报名什么时候截止呀？', '["英语四级"]', '小红', 0, 0],
    [ming, '求助', '宿舍网速太慢了，有什么办法吗？急！', '["网速","求助"]', '小明', 0, 0],
  ];
  for (const [userId, category, content, tags, nickname, likes, views] of samples) {
    await pool.query(
      `INSERT INTO posts (user_id, category, content, tags, nickname, images, status, likes, views)
       VALUES ($1, $2, $3, $4, $5, '[]', 'approved', $6, $7)`,
      [userId, category, content, tags, nickname, likes, views]
    );
  }
  console.log('[db] 已写入种子数据（xiaoming / xiaohong，密码 123456，含示例帖子）');
}

// 板块与全体群聊的幂等初始化（每次启动都执行）
async function seedExtras() {
  for (const [name, icon, sortOrder, isActivity] of DEFAULT_CATEGORIES) {
    await pool.query(
      `INSERT INTO categories (name, icon, sort_order, is_activity) VALUES ($1, $2, $3, $4)
       ON CONFLICT (name) DO NOTHING`,
      [name, icon, sortOrder, isActivity]
    );
  }

  // 只有管理员手动删除过的默认板块才不复活：用 categories_dismissed 记录删除动作
  const { rows: dismissed } = await pool.query(`SELECT name FROM categories_dismissed`);
  if (dismissed.length > 0) {
    const names = dismissed.map((r) => r.name);
    await pool.query(`DELETE FROM categories WHERE name = ANY($1)`, [names]);
  }

  // 全体成员群聊：合并历史上重复创建的群，只保留最早的一个
  const { rows: allGroups } = await pool.query(
    `SELECT id FROM chat_groups WHERE is_all = TRUE OR name = $1 ORDER BY id`,
    [ALL_GROUP_NAME]
  );
  let groupId = allGroups[0]?.id;
  if (!groupId) {
    const r = await pool.query(
      `INSERT INTO chat_groups (name, owner_uid, is_all) VALUES ($1, 'system', TRUE) RETURNING id`,
      [ALL_GROUP_NAME]
    );
    groupId = r.rows[0].id;
  } else {
    await pool.query(`UPDATE chat_groups SET is_all = TRUE, name = $1 WHERE id = $2`, [ALL_GROUP_NAME, groupId]);
    for (const g of allGroups.slice(1)) {
      await pool.query(`UPDATE group_messages SET group_id = $1 WHERE group_id = $2`, [groupId, g.id]);
      await pool.query(
        `INSERT INTO chat_group_members (group_id, user_uid, role)
         SELECT $1, user_uid, role FROM chat_group_members WHERE group_id = $2
         ON CONFLICT (group_id, user_uid) DO NOTHING`,
        [groupId, g.id]
      );
      await pool.query(`DELETE FROM chat_groups WHERE id = $1`, [g.id]);
    }
  }
  await pool.query(
    `INSERT INTO chat_group_members (group_id, user_uid, role)
     SELECT $1, uid, 'member' FROM users
     ON CONFLICT (group_id, user_uid) DO NOTHING`,
    [groupId]
  );
  // 历史用户补发金币默认值（新增列已有默认值，这里兜底）
  await pool.query(`UPDATE users SET coins = 100 WHERE coins IS NULL`);
}

// 一次性回收全部旧「金币」，统一改名为「鹏币」；只执行一次，之后由超管发放。
async function reclaimAllCoinsOnce() {
  const done = await pool.query(`SELECT value FROM app_meta WHERE key = 'coins_reclaimed_v1'`);
  if (done.rows.length > 0) return;
  const { rows } = await pool.query(`SELECT id, uid, coins FROM users WHERE coins IS NOT NULL AND coins <> 0`);
  for (const u of rows) {
    await pool.query(
      `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, admin_name)
       VALUES ($1, $2, 0, 'reclaim', '金币统一更名为鹏币，原余额收回', '系统')`,
      [u.uid, -Number(u.coins)]
    );
  }
  await pool.query(`UPDATE users SET coins = 0`);
  await pool.query(
    `INSERT INTO app_meta (key, value) VALUES ('coins_reclaimed_v1', '1') ON CONFLICT (key) DO NOTHING`
  );
  console.log('[db] 已一次性回收全部旧金币并改名为鹏币');
}

async function ensureAvatarSchema() {
  // 轻量、幂等的增量初始化：不触发整套历史迁移，也不重写现有 UID / 群 UID。
  // 独立增量补齐首次头像上传标记；不依赖 schema_version，修复旧数据库漏迁移。
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_upload_used BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query(`UPDATE users SET avatar_upload_used = TRUE WHERE avatar IS NOT NULL AND btrim(avatar) <> ''`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS avatar_artworks (
      id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      creator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '原创头像',
      status TEXT NOT NULL DEFAULT 'owned' CHECK (status IN ('owned', 'listed')),
      price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0 AND price <= 10000),
      created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
      updated_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
      UNIQUE (owner_user_id, url)
    );
    CREATE INDEX IF NOT EXISTS avatar_artworks_owner_idx ON avatar_artworks (owner_user_id, id DESC);
    CREATE INDEX IF NOT EXISTS avatar_artworks_market_idx ON avatar_artworks (status, id DESC);
    CREATE TABLE IF NOT EXISTS avatar_transactions (
      id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      artwork_id INTEGER NOT NULL REFERENCES avatar_artworks(id) ON DELETE RESTRICT,
      seller_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      buyer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      price INTEGER NOT NULL CHECK (price > 0),
      seller_income INTEGER NOT NULL CHECK (seller_income >= 0),
      platform_tax INTEGER NOT NULL CHECK (platform_tax >= 0),
      created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
    );
    CREATE INDEX IF NOT EXISTS avatar_transactions_buyer_idx ON avatar_transactions (buyer_user_id, id DESC);
    CREATE INDEX IF NOT EXISTS avatar_transactions_seller_idx ON avatar_transactions (seller_user_id, id DESC);
  `);
  await pool.query(`
    INSERT INTO avatar_artworks (creator_user_id, owner_user_id, url, name, status)
    SELECT id, id, avatar, '我的头像', 'owned'
    FROM users
    WHERE avatar IS NOT NULL AND btrim(avatar) <> ''
    ON CONFLICT (owner_user_id, url) DO NOTHING
  `);
}

async function runSchemaSetup() {
  await pool.query(DDL);
  await pool.query(MIGRATIONS);
  // 性能索引：覆盖信息流 / 用户主页 / 通知 / 私信 / 收藏的高频查询路径（幂等，已存在则跳过）
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_posts_status_id ON posts (status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_category_status_id ON posts (category, status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_user_id ON posts (user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications (user_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_to ON messages (to_uid, read, id DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_from ON messages (from_uid, id DESC);
    CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites (user_id);
  `);
  // 板块删除记录表：用于避免默认板块被删后又自动复活
  await pool.query(`CREATE TABLE IF NOT EXISTS categories_dismissed (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  )`);
  // 回填历史用户 uid：created_at 毫秒时间戳 + id 保证唯一，补零到 16 位
  await pool.query(
    `UPDATE users SET uid = lpad(to_hex((extract(epoch from created_at::timestamp) * 1000)::bigint + id), 16, '0')
     WHERE uid IS NULL OR uid = ''`
  );
  await pool.query('ALTER TABLE users ALTER COLUMN uid SET NOT NULL');
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS users_uid_unique ON users (uid)');
  // UID 历史既用于兼容修改 UID 前签发的 JWT，也防止旧 UID 被重新分配。
  // 保留已注销账号的 UID 记录，因此这里故意不设置 ON DELETE CASCADE。
  await pool.query(`CREATE TABLE IF NOT EXISTS user_uid_history (
    uid TEXT PRIMARY KEY,
    user_id INTEGER,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_user_uid_history_user_id ON user_uid_history (user_id)');
  await pool.query(`INSERT INTO user_uid_history (uid, user_id)
    SELECT uid::text, id FROM users ON CONFLICT (uid) DO NOTHING`);
  await pool.query(`CREATE OR REPLACE FUNCTION reserve_user_uid() RETURNS TRIGGER AS $$
    BEGIN
      INSERT INTO user_uid_history (uid, user_id) VALUES (NEW.uid::text, NEW.id);
      RETURN NEW;
    END;
  $$ LANGUAGE plpgsql`);
  await pool.query(`DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgname = 'users_reserve_uid' AND tgrelid = 'users'::regclass
      ) THEN
        CREATE TRIGGER users_reserve_uid AFTER INSERT ON users
        FOR EACH ROW EXECUTE FUNCTION reserve_user_uid();
      END IF;
    END;
  $$`);
  // 邀请奖励记录：每个新 UID 只能绑定一次，唯一约束防止重复发奖。
  await pool.query(`CREATE TABLE IF NOT EXISTS referral_rewards (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    referrer_uid TEXT NOT NULL,
    invited_uid TEXT NOT NULL UNIQUE,
    referrer_reward INTEGER NOT NULL CHECK (referrer_reward BETWEEN 10 AND 100),
    invited_reward INTEGER NOT NULL CHECK (invited_reward BETWEEN 10 AND 100),
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS referral_rewards_referrer_idx ON referral_rewards (referrer_uid, id DESC)');
  await pool.query(`CREATE TABLE IF NOT EXISTS pending_referrals (
    invited_uid TEXT PRIMARY KEY,
    referrer_uid TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
  )`);
  // 当前平台关闭了发帖前审核：历史遗留的待审核帖子统一转为已发布。
  await pool.query(`UPDATE posts SET status = 'approved' WHERE status = 'pending'`);
  // 自动公开与管理员复核分离：所有历史公开内容仍公开，但进入管理员待复核队列。
  await pool.query(`UPDATE posts SET admin_reviewed = FALSE WHERE status = 'approved' AND admin_reviewed IS NULL`);
  // 表情包投稿也改为先上架、管理员后续管理；历史待审核投稿一并转为已上架。
  await pool.query(`UPDATE sticker_packs SET status = 'approved', reviewed_at = COALESCE(reviewed_at, to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')) WHERE status = 'pending'`);
  await seed();
  await pool.query(`INSERT INTO user_uid_history (uid, user_id)
    SELECT uid::text, id FROM users ON CONFLICT (uid) DO NOTHING`);
  await seedExtras().catch((e) => console.error('[db] 扩展种子数据失败:', e.message));
  await reclaimAllCoinsOnce().catch((e) => console.error('[db] 回收金币失败:', e.message));
  // 清理已注销 / 已删除账号残留的群成员与入群申请记录
  await pool.query(`DELETE FROM chat_group_members m
    WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.uid = m.user_uid)`);
  await pool.query(`DELETE FROM chat_group_join_requests jr
    WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.uid = jr.user_uid)`);
  // 群主已被删除的群：群主转交给最早加入的成员
  await pool.query(`UPDATE chat_groups g SET owner_uid = sub.user_uid
    FROM (
      SELECT DISTINCT ON (m.group_id) m.group_id, m.user_uid
      FROM chat_group_members m
      JOIN users u ON u.uid = m.user_uid
      ORDER BY m.group_id, m.id ASC
    ) sub
    WHERE g.id = sub.group_id AND g.is_all = FALSE
      AND NOT EXISTS (SELECT 1 FROM users u WHERE u.uid = g.owner_uid)`);
  await pool.query(`UPDATE chat_group_members m SET role = 'owner'
    FROM chat_groups g
    WHERE m.group_id = g.id AND m.user_uid = g.owner_uid AND m.role <> 'owner'`);
  // 没有群主且没有其他成员的群直接删除
  await pool.query(`DELETE FROM chat_groups g
    WHERE g.is_all = FALSE
      AND NOT EXISTS (SELECT 1 FROM users u WHERE u.uid = g.owner_uid)`);
  // 回填群聊 UID：与用户 UID 相同的生成方式（created_at 毫秒时间戳 + id，补零到 16 位）
  await pool.query(`UPDATE chat_groups
    SET uid = lpad(to_hex((extract(epoch from created_at::timestamp) * 1000)::bigint + id), 16, '0')`);
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS chat_groups_uid_unique ON chat_groups (uid)');
  const host = (() => {
    try { return new URL(DATABASE_URL).host; } catch { return ''; }
  })();
  console.log(`[db] PostgreSQL 连接成功${host ? `: ${host}` : ''}`);
}

// 结构版本号：DDL / 迁移有变更时 +1，冷启动只跑一次完整迁移
const SCHEMA_VERSION = 23;
const SCHEMA_VERSION_KEY = 'schema_version';

async function init() {
  try {
    // 先确保元数据表存在，再判断结构版本，避免每次冷启动执行上百条 DDL
    await pool.query('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)');
    const { rows } = await pool.query('SELECT value FROM app_meta WHERE key = $1', [SCHEMA_VERSION_KEY]);
    const stored = Number(rows[0] ? rows[0].value : 0);
    if (stored === SCHEMA_VERSION) {
      console.log('[db] 数据库结构已是最新，跳过迁移');
    } else {
      await runSchemaSetup();
      await pool.query(
        `INSERT INTO app_meta (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [SCHEMA_VERSION_KEY, String(SCHEMA_VERSION)]
      );
      console.log(`[db] 数据库结构已升级到 v${SCHEMA_VERSION}`);
    }
    // 头像库独立增量初始化，避免为这次新增表重跑会回填群 UID 等历史迁移。
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS show_favorited_posts BOOLEAN NOT NULL DEFAULT FALSE');
    await ensureAvatarSchema();
    const host = (() => {
      try { return new URL(DATABASE_URL).host; } catch { return ''; }
    })();
    console.log(`[db] PostgreSQL 就绪${host ? `: ${host}` : ''}`);
  } finally {
    // Workers 下初始化用的连接必须在结束后释放，否则每次冷启动都会占用一个会话
    if (CFCloudflareSocket) {
      try { await pool.end(); } catch { /* 已关闭则忽略 */ }
    }
  }
}

db.ready = init().catch((err) => {
  console.error('[db] 数据库初始化失败:', err.message);
  throw err;
});
// 标记该 Promise 的拒绝已被观察，避免 Serverless 运行时把它当作未处理的拒绝而崩溃
db.ready.catch(() => {});

module.exports = db;
