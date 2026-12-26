const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

function hashChatBody(content, media, shareType, shareId) {
  return crypto.createHash('sha256').update(JSON.stringify([
    String(content || ''), Array.isArray(media) ? media : [], shareType || null, shareId || null,
  ])).digest('hex');
}


// 扩展功能路由：板块管理、操作审计、群聊、红包、金币转账、表情包、
// 注销审批、超级管理员改名 / 标签、帖子访问数据、媒体上传、版本信息。
module.exports.register = function register(ctx) {
  const {
    app, db, auth, adminAuth, superAuth, mediaUpload, upload,
    fileStorage, uploadsDir, notify, NOW_TEXT, logAdminAction, parseMedia, mediaKind,
    encryptPassword, decryptPassword, sbAuth,
  } = ctx;

  const router = express.Router();
  // 优先使用部署平台提供的部署标识，避免 Serverless 冷启动导致版本号频繁变化
  const BOOT_AT = process.env.DEPLOY_ID || process.env.VERCEL_GIT_COMMIT_SHA
    || process.env.NETLIFY_DEPLOY_ID || process.env.COMMIT_REF
    || `local-${new Date().toISOString().slice(0, 10)}`;

  // ---------- 版本信息（WebIntoApp 打包 APK 后用于检测更新） ----------
  router.get('/version', (req, res) => {
    res.json({ version: BOOT_AT, time: new Date().toISOString() });
  });

  // ---------- 活动报名 ----------
  router.post('/posts/:id/signup', auth, async (req, res) => {
    const post = await db.prepare(
      `SELECT id, category, activity_signup_required, activity_signup_deadline, activity_signup_requirements, status FROM posts WHERE id = ?`
    ).get(req.params.id);
    if (!post) return res.status(404).json({ error: '帖子不存在' });
    if (!post.activity_signup_required) return res.status(400).json({ error: '该活动无需报名' });
    if (post.status !== 'approved') return res.status(400).json({ error: '活动尚未通过审核' });
    if (post.activity_signup_deadline && new Date(post.activity_signup_deadline.replace(' ', 'T')) < new Date()) {
      return res.status(400).json({ error: '报名已截止' });
    }
    let requirements = []; try { requirements = JSON.parse(post.activity_signup_requirements || '[]'); } catch {}
    const files = Array.isArray(req.body.files) ? req.body.files.filter(v => v && typeof v.url === 'string' && v.url.length < 2048).slice(0, 20) : [];
    if (files.length < requirements.length) return res.status(400).json({ error: `报名材料不足，请上传：${requirements.slice(files.length).join('、')}` });
    await db.prepare(`INSERT INTO activity_signups (post_id, user_id, files) VALUES (?, ?, ?) ON CONFLICT (post_id, user_id) DO UPDATE SET files = EXCLUDED.files`).run(post.id, req.user.dbId, JSON.stringify(files));
    const count = (await db.prepare(`SELECT COUNT(*) AS c FROM activity_signups WHERE post_id = ?`).get(post.id)).c;
    res.json({ ok: true, signedUp: true, count });
  });

  router.delete('/posts/:id/signup', auth, async (req, res) => {
    await db.prepare(`DELETE FROM activity_signups WHERE post_id = ? AND user_id = ?`).run(req.params.id, req.user.dbId);
    const count = (await db.prepare(`SELECT COUNT(*) AS c FROM activity_signups WHERE post_id = ?`).get(req.params.id)).c;
    res.json({ ok: true, signedUp: false, count });
  });

  // ---------- 公开：板块列表 ----------
  router.get('/categories', async (req, res) => {
    const list = await db.prepare(
      `SELECT id, name, icon, sort_order, is_activity FROM categories ORDER BY sort_order, id`
    ).all();
    res.json(list);
  });

  // ---------- 媒体上传（帖子 / 评论 / 私信 / 表情包通用） ----------
  router.post('/upload/media', auth, mediaUpload.array('files', 100), async (req, res) => {
    const files = req.files || [];
    const media = [];
    try {
      for (const f of files) {
        media.push({
          type: mediaKind(f.mimetype, f.originalname),
          url: await fileStorage.saveFile(
            f,
            `media/${Date.now()}-${Math.random().toString(16).slice(2, 8)}-${f.originalname}`
          ),
          name: f.originalname || '文件',
          size: f.size || 0,
        });
      }
    } catch (e) {
      console.error('[upload] 媒体保存失败:', e.message);
      return res.status(500).json({ error: '媒体上传失败' });
    }
    res.json({ files: media, url: media[0] ? media[0].url : null, type: media[0] ? media[0].type : null });
  });

  // 超级管理员上传图片（用于超级通知）
  router.post('/admin/upload', superAuth, mediaUpload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: '请选择图片' });
    if (!/^image\//.test(req.file.mimetype)) return res.status(400).json({ error: '只允许上传图片' });
    const url = await fileStorage.saveFile(
      req.file,
      `notices/${Date.now()}-${Math.random().toString(16).slice(2, 8)}-${req.file.originalname}`
    );
    res.json({ url, type: 'image' });
  });


  // ---------- 头像库与唯一所有权头像商品 ----------
  router.get('/avatar-library', auth, async (req, res) => {
    const list = await db.prepare(
      `SELECT a.id, a.url, a.name, a.status, a.price, a.created_at, a.updated_at,
              (u.avatar = a.url) AS is_current,
              c.uid AS creator_uid, c.nickname AS creator_nickname
       FROM avatar_artworks a
       LEFT JOIN users c ON c.id = a.creator_user_id
       JOIN users u ON u.id = a.owner_user_id
       WHERE a.owner_user_id = ?
       ORDER BY a.id DESC`
    ).all(req.user.dbId);
    res.json(list);
  });

  router.post('/avatar-library/:id/select', auth, async (req, res) => {
    const item = await db.prepare(
      `SELECT id, url FROM avatar_artworks WHERE id = ? AND owner_user_id = ? AND status = 'owned'`
    ).get(req.params.id, req.user.dbId);
    if (!item) return res.status(404).json({ error: '头像不存在，或正在出售中' });
    await db.prepare('UPDATE users SET avatar = ?, avatar_upload_used = TRUE WHERE id = ?').run(item.url, req.user.dbId);
    res.json({ ok: true, url: item.url });
  });

  router.post('/avatar-library/:id/list', auth, async (req, res) => {
    const price = Number(req.body.price);
    if (!Number.isInteger(price) || price < 1 || price > 10000) return res.status(400).json({ error: '售价需为 1-10000 的整数' });
    const result = await db.prepare(
      `UPDATE avatar_artworks a SET status = 'listed', price = ?,
         updated_at = to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
       WHERE a.id = ? AND a.owner_user_id = ? AND a.status = 'owned'
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ? AND u.avatar = a.url)
       RETURNING a.id`
    ).run(price, req.params.id, req.user.dbId, req.user.dbId);
    if (!result.changes) {
      const item = await db.prepare('SELECT url FROM avatar_artworks WHERE id = ? AND owner_user_id = ?').get(req.params.id, req.user.dbId);
      if (!item) return res.status(404).json({ error: '头像不存在或不属于你' });
      const active = await db.prepare('SELECT id FROM users WHERE id = ? AND avatar = ?').get(req.user.dbId, item.url);
      if (active) return res.status(400).json({ error: '当前正在使用的头像不能出售，请先切换到其他头像' });
      return res.status(409).json({ error: '该头像当前不可上架' });
    }
    res.json({ ok: true, listed: true });
  });

  router.post('/avatar-library/:id/delist', auth, async (req, res) => {
    const result = await db.prepare(
      `UPDATE avatar_artworks SET status = 'owned', price = 0,
         updated_at = to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
       WHERE id = ? AND owner_user_id = ? AND status = 'listed' RETURNING id`
    ).run(req.params.id, req.user.dbId);
    if (!result.changes) return res.status(404).json({ error: '没有找到正在出售的头像' });
    res.json({ ok: true, listed: false });
  });

  router.get('/avatar-market', auth, async (req, res) => {
    const list = await db.prepare(
      `SELECT a.id, a.url, a.name, a.price, a.created_at,
              creator.uid AS creator_uid, creator.nickname AS creator_nickname,
              seller.uid AS seller_uid, seller.nickname AS seller_nickname
       FROM avatar_artworks a
       LEFT JOIN users creator ON creator.id = a.creator_user_id
       JOIN users seller ON seller.id = a.owner_user_id
       WHERE a.status = 'listed'
       ORDER BY a.id DESC LIMIT 100`
    ).all();
    res.json(list);
  });

  router.get('/avatar-transactions', auth, async (req, res) => {
    const list = await db.prepare(
      `SELECT t.id, t.artwork_id, t.price, t.seller_income, t.platform_tax, t.created_at,
              a.name, a.url,
              seller.uid AS seller_uid, seller.nickname AS seller_nickname,
              buyer.uid AS buyer_uid, buyer.nickname AS buyer_nickname
       FROM avatar_transactions t
       JOIN avatar_artworks a ON a.id = t.artwork_id
       LEFT JOIN users seller ON seller.id = t.seller_user_id
       LEFT JOIN users buyer ON buyer.id = t.buyer_user_id
       WHERE t.seller_user_id = ? OR t.buyer_user_id = ?
       ORDER BY t.id DESC LIMIT 100`
    ).all(req.user.dbId, req.user.dbId);
    res.json(list);
  });

  router.post('/avatar-market/:id/buy', auth, async (req, res) => {
    const item = await db.prepare(
      `SELECT a.id, a.url, a.name, a.price, a.owner_user_id AS seller_id,
              seller.uid AS seller_uid, seller.nickname AS seller_nickname
       FROM avatar_artworks a JOIN users seller ON seller.id = a.owner_user_id
       WHERE a.id = ? AND a.status = 'listed'`
    ).get(req.params.id);
    if (!item) return res.status(404).json({ error: '头像商品不存在或已售出' });
    if (Number(item.seller_id) === Number(req.user.dbId)) return res.status(400).json({ error: '不能购买自己上架的头像' });
    const price = Number(item.price);
    if (!Number.isInteger(price) || price < 1) return res.status(400).json({ error: '头像商品价格无效' });
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });

    const sellerIncome = Math.ceil(price * 0.90);
    const platformFee = price - sellerIncome;
    let balance = 0;
    try {
      await db.transaction(async (tx) => {
        const debit = await tx.prepare('UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?').run(price, req.user.dbId, price);
        if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
        const transfer = await tx.prepare(
          `UPDATE avatar_artworks SET owner_user_id = ?, status = 'owned', price = 0,
             updated_at = to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')
           WHERE id = ? AND owner_user_id = ? AND status = 'listed' RETURNING id`
        ).run(req.user.dbId, item.id, item.seller_id);
        if (!transfer.changes) throw new Error('AVATAR_ALREADY_SOLD');
        const sellerCredit = await tx.prepare('UPDATE users SET coins = coins + ? WHERE id = ?').run(sellerIncome, item.seller_id);
        if (!sellerCredit.changes) throw new Error('SELLER_NOT_FOUND');
        await tx.prepare(
          `INSERT INTO app_meta (key, value) VALUES ('marketplace_tax_coins', ?)
           ON CONFLICT (key) DO UPDATE SET value = (COALESCE(app_meta.value, '0')::bigint + EXCLUDED.value::bigint)::text`
        ).run(String(platformFee));
        await tx.prepare(
          'INSERT INTO avatar_transactions (artwork_id, seller_user_id, buyer_user_id, price, seller_income, platform_tax) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(item.id, item.seller_id, req.user.dbId, price, sellerIncome, platformFee);
        balance = Number((await tx.prepare('SELECT coins FROM users WHERE id = ?').get(req.user.dbId)).coins);
        const sellerBalance = Number((await tx.prepare('SELECT coins FROM users WHERE id = ?').get(item.seller_id)).coins);
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
           VALUES (?, ?, ?, 'avatar_buy', ?, ?)`
        ).run(req.user.uid, -price, balance, '购买头像《' + item.name + '》', item.seller_uid);
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
           VALUES (?, ?, ?, 'avatar_income', ?, ?)`
        ).run(item.seller_uid, sellerIncome, sellerBalance, '头像《' + item.name + '》售出，平台手续费 ' + platformFee + ' 鹏币', req.user.uid);
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
           VALUES ('PLATFORM', ?, ?, 'marketplace_tax', ?, ?)`
        ).run(platformFee, platformFee, '头像《' + item.name + '》交易平台手续费', item.seller_uid);
      });
    } catch (error) {
      if (error.message === 'INSUFFICIENT_COINS') return res.status(400).json({ error: '鹏币不足，无法购买该头像' });
      if (error.message === 'AVATAR_ALREADY_SOLD') return res.status(409).json({ error: '该头像刚刚被其他用户购买，请刷新商品列表' });
      console.error('[avatar-market] purchase failed:', error.message);
      return res.status(500).json({ error: '头像交易失败，未扣除余额，请稍后重试' });
    }
    res.json({ ok: true, balance, artworkId: item.id, url: item.url });
  });

  // ---------- 用户表情包 ----------
  router.get('/stickers', auth, async (req, res) => {
    const list = await db.prepare(
      `SELECT id, url, name, pack_item_id, created_at FROM user_stickers WHERE user_id = ? ORDER BY id DESC`
    ).all(req.user.dbId);
    res.json(list);
  });

  // 按编号保存表情包：编号来自别人分享的表情包库编号
  // 若属于他人付费且未购买，返回 needPurchase + 所属表情包，前端跳到购买页
  router.post('/stickers/save', auth, async (req, res) => {
    const code = Number(req.body.code);
    if (!Number.isInteger(code) || code <= 0) return res.status(400).json({ error: '表情包编号无效' });
    const item = await db.prepare(
      `SELECT i.id, i.url, i.name AS sticker_name, p.id AS pack_id, p.name, p.price, p.status, p.cover_url,
              p.user_id, u.uid, u.nickname
       FROM sticker_pack_items i
       JOIN sticker_packs p ON p.id = i.pack_id
       JOIN users u ON u.id = p.user_id
       WHERE i.id = ?`
    ).get(code);
    if (!item) return res.status(404).json({ error: '没有找到该编号的表情包' });
    const isOwner = item.user_id === req.user.dbId;
    if (item.status !== 'approved' && !isOwner) {
      return res.status(404).json({ error: '该表情包尚未上架' });
    }
    const purchased = !!(await db.prepare(
      `SELECT id FROM sticker_purchases WHERE pack_id = ? AND user_id = ?`
    ).get(item.pack_id, req.user.dbId));
    if (!isOwner && !purchased && Number(item.price) > 0) {
      return res.json({
        needPurchase: true,
        packId: item.pack_id,
        pack: {
          id: item.pack_id, name: item.name, price: item.price,
          cover_url: item.cover_url, uid: item.uid, nickname: item.nickname,
        },
      });
    }
    const dup = await db.prepare(
      `SELECT id FROM user_stickers WHERE user_id = ? AND pack_item_id = ?`
    ).get(req.user.dbId, item.id);
    if (!dup) {
      const count = (await db.prepare(`SELECT COUNT(*) AS c FROM user_stickers WHERE user_id = ?`).get(req.user.dbId)).c;
      if (count >= 60) return res.status(400).json({ error: '表情包最多保存 60 个' });
      await db.prepare(
        `INSERT INTO user_stickers (user_id, url, name, pack_item_id) VALUES (?, ?, ?, ?)`
      ).run(req.user.dbId, item.url, item.sticker_name || item.name, item.id);
    }
    res.json({ ok: true, saved: true, code: item.id, url: item.url });
  });

  // 旧版 URL/文件上传入口停用，表情只能由站内画板生成。
  router.post('/stickers', auth, async (req, res) => {
    return res.status(410).json({ error: '表情包不再支持上传，请使用站内创作画板' });
  });

  router.post('/stickers/create', auth, async (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 30);
    const dataUrl = String(req.body.dataUrl || '');
    const match = /^data:image\/(png|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!name) return res.status(400).json({ error: '请给这张表情包命名' });
    if (!match) return res.status(400).json({ error: '仅接受站内画板生成的 PNG/WebP/GIF 动态表情' });
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > 1536 * 1024) return res.status(400).json({ error: '表情文件需小于 1.5MB' });
    const count = (await db.prepare(`SELECT COUNT(*) AS c FROM user_stickers WHERE user_id = ?`).get(req.user.dbId)).c;
    if (count >= 60) return res.status(400).json({ error: '表情包最多保存 60 个' });
    const r = await db.prepare(
      `INSERT INTO user_stickers (user_id, url, name) VALUES (?, ?, ?) RETURNING id`
    ).run(req.user.dbId, dataUrl, name);
    res.json({ id: r.lastInsertRowid, url: dataUrl, name });
  });

  router.delete('/stickers/:id', auth, async (req, res) => {
    await db.prepare(`DELETE FROM user_stickers WHERE id = ? AND user_id = ?`).run(req.params.id, req.user.dbId);
    res.json({ ok: true });
  });

  // ---------- 表情包库（用户投稿 → 管理员审核 → 其他用户下载） ----------
  const PACK_MAX_ITEMS = 12;

  // 搜索已上架表情包商品：按系列名称或其中单个表情名称匹配
  router.get('/sticker-market/search', auth, async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (!q) return res.json([]);
    const like = `%${q}%`;
    const list = await db.prepare(
      `SELECT p.id, p.name, p.price, p.cover_url, p.downloads, p.created_at,
              u.uid, u.nickname,
              (SELECT COUNT(*) FROM sticker_pack_items i WHERE i.pack_id = p.id) AS item_count,
              (p.user_id = ?) AS owned,
              EXISTS(SELECT 1 FROM sticker_purchases s WHERE s.pack_id = p.id AND s.user_id = ?) AS purchased
       FROM sticker_packs p JOIN users u ON u.id = p.user_id
       WHERE p.status = 'approved'
         AND (p.name ILIKE ?
           OR EXISTS (SELECT 1 FROM sticker_pack_items i WHERE i.pack_id = p.id AND i.name ILIKE ?))
       ORDER BY p.downloads DESC, p.id DESC LIMIT 60`
    ).all(req.user.dbId, req.user.dbId, like, like);
    res.json(list);
  });

  // 公开列表：仅已通过审核的包
  router.get('/sticker-market', auth, async (req, res) => {
    const list = await db.prepare(
      `SELECT p.id, p.name, p.price, p.cover_url, p.downloads, p.created_at,
              u.uid, u.nickname,
              (SELECT COUNT(*) FROM sticker_pack_items i WHERE i.pack_id = p.id) AS item_count,
              (p.user_id = ?) AS owned,
              EXISTS(SELECT 1 FROM sticker_purchases s WHERE s.pack_id = p.id AND s.user_id = ?) AS purchased
       FROM sticker_packs p JOIN users u ON u.id = p.user_id
       WHERE p.status = 'approved'
       ORDER BY p.downloads DESC, p.id DESC LIMIT 100`
    ).all(req.user.dbId, req.user.dbId);
    res.json(list);
  });

  // 我的投稿（含待审核 / 已拒绝）
  router.get('/sticker-market/mine', auth, async (req, res) => {
    const list = await db.prepare(
      `SELECT p.id, p.name, p.price, p.cover_url, p.status, p.admin_reviewed, p.review_note, p.downloads,
              p.created_at, p.reviewed_at,
              (SELECT COUNT(*) FROM sticker_pack_items i WHERE i.pack_id = p.id) AS item_count
       FROM sticker_packs p WHERE p.user_id = ? ORDER BY p.id DESC LIMIT 50`
    ).all(req.user.dbId);
    res.json(list);
  });

  router.post('/sticker-market', auth, async (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 20);
    const price = Number(req.body.price || 0);
    // 优先从「我的表情包」中选择已有表情（stickerIds），兼容旧的 items URL 方式
    const stickerIds = Array.isArray(req.body.stickerIds)
      ? [...new Set(req.body.stickerIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
      : [];
    let items = [];
    if (stickerIds.length > 0) {
      const rows = await db.prepare(
        `SELECT id, url, name FROM user_stickers WHERE user_id = ? AND id = ANY(?)`
      ).all(req.user.dbId, stickerIds);
      const byId = new Map(rows.map((r) => [r.id, r]));
      items = stickerIds.map((id) => byId.get(id)).filter(Boolean);
      if (items.length !== stickerIds.length) {
        return res.status(400).json({ error: '只能选择自己已添加的表情包' });
      }
    } else if (Array.isArray(req.body.items) && req.body.items.length) {
      return res.status(400).json({ error: '只能选择画板创作并保存到个人库的表情' });
    }
    let finalName = name;
    if (stickerIds.length === 1) {
      const single = await db.prepare(`SELECT name FROM user_stickers WHERE user_id = ? AND id = ?`).get(req.user.dbId, stickerIds[0]);
      finalName = String(single?.name || name || '').trim().slice(0, 20);
    }
    if (!finalName) return res.status(400).json({ error: stickerIds.length > 1 ? '请填写表情包系列名称' : '表情包名称不能为空' });
    if (finalName.length > 20) return res.status(400).json({ error: '名称最多 20 个字' });
    if (!Number.isInteger(price) || price < 0 || price > 10000) {
      return res.status(400).json({ error: '价格需为 0-10000 的整数（0 表示免费）' });
    }
    if (items.length === 0) return res.status(400).json({ error: '请至少选择 1 个表情包' });
    if (items.length > PACK_MAX_ITEMS) return res.status(400).json({ error: `一个表情包最多 ${PACK_MAX_ITEMS} 张` });
    for (const item of items) {
      const u = typeof item === 'string' ? item : String(item.url || '');
      if (!/^data:image\/(png|webp);base64,/.test(u)) {
        return res.status(400).json({ error: '表情包图片地址无效' });
      }
    }
    let packId = null;
    await db.transaction(async (tx) => {
      const r = await tx.prepare(
        `INSERT INTO sticker_packs (user_id, name, price, cover_url, status, admin_reviewed)
         VALUES (?, ?, ?, ?, 'approved', FALSE) RETURNING id`
      ).run(req.user.dbId, finalName, price, items[0].url || items[0]);
      packId = r.lastInsertRowid;
      for (let i = 0; i < items.length; i += 1) {
        await tx.prepare(
          `INSERT INTO sticker_pack_items (pack_id, url, name, sort_order) VALUES (?, ?, ?, ?)`
        ).run(packId, items[i].url || items[i], items[i].name || finalName, i);
      }
    });
    res.json({ id: packId, message: '投稿成功，已立即上架；管理员可在后台后续管理' });
  });

  // 删除自己的投稿：仅待审核 / 已拒绝可删
  router.delete('/sticker-market/:id', auth, async (req, res) => {
    const pack = await db.prepare(`SELECT id, user_id, status FROM sticker_packs WHERE id = ?`).get(req.params.id);
    if (!pack || pack.user_id !== req.user.dbId) return res.status(404).json({ error: '表情包不存在' });
    if (pack.status === 'approved') return res.status(400).json({ error: '已上架的表情包不能删除' });
    await db.prepare(`DELETE FROM sticker_packs WHERE id = ?`).run(pack.id);
    res.json({ ok: true });
  });

  // 详情：免费 / 已购买 / 自己的包才返回图片
  router.get('/sticker-market/:id', auth, async (req, res) => {
    const pack = await db.prepare(
      `SELECT p.*, u.uid, u.nickname,
              (p.user_id = ?) AS owned,
              EXISTS(SELECT 1 FROM sticker_purchases s WHERE s.pack_id = p.id AND s.user_id = ?) AS purchased
       FROM sticker_packs p JOIN users u ON u.id = p.user_id
       WHERE p.id = ?`
    ).get(req.user.dbId, req.user.dbId, req.params.id);
    if (!pack) return res.status(404).json({ error: '表情包不存在' });
    const isOwner = pack.user_id === req.user.dbId;
    if (pack.status !== 'approved' && !isOwner) return res.status(404).json({ error: '表情包不存在' });
    const unlocked = isOwner || pack.purchased || Number(pack.price) === 0;
    const items = unlocked
      ? await db.prepare(
        `SELECT i.id, i.url, i.name,
                EXISTS(SELECT 1 FROM user_stickers us WHERE us.user_id = ? AND us.pack_item_id = i.id) AS saved
         FROM sticker_pack_items i WHERE i.pack_id = ? ORDER BY i.sort_order, i.id`
      ).all(req.user.dbId, pack.id)
      : [];
    const itemCount = (await db.prepare(
      `SELECT COUNT(*) AS c FROM sticker_pack_items WHERE pack_id = ?`
    ).get(pack.id)).c;
    const owners = await db.prepare(
      `SELECT uid, nickname, avatar, created_at AS acquired_at FROM users WHERE id = ?
       UNION
       SELECT u.uid, u.nickname, u.avatar, sp.created_at AS acquired_at
       FROM sticker_purchases sp JOIN users u ON u.id = sp.user_id
       WHERE sp.pack_id = ? ORDER BY acquired_at ASC`
    ).all(pack.user_id, pack.id);
    res.json({ pack: { ...pack, item_count: itemCount }, items, unlocked, owners });
  });

  // 下载 / 购买：扣鹏币 → 收入归作者 → 追加到「我的表情包」
  router.post('/sticker-market/:id/download', auth, async (req, res) => {
    const pack = await db.prepare(
      `SELECT p.id, p.user_id, p.name, p.price, p.status, u.uid AS author_uid, u.nickname AS author_nickname
       FROM sticker_packs p JOIN users u ON u.id = p.user_id WHERE p.id = ?`
    ).get(req.params.id);
    if (!pack || pack.status !== 'approved') return res.status(404).json({ error: '表情包不存在' });
    const isOwner = pack.user_id === req.user.dbId;
    const price = Number(pack.price) || 0;
    let existing = await db.prepare(
      `SELECT id FROM sticker_purchases WHERE pack_id = ? AND user_id = ?`
    ).get(pack.id, req.user.dbId);
    let balance = (await db.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId))?.coins ?? 0;

    if (!isOwner && !existing && price > 0) {
      const pay = await verifyPayPassword(req);
      if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });
      try {
        await db.transaction(async (tx) => {
          const upd = await tx.prepare(
            `UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?`
          ).run(price, req.user.dbId, price);
          if (!upd.changes) throw new Error('INSUFFICIENT_COINS');
          const sellerIncome = Math.ceil(price * 0.90);
          const platformFee = price - sellerIncome;
          await tx.prepare(`UPDATE users SET coins = coins + ? WHERE id = ?`).run(sellerIncome, pack.user_id);
          await tx.prepare(`INSERT INTO app_meta (key, value) VALUES ('marketplace_tax_coins', ?) ON CONFLICT (key) DO UPDATE SET value = (COALESCE(app_meta.value, '0')::bigint + EXCLUDED.value::bigint)::text`).run(String(platformFee));
          await tx.prepare(
            `INSERT INTO sticker_purchases (pack_id, user_id, price) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`
          ).run(pack.id, req.user.dbId, price);
          balance = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins;
          const authorBalance = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(pack.user_id)).coins;
          await tx.prepare(
            `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
             VALUES (?, ?, ?, 'sticker_buy', ?, ?)`
          ).run(req.user.uid, -price, balance, `购买表情包《${pack.name}》`, pack.author_uid);
          await tx.prepare(
            `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
             VALUES (?, ?, ?, 'sticker_income', ?, ?)`
          ).run(pack.author_uid, sellerIncome, authorBalance, `表情包《${pack.name}》售出，平台手续费 ${platformFee} 鹏币`, req.user.uid);
          await tx.prepare(`INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid) VALUES ('PLATFORM', ?, ?, 'marketplace_tax', ?, ?)`).run(platformFee, platformFee, `商品《${pack.name}》平台手续费`, req.user.uid);
        });
        existing = true;
        await notify(pack.user_id, 'system', req.user.uid, null,
          `你的表情包《${pack.name}》被下载，实际收入 ${sellerIncome} 鹏币`);
      } catch (e) {
        if (e.message === 'INSUFFICIENT_COINS') return res.status(400).json({ error: '鹏币不足，无法购买' });
        console.error('[sticker] 购买失败:', e.message);
        return res.status(500).json({ error: '购买失败，请稍后重试' });
      }
    } else if (!isOwner && !existing) {
      await db.prepare(
        `INSERT INTO sticker_purchases (pack_id, user_id, price) VALUES (?, ?, 0) ON CONFLICT DO NOTHING`
      ).run(pack.id, req.user.dbId);
    }

    // 追加到用户的个人表情包（去重、最多 60 个）
    const items = await db.prepare(
      `SELECT id, url FROM sticker_pack_items WHERE pack_id = ? ORDER BY sort_order, id`
    ).all(pack.id);
    const own = await db.prepare(
      `SELECT url, pack_item_id FROM user_stickers WHERE user_id = ?`
    ).all(req.user.dbId);
    const have = new Set(own.map((s) => s.url));
    const haveCode = new Set(own.filter((s) => s.pack_item_id != null).map((s) => Number(s.pack_item_id)));
    let room = Math.max(0, 60 - own.length);
    let added = 0;
    for (const it of items) {
      if (room <= 0) break;
      if (haveCode.has(Number(it.id))) continue;
      if (have.has(it.url)) continue;
      await db.prepare(
        `INSERT INTO user_stickers (user_id, url, name, pack_item_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`
      ).run(req.user.dbId, it.url, pack.name, it.id);
      have.add(it.url);
      haveCode.add(Number(it.id));
      room -= 1;
      added += 1;
    }
    await db.prepare(`UPDATE sticker_packs SET downloads = downloads + 1 WHERE id = ?`).run(pack.id);
    res.json({ ok: true, added, total: items.length, coins: balance, author: pack.author_nickname });
  });

  // ---------- 管理员：表情包审核 ----------
  router.get('/admin/sticker-packs', adminAuth, async (req, res) => {
    const status = String(req.query.status || 'all');
    const params = [];
    let where = '';
    if (status === 'pending') where = `WHERE p.admin_reviewed = FALSE AND p.status <> 'rejected'`;
    else if (status === 'approved') where = `WHERE p.status = 'approved' AND p.admin_reviewed = TRUE`;
    else if (status === 'rejected') where = `WHERE p.status = 'rejected'`;
    const list = await db.prepare(
      `SELECT p.id, p.name, p.price, p.cover_url, p.status, p.admin_reviewed, p.review_note, p.downloads,
              p.created_at, p.reviewed_at,
              u.uid, u.nickname, u.username,
              (SELECT json_agg(i.url ORDER BY i.sort_order, i.id)
                 FROM sticker_pack_items i WHERE i.pack_id = p.id) AS items
       FROM sticker_packs p JOIN users u ON u.id = p.user_id
       ${where} ORDER BY p.id DESC LIMIT 200`
    ).all(...params);
    list.forEach((p) => { p.items = p.items || []; });
    res.json(list);
  });

  router.put('/admin/sticker-packs/:id', adminAuth, async (req, res) => {
    const status = ['approved', 'rejected', 'pending'].includes(req.body.status) ? req.body.status : null;
    if (!status) return res.status(400).json({ error: '审核状态无效' });
    const note = String(req.body.note || '').slice(0, 200);
    const pack = await db.prepare(
      `SELECT p.id, p.name, p.user_id FROM sticker_packs p WHERE p.id = ?`
    ).get(req.params.id);
    if (!pack) return res.status(404).json({ error: '表情包不存在' });
    const nextStatus = status === 'pending' ? 'approved' : status;
    await db.prepare(
      `UPDATE sticker_packs SET status = ?, admin_reviewed = ?, review_note = ?, reviewed_at = ${NOW_TEXT} WHERE id = ?`
    ).run(nextStatus, status !== 'pending', note, pack.id);
    if (status === 'approved') {
      await notify(pack.user_id, 'system', 'system', null,
        `你的表情包《${pack.name}》已通过审核，已上架表情包库`);
    } else if (status === 'rejected') {
      await notify(pack.user_id, 'system', 'system', null,
        `你的表情包《${pack.name}》未通过审核${note ? `：${note}` : ''}`);
    }
    await logAdminAction(req, status === 'approved' ? '通过表情包' : status === 'rejected' ? '拒绝表情包' : '重置表情包审核',
      'sticker_pack', pack.id, note, pack.name);
    res.json({ ok: true });
  });

  // ---------- 支付密码（转账 / 红包 / 购买付费表情包前校验） ----------
  async function verifyPayPassword(req) {
    const row = await db.prepare(`SELECT pay_password_hash FROM users WHERE id = ?`).get(req.user.dbId);
    if (!row || !row.pay_password_hash) {
      return { ok: false, status: 400, error: '请先在「我的 → 钱包」设置支付密码', code: 'PAY_PASSWORD_NOT_SET' };
    }
    const pwd = String((req.body && req.body.payPassword) || '');
    if (!/^\d{6}$/.test(pwd)) {
      return { ok: false, status: 400, error: '请输入 6 位数字支付密码', code: 'PAY_PASSWORD_REQUIRED' };
    }
    if (!(await bcrypt.compare(pwd, row.pay_password_hash))) {
      return { ok: false, status: 400, error: '支付密码错误', code: 'PAY_PASSWORD_WRONG' };
    }
    return { ok: true };
  }

  router.get('/pay-password', auth, async (req, res) => {
    const row = await db.prepare(`SELECT pay_password_hash FROM users WHERE id = ?`).get(req.user.dbId);
    res.json({ set: !!(row && row.pay_password_hash) });
  });

  router.post('/pay-password', auth, async (req, res) => {
    const password = String(req.body.password || '');
    if (!/^\d{6}$/.test(password)) return res.status(400).json({ error: '支付密码需为 6 位数字' });
    const row = await db.prepare(`SELECT pay_password_hash FROM users WHERE id = ?`).get(req.user.dbId);
    if (row && row.pay_password_hash) {
      const oldPassword = String(req.body.oldPassword || '');
      if (!oldPassword) return res.status(400).json({ error: '请输入原支付密码' });
      if (!(await bcrypt.compare(oldPassword, row.pay_password_hash))) {
        return res.status(400).json({ error: '原支付密码错误' });
      }
    }
    const hash = await bcrypt.hash(password, 10);
    const enc = typeof encryptPassword === 'function' ? encryptPassword(password) : null;
    await db.prepare(`UPDATE users SET pay_password_hash = ?, pay_password_enc = ? WHERE id = ?`)
      .run(hash, enc, req.user.dbId);
    res.json({ ok: true });
  });

  // ---------- 鹏币（原金币）----------
  // ---------- 邀请奖励记录 ----------
  router.get('/referrals', auth, async (req, res) => {
    const rows = await db.prepare(
      `SELECT r.invited_uid, r.referrer_reward, r.invited_reward, r.created_at,
              (SELECT nickname FROM users WHERE uid = r.invited_uid) AS nickname
       FROM referral_rewards r WHERE r.referrer_uid = ? ORDER BY r.id DESC LIMIT 100`
    ).all(req.user.uid);
    const total = await db.prepare('SELECT COUNT(*) AS total FROM referral_rewards WHERE referrer_uid = ?').get(req.user.uid);
    const used = await db.prepare(
      'SELECT invited_uid FROM referral_rewards WHERE invited_uid = ? UNION SELECT invited_uid FROM pending_referrals WHERE invited_uid = ? LIMIT 1'
    ).get(req.user.uid, req.user.uid);
    res.json({ invited: rows, total: Number(total?.total || 0), hasUsed: !!used });
  });

  // 登录后在钱包绑定邀请码；一个账号只能成功绑定一次，奖励在同一事务中发放。
  router.post('/referrals/claim', auth, async (req, res) => {
    const inviteCode = String(req.body?.inviteCode || '').trim();
    if (!inviteCode) return res.status(400).json({ error: '请输入邀请人的 UID' });
    if (inviteCode === req.user.uid) return res.status(400).json({ error: '不能填写自己的邀请码' });
    const inviter = await db.prepare('SELECT id, uid FROM users WHERE uid = ?').get(inviteCode);
    if (!inviter) return res.status(400).json({ error: '邀请码无效，请检查邀请人的 UID' });
    const used = await db.prepare(
      'SELECT invited_uid FROM referral_rewards WHERE invited_uid = ? UNION SELECT invited_uid FROM pending_referrals WHERE invited_uid = ? LIMIT 1'
    ).get(req.user.uid, req.user.uid);
    if (used) return res.status(409).json({ error: '每个账号只能使用一次邀请码，你已经使用过了' });

    const referrerReward = crypto.randomInt(10, 101);
    const invitedReward = crypto.randomInt(10, 101);
    let granted = false;
    await db.transaction(async (tx) => {
      const claim = await tx.prepare(
        `INSERT INTO referral_rewards (referrer_uid, invited_uid, referrer_reward, invited_reward)
         VALUES (?, ?, ?, ?) ON CONFLICT (invited_uid) DO NOTHING RETURNING id`
      ).run(inviter.uid, req.user.uid, referrerReward, invitedReward);
      if (!claim.changes) return;
      await tx.prepare('UPDATE users SET coins = coins + ? WHERE id = ?').run(referrerReward, inviter.id);
      await tx.prepare('UPDATE users SET coins = coins + ? WHERE uid = ?').run(invitedReward, req.user.uid);
      const rb = await tx.prepare('SELECT coins FROM users WHERE id = ?').get(inviter.id);
      const ib = await tx.prepare('SELECT coins FROM users WHERE uid = ?').get(req.user.uid);
      await tx.prepare(
        `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
         VALUES (?, ?, ?, 'referral_reward', ?, ?)`
      ).run(inviter.uid, referrerReward, Number(rb.coins), '成功邀请新人奖励', req.user.uid);
      await tx.prepare(
        `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
         VALUES (?, ?, ?, 'referral_reward', ?, ?)`
      ).run(req.user.uid, invitedReward, Number(ib.coins), '使用邀请码奖励', inviter.uid);
      granted = true;
    });
    if (!granted) return res.status(409).json({ error: '你已经使用过邀请码' });
    await notify(inviter.id, 'system', 'system', null, '你邀请的新用户已绑定邀请码，获得 ' + referrerReward + ' 鹏币奖励').catch(() => {});
    const invited = await db.prepare('SELECT id FROM users WHERE uid = ?').get(req.user.uid);
    if (invited) await notify(invited.id, 'system', 'system', null, '邀请码绑定成功，奖励已到账：' + invitedReward + ' 鹏币').catch(() => {});
    res.json({ ok: true, referrerReward, invitedReward });
  });

  // 每周签到：周一重置；每周首次签到从第1次开始，后续按自然日连续推进，漏签需补签。
  const shanghaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shiftDate = (v, n) => { const d = new Date(v + 'T12:00:00+08:00'); d.setDate(d.getDate() + n); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); };
  const dateDistance = (from, to) => Math.round((new Date(to + 'T12:00:00+08:00') - new Date(from + 'T12:00:00+08:00')) / 86400000);
  const weeklyStatus = async (uid) => {
    const today = shanghaiToday();
    const d = new Date(today + 'T12:00:00+08:00');
    const weekday = (d.getDay() + 6) % 7 + 1;
    const week = shiftDate(today, 1 - weekday);
    const records = await db.prepare('SELECT checkin_date, day_index, kind, reward, cost FROM weekly_checkins WHERE user_uid = ? AND week_key = ? ORDER BY day_index').all(uid, week);
    const firstDate = records.length ? records.map((x) => x.checkin_date).sort()[0] : today;
    const normalizedRecords = records.map((x) => ({ ...x, day_index: dateDistance(firstDate, x.checkin_date) + 1 }));
    const targetIndex = Math.min(8, Math.max(1, dateDistance(firstDate, today) + 1));
    const done = new Set(normalizedRecords.map((x) => Number(x.day_index)));
    let next = 1;
    while (next <= 7 && done.has(next)) next += 1;
    const me = await db.prepare('SELECT coins FROM users WHERE uid = ?').get(uid);
    const nextDate = next <= 7 ? shiftDate(firstDate, next - 1) : null;
    const alreadyToday = records.some((x) => x.checkin_date === today);
    return {
      today, weekKey: week, dayIndex: weekday, currentIndex: targetIndex,
      firstDate, records: normalizedRecords, coins: Number(me ? me.coins : 0),
      nextMissing: next, nextDate,
      canCheckin: next === targetIndex && targetIndex <= 7 && !alreadyToday,
      canMakeup: next < targetIndex && next <= 7,
    };
  };
  router.get('/checkins/weekly', auth, async (req, res) => res.json(await weeklyStatus(req.user.uid)));
  router.post('/checkins/weekly', auth, async (req, res) => {
    const st = await weeklyStatus(req.user.uid);
    if (!st.canCheckin) return res.status(409).json({ error: st.canMakeup ? '请先补签第' + st.nextMissing + '次（' + st.nextDate + '）' : '今天已经签到或本周签到次数已满' });
    const reward = st.nextMissing <= 5 ? 10 : 20;
    try { await db.transaction(async (tx) => {
      const ins = await tx.prepare("INSERT INTO weekly_checkins (user_uid, week_key, checkin_date, day_index, kind, reward, cost) VALUES (?, ?, ?, ?, 'normal', ?, 0) ON CONFLICT DO NOTHING RETURNING id").run(req.user.uid, st.weekKey, st.today, st.nextMissing, reward);
      if (!ins.lastInsertRowid) throw new Error('DUPLICATE');
      await tx.prepare('UPDATE users SET coins = coins + ? WHERE id = ?').run(reward, req.user.dbId);
      const bal = (await tx.prepare('SELECT coins FROM users WHERE id = ?').get(req.user.dbId)).coins;
      await tx.prepare("INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason) VALUES (?, ?, ?, 'checkin_reward', ?)").run(req.user.uid, reward, Number(bal), '每周顺序签到第' + st.nextMissing + '次奖励');
    }); } catch (e) { if (e.message === 'DUPLICATE') return res.status(409).json({ error: '今天已经签到' }); console.error('[checkin]', e.message); return res.status(500).json({ error: '签到失败，请稍后重试' }); }
    res.json({ ok: true, ...(await weeklyStatus(req.user.uid)) });
  });
  router.post('/checkins/weekly/makeup', auth, async (req, res) => {
    const pay = await verifyPayPassword(req); if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });
    const st = await weeklyStatus(req.user.uid); if (!st.canMakeup) return res.status(400).json({ error: '当前没有可补签的遗漏次数' });
    try { await db.transaction(async (tx) => {
      const debit = await tx.prepare('UPDATE users SET coins = coins - 15 WHERE id = ? AND coins >= 15').run(req.user.dbId); if (!debit.changes) throw new Error('INSUFFICIENT');
      const ins = await tx.prepare("INSERT INTO weekly_checkins (user_uid, week_key, checkin_date, day_index, kind, reward, cost) VALUES (?, ?, ?, ?, 'makeup', 0, 15) ON CONFLICT DO NOTHING RETURNING id").run(req.user.uid, st.weekKey, st.nextDate, st.nextMissing);
      if (!ins.lastInsertRowid) throw new Error('DUPLICATE');
      const bal = (await tx.prepare('SELECT coins FROM users WHERE id = ?').get(req.user.dbId)).coins;
      await tx.prepare("INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason) VALUES (?, -15, ?, 'checkin_makeup', ?)").run(req.user.uid, Number(bal), '补签本周第' + st.nextMissing + '次（' + st.nextDate + '），消耗15鹏币');
    }); } catch (e) { if (e.message === 'INSUFFICIENT') return res.status(400).json({ error: '鹏币不足，补签需要15鹏币' }); if (e.message === 'DUPLICATE') return res.status(409).json({ error: '该次签到已经完成' }); console.error('[makeup]', e.message); return res.status(500).json({ error: '补签失败，请稍后重试' }); }
    res.json({ ok: true, ...(await weeklyStatus(req.user.uid)) });
  });
  router.get('/coins', auth, async (req, res) => {
    const me = await db.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId);
    const tax = await db.prepare(`SELECT COALESCE(value, '0') AS amount FROM app_meta WHERE key = 'marketplace_tax_coins'`).get();
    const logs = await db.prepare(
      `SELECT l.*,
              (SELECT nickname FROM users WHERE uid = l.peer_uid) AS peer_nickname
       FROM coin_logs l WHERE l.user_uid = ? ORDER BY l.id DESC LIMIT 100`
    ).all(req.user.uid);
    const sent = await db.prepare(
      `SELECT t.*, (SELECT nickname FROM users WHERE uid = t.to_uid) AS peer_nickname
       FROM coin_transfers t WHERE t.from_uid = ? ORDER BY t.id DESC LIMIT 50`
    ).all(req.user.uid);
    const received = await db.prepare(
      `SELECT t.*, (SELECT nickname FROM users WHERE uid = t.from_uid) AS peer_nickname
       FROM coin_transfers t WHERE t.to_uid = ? ORDER BY t.id DESC LIMIT 50`
    ).all(req.user.uid);
    res.json({ coins: me ? me.coins : 0, logs, sent, received });
  });

  router.post('/coins/transfer', auth, async (req, res) => {
    const to = String(req.body.to || '').trim();
    const amount = Number(req.body.amount);
    const note = String(req.body.note || '').slice(0, 60);
    if (!to) return res.status(400).json({ error: '请选择收款用户' });
    if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) {
      return res.status(400).json({ error: '转账金额必须为 1-100000 的整数' });
    }
    // 转账手续费 1%，不足 1 鹏币按 1 鹏币收取；由付款方额外承担。
    const fee = Math.max(1, Math.ceil(amount * 0.01));
    const totalDebit = amount + fee;
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });
    if (to === req.user.uid) return res.status(400).json({ error: '不能给自己转账' });
    const peer = await db.prepare(`SELECT id, uid, nickname FROM users WHERE uid = ?`).get(to);
    if (!peer) return res.status(404).json({ error: '用户不存在' });
    let balance = 0;
    try {
      await db.transaction(async (tx) => {
        const debit = await tx.prepare(
          `UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?`
        ).run(totalDebit, req.user.dbId, totalDebit);
        if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
        await tx.prepare(`UPDATE users SET coins = coins + ? WHERE id = ?`).run(amount, peer.id);
        await tx.prepare(
          `INSERT INTO coin_transfers (from_uid, to_uid, amount, note) VALUES (?, ?, ?, ?) RETURNING id`
        ).run(req.user.uid, peer.uid, amount, note);
        const fb = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins;
        const tb = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(peer.id)).coins;
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
           VALUES (?, ?, ?, 'transfer_out', ?, ?) RETURNING id`
        ).run(req.user.uid, -totalDebit, Number(fb), `转账 ${amount} 鹏币，手续费 ${fee} 鹏币${note ? `；备注：${note}` : ''}`, peer.uid);
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
           VALUES (?, ?, ?, 'transfer_in', ?, ?) RETURNING id`
        ).run(peer.uid, amount, Number(tb), note || '收到鹏币转账', req.user.uid);
        await tx.prepare(
          `INSERT INTO app_meta (key, value) VALUES ('marketplace_tax_coins', ?)
           ON CONFLICT (key) DO UPDATE SET value = (COALESCE(app_meta.value, '0')::bigint + EXCLUDED.value::bigint)::text`
        ).run(String(fee));
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
           VALUES ('PLATFORM', ?, ?, 'marketplace_tax', ?, ?) RETURNING id`
        ).run(fee, fee, `用户转账手续费（转账 ${amount} 鹏币）`, req.user.uid);
        balance = fb;
      });
    } catch (e) {
      if (e.message === 'INSUFFICIENT_COINS') return res.status(400).json({ error: `鹏币不足，本次转账需支付 ${totalDebit} 鹏币（含手续费 ${fee} 鹏币）` });
      throw e;
    }
    await notify(peer.id, 'system', req.user.uid, null, `收到 ${amount} 鹏币转账${note ? `：${note}` : ''}`);
    res.json({ ok: true, coins: Number(balance), amount, fee, total_debit: totalDebit });
  });

  // ---------- 鹏币提现（200 鹏币 = 1 元，人工打款） ----------
  const WITHDRAW_RATE = 100;

  router.post('/coins/withdraw', auth, async (req, res) => {
    const coins = Number(req.body.amount);
    const account = String(req.body.account || '').trim();
    const realName = String(req.body.realName || '').trim().slice(0, 20);
    if (!Number.isInteger(coins) || coins < 100) return res.status(400).json({ error: '最低提现 100 鹏币' });
    
    if (coins > 1000000) return res.status(400).json({ error: '单笔最高提现 1000000 鹏币' });
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(account) && !/^1\d{10}$/.test(account)) {
      return res.status(400).json({ error: '请填写正确的微信号或手机号' });
    }
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });

    const pending = await db.prepare(
      `SELECT id FROM coin_withdrawals WHERE user_id = ? AND status = 'pending' LIMIT 1`
    ).get(req.user.dbId);
    if (pending) return res.status(400).json({ error: '你已有待处理的提现申请，请等待处理完成后再提交' });

    const me = await db.prepare(`SELECT coins, bound_email, email FROM users WHERE id = ?`).get(req.user.dbId);
    if (!me || Number(me.coins) < coins) return res.status(400).json({ error: '鹏币不足' });
    // 邮箱注册账号：提现邮箱与账号邮箱共用
    const boundEmail = String(me.bound_email || me.email || '').trim();
    if (!boundEmail) return res.status(400).json({ error: '请先绑定提现邮箱后再申请提现' });

    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    const orderNo = `WD${stamp}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const verifyCode = crypto.randomBytes(4).toString('hex').toUpperCase().replace(/(.{4})(.{4})/, '$1-$2');
    const grossCents = Math.round((coins / WITHDRAW_RATE) * 100);
    const feeCents = Math.max(1, Math.ceil(grossCents * 0.01));
    const amountCny = ((grossCents - feeCents) / 100).toFixed(2);
    const feeCny = (feeCents / 100).toFixed(2);

    let balance = 0;
    try {
      await db.transaction(async (tx) => {
        const upd = await tx.prepare(
          `UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?`
        ).run(coins, req.user.dbId, coins);
        if (!upd.changes) throw new Error('INSUFFICIENT_COINS');
        await tx.prepare(
          `INSERT INTO coin_withdrawals (user_id, uid, order_no, verify_code, coins, amount_cny, fee_cny, account, real_name, email)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(req.user.dbId, req.user.uid, orderNo, verifyCode, coins, amountCny, feeCny, account, realName, boundEmail);
        balance = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins;
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason)
           VALUES (?, ?, ?, 'withdraw', ?)`
        ).run(req.user.uid, -coins, Number(balance), `提现 ${coins} 鹏币，到账 ¥${amountCny}，手续费 ¥${feeCny}，单号 ${orderNo}`);
      });
    } catch (e) {
      if (e.message === 'INSUFFICIENT_COINS') return res.status(400).json({ error: '鹏币不足' });
      throw e;
    }

    await notify(req.user.dbId, 'system', 'system', null,
      `提现申请已提交：${coins} 鹏币，到账 ¥${amountCny}（手续费 ¥${feeCny}），单号 ${orderNo}，预计 4 个工作日内处理`).catch(() => {});
    res.json({
      ok: true,
      coins: Number(balance),
      withdrawal: {
        order_no: orderNo, verify_code: verifyCode, coins, amount_cny: amountCny, fee_cny: feeCny,
        account, real_name: realName, email: boundEmail, status: 'pending',
      },
    });
  });

  router.get('/coins/withdrawals', auth, async (req, res) => {
    const rows = await db.prepare(
      `SELECT id, order_no, verify_code, coins, amount_cny, account, real_name, email, status, note, created_at
       FROM coin_withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 50`
    ).all(req.user.dbId);
    res.json(rows);
  });

  router.get('/admin/withdrawals', superAuth, async (req, res) => {
    const status = String(req.query.status || 'pending');
    if (!['pending', 'paid', 'rejected', 'all'].includes(status)) {
      return res.status(400).json({ error: '状态不正确' });
    }
    const where = status === 'all' ? '' : 'WHERE w.status = ?';
    const params = status === 'all' ? [] : [status];
    const rows = await db.prepare(
      `SELECT w.*,
              (SELECT nickname FROM users WHERE uid = w.uid) AS nickname,
              (SELECT username FROM users WHERE uid = w.uid) AS username,
              (SELECT bound_email FROM users WHERE uid = w.uid) AS bound_email
       FROM coin_withdrawals w ${where} ORDER BY w.id DESC LIMIT 100`
    ).all(...params);
    res.json(rows);
  });

  router.put('/admin/withdrawals/:id', superAuth, async (req, res) => {
    const status = String(req.body.status || '');
    const note = String(req.body.note || '').slice(0, 200);
    if (!['paid', 'rejected'].includes(status)) return res.status(400).json({ error: '状态不正确' });
    const row = await db.prepare(`SELECT * FROM coin_withdrawals WHERE id = ?`).get(req.params.id);
    if (!row) return res.status(404).json({ error: '提现申请不存在' });
    if (row.status !== 'pending') return res.status(400).json({ error: '该申请已处理，不能重复操作' });
    const adminName = req.adminUser ? (req.adminUser.nickname || req.adminUser.uid) : '超级管理员';

    if (status === 'rejected') {
      await db.transaction(async (tx) => {
        await tx.prepare(`UPDATE users SET coins = coins + ? WHERE id = ?`).run(row.coins, row.user_id);
        const balance = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(row.user_id)).coins;
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, admin_name)
           VALUES (?, ?, ?, 'withdraw_refund', ?, ?)`
        ).run(row.uid, Number(row.coins), Number(balance), `提现被拒绝，退回 ${row.coins} 鹏币${note ? `：${note}` : ''}`, adminName);
        await tx.prepare(
          `UPDATE coin_withdrawals SET status = 'rejected', note = ?, admin_name = ?,
           updated_at = to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS') WHERE id = ?`
        ).run(note, adminName, row.id);
      });
    } else {
      await db.prepare(
        `UPDATE coin_withdrawals SET status = 'paid', note = ?, admin_name = ?,
         updated_at = to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS') WHERE id = ?`
      ).run(note, adminName, row.id);
    }

    const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(row.uid);
    if (target) {
      await notify(target.id, 'system', 'system', null, status === 'paid'
        ? `提现已打款：${row.coins} 鹏币（¥${row.amount_cny}），单号 ${row.order_no}`
        : `提现申请被拒绝，${row.coins} 鹏币已退回${note ? `：${note}` : ''}`).catch(() => {});
    }
    await logAdminAction(req, status === 'paid' ? '提现已打款' : '拒绝提现', 'user', row.uid,
      note, `单号 ${row.order_no} · ${row.coins} 鹏币`);
    res.json({ ok: true });
  });

  // ---------- 超管鹏币管理 ----------
  router.post('/admin/users/:uid/coins', superAuth, async (req, res) => {
    const amount = Number(req.body.amount);
    const reason = String(req.body.reason || '').trim();
    if (!Number.isInteger(amount) || amount === 0) return res.status(400).json({ error: '数量必须为非零整数' });
    if (!reason) return res.status(400).json({ error: '必须说明理由' });
    if (reason.length > 200) return res.status(400).json({ error: '理由最多 200 字' });
    const target = await db.prepare(`SELECT id, uid, nickname, coins FROM users WHERE uid = ?`).get(req.params.uid);
    if (!target) return res.status(404).json({ error: '用户不存在' });
    const before = Number(target.coins || 0);
    const after = Math.max(0, before + amount);
    const delta = after - before;
    if (delta === 0) return res.status(400).json({ error: '该用户余额已为 0，无法继续收回' });
    const adminName = req.adminUser ? (req.adminUser.nickname || req.adminUser.uid) : '超级管理员';
    const type = delta > 0 ? 'admin_grant' : 'admin_deduct';
    await db.transaction(async (tx) => {
      await tx.prepare(`UPDATE users SET coins = ? WHERE id = ?`).run(after, target.id);
      await tx.prepare(
        `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, admin_name)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
      ).run(target.uid, delta, after, type, reason, adminName);
    });
    await notify(target.id, 'system', 'system', null,
      `超级管理员${delta > 0 ? '发放' : '收回'} ${Math.abs(delta)} 鹏币：${reason}`);
    await logAdminAction(req, delta > 0 ? '发放鹏币' : '收回鹏币', 'user', target.uid,
      reason, `余额 ${before} → ${after}`);
    res.json({ ok: true, coins: after, delta });
  });

  router.get('/admin/coins/stats', superAuth, async (req, res) => {
    const agg = await db.prepare(
      `SELECT COALESCE(SUM(coins), 0) AS total_balance,
              COUNT(*) AS total_users,
              COUNT(*) FILTER (WHERE coins > 0) AS holders
       FROM users`
    ).get();
    const flow = await db.prepare(
      `SELECT COALESCE(SUM(delta) FILTER (WHERE delta > 0), 0) AS total_in,
              COALESCE(-SUM(delta) FILTER (WHERE delta < 0), 0) AS total_out
       FROM coin_logs`
    ).get();
    const logs = await db.prepare(
      `SELECT l.*,
              (SELECT nickname FROM users WHERE uid = l.user_uid) AS nickname,
              (SELECT username FROM users WHERE uid = l.user_uid) AS username
       FROM coin_logs l ORDER BY l.id DESC LIMIT 60`
    ).all();
    const top = await db.prepare(
      `SELECT uid, nickname, username, coins FROM users WHERE coins > 0 ORDER BY coins DESC, id ASC LIMIT 20`
    ).all();
    // 商品销售分成 + 转账手续费累计（单位：鹏币）；提现手续费另以人民币统计
    const tax = await db.prepare(
      `SELECT COALESCE(value, '0') AS amount FROM app_meta WHERE key = 'marketplace_tax_coins'`
    ).get();
    // 仅统计已完成打款的提现手续费，避免把待处理或已拒绝申请计入收入（单位：人民币）
    const withdrawalFees = await db.prepare(
      `SELECT COALESCE(SUM(fee_cny::numeric), 0) AS amount
       FROM coin_withdrawals WHERE status = 'paid'`
    ).get();
    res.json({
      total_balance: Number(agg.total_balance || 0),
      total_users: Number(agg.total_users || 0),
      holders: Number(agg.holders || 0),
      total_in: Number(flow.total_in || 0),
      total_out: Number(flow.total_out || 0),
      marketplace_tax_coins: Number(tax?.amount || 0),
      withdrawal_fee_cny: Number(withdrawalFees?.amount || 0),
      logs,
      top,
    });
  });

  // ---------- 群聊 ----------
  async function ensureAllGroupMember(uid) {
    try {
      await db.prepare(
        `INSERT INTO chat_group_members (group_id, user_uid, role)
         SELECT id, ?, 'member' FROM chat_groups WHERE is_all = TRUE ON CONFLICT DO NOTHING`
      ).run(uid);
    } catch (e) {
      console.error('[group] 自动加入全体群失败:', e.message);
    }
  }

  async function assertMember(groupId, uid) {
    const member = await db.prepare(
      `SELECT role FROM chat_group_members WHERE group_id = ? AND user_uid = ?`
    ).get(groupId, uid);
    return member;
  }

  router.get('/groups', auth, async (req, res) => {
    await ensureAllGroupMember(req.user.uid);
    const list = await db.prepare(
      `SELECT g.id, g.name, g.avatar, g.is_all, g.owner_uid, g.uid, g.created_at,
              (SELECT COUNT(*) FROM chat_group_members cm2
                 JOIN users u2 ON u2.uid = cm2.user_uid
                 WHERE cm2.group_id = g.id) AS member_count,
              (SELECT gm.content FROM group_messages gm WHERE gm.group_id = g.id ORDER BY gm.id DESC LIMIT 1) AS last_content,
              (SELECT gm.share_type FROM group_messages gm WHERE gm.group_id = g.id ORDER BY gm.id DESC LIMIT 1) AS last_share_type,
              (SELECT gm.media FROM group_messages gm WHERE gm.group_id = g.id ORDER BY gm.id DESC LIMIT 1) AS last_media,
              (SELECT gm.created_at FROM group_messages gm WHERE gm.group_id = g.id ORDER BY gm.id DESC LIMIT 1) AS last_time,
              (SELECT COUNT(*) FROM group_messages gm WHERE gm.group_id = g.id
                 AND gm.created_at > COALESCE(m.last_read_at, '1970-01-01 00:00:00')
                 AND gm.from_uid <> ?) AS unread
       FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id AND m.user_uid = ?
       ORDER BY g.is_all DESC, g.id ASC`
    ).all(req.user.uid, req.user.uid);
    res.json(list);
  });

  router.post('/groups', auth, async (req, res) => {
    const name = String(req.body.name || '').trim();
    if (name.length < 1 || name.length > 30) return res.status(400).json({ error: '群名称需 1-30 个字符' });
    const avatar = String(req.body.avatar || '').trim();
    if (avatar && !avatar.startsWith('/uploads/') && !/^https?:\/\//.test(avatar)) {
      return res.status(400).json({ error: '群头像地址无效' });
    }
    const memberUids = Array.isArray(req.body.memberUids)
      ? [...new Set(req.body.memberUids.filter((u) => typeof u === 'string' && u && u !== req.user.uid))].slice(0, 50)
      : [];
    let groupId = null;
    let groupUid = null;
    await db.transaction(async (tx) => {
      const g = await tx.prepare(
        `INSERT INTO chat_groups (name, owner_uid, avatar) VALUES (?, ?, ?) RETURNING id`
      ).run(name, req.user.uid, avatar || null);
      groupId = g.lastInsertRowid;
      await tx.prepare(
        `UPDATE chat_groups
         SET uid = lpad(to_hex((extract(epoch from created_at::timestamp) * 1000)::bigint + id), 16, '0')
         WHERE id = ?`
      ).run(groupId);
      const created = await tx.prepare(`SELECT uid FROM chat_groups WHERE id = ?`).get(groupId);
      groupUid = created?.uid || null;
      await tx.prepare(
        `INSERT INTO chat_group_members (group_id, user_uid, role) VALUES (?, ?, 'owner') ON CONFLICT DO NOTHING`
      ).run(groupId, req.user.uid);
      for (const uid of memberUids) {
        const u = await tx.prepare(`SELECT id FROM users WHERE uid = ?`).get(uid);
        if (u) {
          await tx.prepare(
            `INSERT INTO chat_group_members (group_id, user_uid, role) VALUES (?, ?, 'member') ON CONFLICT DO NOTHING`
          ).run(groupId, uid);
        }
      }
    });
    res.json({ id: groupId, uid: groupUid });
  });

  // 搜索群聊（群名称 / 群 UID），用于搜索页发现更多群
  router.get('/groups/search', auth, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const list = await db.prepare(
      `SELECT g.id, g.name, g.avatar, g.owner_uid, g.uid, g.join_approval, g.created_at,
              (SELECT COUNT(*) FROM chat_group_members cm2
                 JOIN users u2 ON u2.uid = cm2.user_uid
                 WHERE cm2.group_id = g.id) AS member_count,
              EXISTS(SELECT 1 FROM chat_group_members m
                     WHERE m.group_id = g.id AND m.user_uid = ?) AS is_member,
              EXISTS(SELECT 1 FROM chat_group_join_requests jr
                     WHERE jr.group_id = g.id AND jr.user_uid = ? AND jr.status = 'pending') AS join_pending
       FROM chat_groups g
       WHERE g.is_all = FALSE AND (g.name ILIKE ? OR g.uid ILIKE ? OR g.owner_uid ILIKE ?)
       ORDER BY (g.uid ILIKE ?) DESC, (g.name ILIKE ?) DESC, member_count DESC, g.id DESC
       LIMIT 30`
    ).all(req.user.uid, req.user.uid, `%${q}%`, `%${q}%`, `%${q}%`, `${q}%`, `${q}%`);
    res.json(list);
  });

  router.get('/groups/:id', auth, async (req, res) => {
    const group = await db.prepare(
      `SELECT id, name, avatar, is_all, owner_uid, uid, join_approval, created_at
       FROM chat_groups WHERE id = ?`
    ).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    const members = await db.prepare(
      `SELECT m.user_uid AS uid, m.role, m.joined_at, u.nickname, u.avatar, u.username
       FROM chat_group_members m LEFT JOIN users u ON u.uid = m.user_uid
       WHERE m.group_id = ? ORDER BY (m.role = 'owner') DESC, m.id ASC`
    ).all(req.params.id);
    const isMember = members.some((m) => m.uid === req.user.uid);
    const request = await db.prepare(
      `SELECT status FROM chat_group_join_requests WHERE group_id = ? AND user_uid = ?`
    ).get(req.params.id, req.user.uid);
    res.json({ group, members, isMember, joinStatus: request ? request.status : null });
  });

  router.post('/groups/:id/join', auth, async (req, res) => {
    const group = await db.prepare(
      `SELECT id, name, is_all, owner_uid, join_approval FROM chat_groups WHERE id = ?`
    ).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    const member = await db.prepare(
      `SELECT id FROM chat_group_members WHERE group_id = ? AND user_uid = ?`
    ).get(req.params.id, req.user.uid);
    if (member) return res.json({ ok: true, joined: true });
    if (!group.join_approval) {
      await db.prepare(
        `INSERT INTO chat_group_members (group_id, user_uid, role) VALUES (?, ?, 'member') ON CONFLICT DO NOTHING`
      ).run(req.params.id, req.user.uid);
      return res.json({ ok: true, joined: true });
    }
    const existing = await db.prepare(
      `SELECT id, status FROM chat_group_join_requests WHERE group_id = ? AND user_uid = ?`
    ).get(req.params.id, req.user.uid);
    if (existing && existing.status === 'pending') return res.json({ ok: true, pending: true });
    if (existing) {
      await db.prepare(
        `UPDATE chat_group_join_requests
         SET status = 'pending', created_at = ${NOW_TEXT}, handled_at = NULL, handled_by = NULL
         WHERE id = ?`
      ).run(existing.id);
    } else {
      await db.prepare(
        `INSERT INTO chat_group_join_requests (group_id, user_uid) VALUES (?, ?)`
      ).run(req.params.id, req.user.uid);
    }
    const owner = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(group.owner_uid);
    if (owner) {
      await notify(owner.id, 'system', 'system', null,
        `${req.user.nickname || req.user.uid} 申请加入群聊「${group.name}」，请到群里处理`);
    }
    res.json({ ok: true, pending: true });
  });

  // 群主修改群头像
  router.put('/groups/:id/avatar', auth, async (req, res) => {
    const group = await db.prepare(
      `SELECT id, is_all, owner_uid FROM chat_groups WHERE id = ?`
    ).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.is_all) return res.status(400).json({ error: '全体成员群聊不能修改头像' });
    if (group.owner_uid !== req.user.uid) return res.status(403).json({ error: '只有群主可以修改群头像' });
    const avatar = String(req.body.avatar || '').trim();
    if (avatar && !avatar.startsWith('/uploads/') && !/^https?:\/\//.test(avatar)) {
      return res.status(400).json({ error: '群头像地址无效' });
    }
    await db.prepare(`UPDATE chat_groups SET avatar = ? WHERE id = ?`).run(avatar || null, req.params.id);
    res.json({ ok: true, avatar: avatar || null });
  });

  // 群主设置是否开启入群验证
  router.put('/groups/:id/settings', auth, async (req, res) => {
    const group = await db.prepare(
      `SELECT id, is_all, owner_uid FROM chat_groups WHERE id = ?`
    ).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.is_all) return res.status(400).json({ error: '全体成员群聊无需设置' });
    if (group.owner_uid !== req.user.uid) return res.status(403).json({ error: '只有群主可以修改群设置' });
    await db.prepare(`UPDATE chat_groups SET join_approval = ? WHERE id = ?`)
      .run(!!req.body.joinApproval, req.params.id);
    res.json({ ok: true, joinApproval: !!req.body.joinApproval });
  });

  // 群主查看待审核的入群申请
  router.get('/groups/:id/join-requests', auth, async (req, res) => {
    const group = await db.prepare(
      `SELECT id, is_all, owner_uid FROM chat_groups WHERE id = ?`
    ).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.owner_uid !== req.user.uid) return res.status(403).json({ error: '只有群主可以查看入群申请' });
    const list = await db.prepare(
      `SELECT jr.user_uid AS uid, jr.status, jr.created_at, u.nickname, u.avatar, u.username
       FROM chat_group_join_requests jr
       JOIN users u ON u.uid = jr.user_uid
       WHERE jr.group_id = ? AND jr.status = 'pending'
       ORDER BY jr.id ASC LIMIT 100`
    ).all(req.params.id);
    res.json(list);
  });

  // 群主同意 / 拒绝入群申请
  router.post('/groups/:id/join-requests/:uid', auth, async (req, res) => {
    const group = await db.prepare(
      `SELECT id, name, is_all, owner_uid FROM chat_groups WHERE id = ?`
    ).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.owner_uid !== req.user.uid) return res.status(403).json({ error: '只有群主可以处理入群申请' });
    const action = req.body.action === 'reject' ? 'reject' : 'approve';
    const targetUid = String(req.params.uid || '');
    const request = await db.prepare(
      `SELECT id FROM chat_group_join_requests
       WHERE group_id = ? AND user_uid = ? AND status = 'pending'`
    ).get(req.params.id, targetUid);
    if (!request) return res.status(404).json({ error: '申请不存在或已处理' });
    const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(targetUid);
    if (action === 'approve') {
      await db.prepare(
        `INSERT INTO chat_group_members (group_id, user_uid, role) VALUES (?, ?, 'member') ON CONFLICT DO NOTHING`
      ).run(req.params.id, targetUid);
    }
    await db.prepare(
      `UPDATE chat_group_join_requests
       SET status = ?, handled_at = ${NOW_TEXT}, handled_by = ?
       WHERE id = ?`
    ).run(action === 'approve' ? 'approved' : 'rejected', req.user.uid, request.id);
    if (target) {
      await notify(target.id, 'system', 'system', null,
        action === 'approve'
          ? `你加入群聊「${group.name}」的申请已通过`
          : `你加入群聊「${group.name}」的申请已被拒绝`);
    }
    res.json({ ok: true, approved: action === 'approve' });
  });

  router.post('/groups/:id/leave', auth, async (req, res) => {
    const group = await db.prepare(`SELECT id, is_all, owner_uid FROM chat_groups WHERE id = ?`).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.is_all) return res.status(400).json({ error: '不能退出全体成员群聊' });
    if (group.owner_uid === req.user.uid) {
      // 群主退出：把群主转给最早加入的成员；没有其他成员则直接解散
      const heir = await db.prepare(
        `SELECT user_uid FROM chat_group_members WHERE group_id = ? AND user_uid <> ? ORDER BY id ASC LIMIT 1`
      ).get(req.params.id, req.user.uid);
      if (heir) {
        await db.transaction(async (tx) => {
          await tx.prepare(`UPDATE chat_groups SET owner_uid = ? WHERE id = ?`).run(heir.user_uid, req.params.id);
          await tx.prepare(`UPDATE chat_group_members SET role = 'owner' WHERE group_id = ? AND user_uid = ?`).run(req.params.id, heir.user_uid);
          await tx.prepare(`DELETE FROM chat_group_members WHERE group_id = ? AND user_uid = ?`).run(req.params.id, req.user.uid);
        });
        return res.json({ ok: true, transferredTo: heir.user_uid });
      }
      await db.prepare(`DELETE FROM chat_groups WHERE id = ?`).run(req.params.id);
      return res.json({ ok: true, dissolved: true });
    }
    await db.prepare(`DELETE FROM chat_group_members WHERE group_id = ? AND user_uid = ?`).run(req.params.id, req.user.uid);
    res.json({ ok: true });
  });

  router.post('/groups/:id/invite', auth, async (req, res) => {
    const group = await db.prepare(`SELECT id, name, is_all, owner_uid FROM chat_groups WHERE id = ?`).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.is_all) return res.status(400).json({ error: '全体成员群聊无需邀请' });
    if (group.owner_uid !== req.user.uid) return res.status(403).json({ error: '只有群主可以邀请成员' });
    const uids = Array.isArray(req.body.memberUids)
      ? [...new Set(req.body.memberUids.filter((u) => typeof u === 'string' && u.trim() && u.trim() !== req.user.uid).map((u) => u.trim()))].slice(0, 50)
      : [];
    if (uids.length === 0) return res.status(400).json({ error: '请输入要邀请的用户 UID' });

    const added = [];
    for (const uid of uids) {
      const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(uid);
      if (!target) continue;
      const r = await db.prepare(
        `INSERT INTO chat_group_members (group_id, user_uid, role) VALUES (?, ?, 'member') ON CONFLICT DO NOTHING`
      ).run(req.params.id, uid);
      if (r.changes > 0) {
        added.push(uid);
        await notify(target.id, 'system', 'system', null, `你已被邀请加入群聊「${group.name}」`);
      }
    }
    if (added.length === 0) return res.status(400).json({ error: '没有可邀请的新成员（用户不存在或已在群内）' });
    res.json({ ok: true, added });
  });

  router.delete('/groups/:id/members/:uid', auth, async (req, res) => {
    const group = await db.prepare(`SELECT id, name, is_all, owner_uid FROM chat_groups WHERE id = ?`).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.is_all) return res.status(400).json({ error: '全体成员群聊不能移出成员' });
    if (group.owner_uid !== req.user.uid) return res.status(403).json({ error: '只有群主可以移出成员' });
    const targetUid = String(req.params.uid || '');
    if (!targetUid) return res.status(400).json({ error: '成员不存在' });
    if (targetUid === group.owner_uid) return res.status(400).json({ error: '不能移出群主' });
    const target = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(targetUid);
    const member = await db.prepare(
      `SELECT id FROM chat_group_members WHERE group_id = ? AND user_uid = ?`
    ).get(req.params.id, targetUid);
    if (!member) return res.status(404).json({ error: '该用户不在群聊中' });
    await db.prepare(`DELETE FROM chat_group_members WHERE group_id = ? AND user_uid = ?`).run(req.params.id, targetUid);
    if (target) await notify(target.id, 'system', 'system', null, `你已被群主移出群聊「${group.name}」`);
    res.json({ ok: true });
  });

  router.delete('/groups/:id', auth, async (req, res) => {
    const group = await db.prepare(`SELECT id, name, is_all, owner_uid FROM chat_groups WHERE id = ?`).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    if (group.is_all) return res.status(400).json({ error: '全体成员群聊不能解散' });
    if (group.owner_uid !== req.user.uid) return res.status(403).json({ error: '只有群主可以解散群聊' });
    const others = await db.prepare(
      `SELECT u.id FROM chat_group_members m JOIN users u ON u.uid = m.user_uid
       WHERE m.group_id = ? AND m.user_uid <> ?`
    ).all(req.params.id, req.user.uid);
    await db.prepare(`DELETE FROM chat_groups WHERE id = ?`).run(req.params.id);
    for (const m of others) {
      await notify(m.id, 'system', 'system', null, `群聊「${group.name}」已被群主解散`);
    }
    res.json({ ok: true });
  });

  // ---------- 超管：群聊管理 ----------
  router.get('/admin/groups', superAuth, async (req, res) => {
    const q = String(req.query.q || '').trim();
    const params = [];
    let where = '';
    if (q) {
      where = `WHERE g.name ILIKE ? OR g.uid ILIKE ? OR g.owner_uid ILIKE ?`;
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const list = await db.prepare(
      `SELECT g.id, g.name, g.avatar, g.uid, g.owner_uid, g.is_all, g.join_approval, g.created_at,
              (SELECT nickname FROM users WHERE uid = g.owner_uid) AS owner_nickname,
              (SELECT COUNT(*) FROM chat_group_members cm2
                 JOIN users u2 ON u2.uid = cm2.user_uid
                 WHERE cm2.group_id = g.id) AS member_count,
              (SELECT COUNT(*) FROM group_messages gm WHERE gm.group_id = g.id) AS message_count
       FROM chat_groups g ${where}
       ORDER BY g.is_all DESC, g.id DESC LIMIT 200`
    ).all(...params);
    res.json(list);
  });

  router.get('/admin/groups/:id', superAuth, async (req, res) => {
    const group = await db.prepare(
      `SELECT g.*, (SELECT nickname FROM users WHERE uid = g.owner_uid) AS owner_nickname
       FROM chat_groups g WHERE g.id = ?`
    ).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    const members = await db.prepare(
      `SELECT m.user_uid AS uid, m.role, m.joined_at, u.nickname, u.avatar, u.username
       FROM chat_group_members m LEFT JOIN users u ON u.uid = m.user_uid
       WHERE m.group_id = ? ORDER BY (m.role = 'owner') DESC, m.id ASC`
    ).all(req.params.id);
    const messages = await db.prepare(
      `SELECT gm.id, gm.from_uid, gm.content, gm.media, gm.share_type, gm.share_id,
              gm.recalled, gm.recalled_at, gm.original_content, gm.original_media,
              gm.original_share_type, gm.original_share_id, gm.quote_id, gm.created_at,
              u.nickname, u.avatar
       FROM group_messages gm LEFT JOIN users u ON u.uid = gm.from_uid
       WHERE gm.group_id = ? ORDER BY gm.id ASC LIMIT 1000`
    ).all(req.params.id);
    messages.forEach((m) => {
      m.media = parseMedia(m.media);
      m.original_media = parseMedia(m.original_media);
    });
    res.json({ group, members, messages });
  });

  router.put('/admin/groups/:id', superAuth, async (req, res) => {
    const group = await db.prepare(`SELECT * FROM chat_groups WHERE id = ?`).get(req.params.id);
    if (!group) return res.status(404).json({ error: '群聊不存在' });
    const name = req.body.name !== undefined ? String(req.body.name).trim() : group.name;
    if (!name || name.length > 30) return res.status(400).json({ error: '群名称需 1-30 个字符' });
    const uid = req.body.uid !== undefined ? String(req.body.uid).trim() : (group.uid || '');
    if (uid && !/^[A-Za-z0-9]{6,20}$/.test(uid)) {
      return res.status(400).json({ error: '群 UID 需为 6-20 位字母或数字' });
    }
    if (uid && uid !== group.uid) {
      const dup = await db.prepare(`SELECT id FROM chat_groups WHERE uid = ? AND id <> ?`).get(uid, group.id);
      if (dup) return res.status(400).json({ error: '该群 UID 已被其他群使用' });
    }
    const avatar = req.body.avatar !== undefined ? String(req.body.avatar).trim() : (group.avatar || '');
    if (avatar && !avatar.startsWith('/uploads/') && !/^https?:\/\//.test(avatar)) {
      return res.status(400).json({ error: '群头像地址无效' });
    }
    const joinApproval = req.body.joinApproval !== undefined ? !!req.body.joinApproval : !!group.join_approval;
    const ownerUid = req.body.ownerUid !== undefined ? String(req.body.ownerUid).trim() : group.owner_uid;
    if (ownerUid && ownerUid !== group.owner_uid) {
      const owner = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(ownerUid);
      if (!owner) return res.status(400).json({ error: '新群主用户不存在' });
    }
    await db.transaction(async (tx) => {
      await tx.prepare(
        `UPDATE chat_groups SET name = ?, uid = ?, avatar = ?, join_approval = ?, owner_uid = ? WHERE id = ?`
      ).run(name, uid || null, avatar || null, joinApproval, ownerUid || null, group.id);
      if (ownerUid && ownerUid !== group.owner_uid) {
        await tx.prepare(
          `UPDATE chat_group_members SET role = 'member' WHERE group_id = ? AND user_uid = ?`
        ).run(group.id, group.owner_uid);
        await tx.prepare(
          `INSERT INTO chat_group_members (group_id, user_uid, role) VALUES (?, ?, 'owner')
           ON CONFLICT (group_id, user_uid) DO UPDATE SET role = 'owner'`
        ).run(group.id, ownerUid);
      }
    });
    res.json({ ok: true });
  });

  router.post('/groups/:id/read', auth, async (req, res) => {
    await db.prepare(
      `UPDATE chat_group_members SET last_read_at = ${NOW_TEXT} WHERE group_id = ? AND user_uid = ?`
    ).run(req.params.id, req.user.uid);
    res.json({ ok: true });
  });

  async function attachShares(list, viewerUid) {
    const packetIds = list.filter((m) => m.share_type === 'redpacket' && m.share_id).map((m) => Number(m.share_id));
    const packetMap = new Map();
    if (packetIds.length) {
      const packets = await db.prepare(
        `SELECT * FROM red_packets WHERE id IN (${packetIds.map(() => '?').join(',')})`
      ).all(...packetIds);
      const claims = await db.prepare(
        `SELECT * FROM red_packet_claims WHERE claimer_uid = ? AND packet_id IN (${packetIds.map(() => '?').join(',')})`
      ).all(viewerUid, ...packetIds);
      const mine = new Map(claims.map((c) => [c.packet_id, c.amount]));
      for (const p of packets) {
        packetMap.set(p.id, {
          id: p.id,
          note: p.note,
          total: p.total,
          remaining: p.remaining,
          count: p.count,
          remaining_count: p.remaining_count,
          sender_uid: p.sender_uid,
          my_amount: mine.has(p.id) ? mine.get(p.id) : null,
        });
      }
    }
    const postIds = list.filter((m) => m.share_type === 'post' && m.share_id).map((m) => Number(m.share_id));
    const postMap = new Map();
    if (postIds.length) {
      const posts = await db.prepare(
        `SELECT id, content, category, nickname FROM posts WHERE id IN (${postIds.map(() => '?').join(',')})`
      ).all(...postIds);
      posts.forEach((p) => postMap.set(p.id, p));
    }
    const profileUids = list.filter((m) => m.share_type === 'profile' && m.share_id).map((m) => m.share_id);
    const profileMap = new Map();
    if (profileUids.length) {
      const users = await db.prepare(
        `SELECT uid, nickname, avatar FROM users WHERE uid IN (${profileUids.map(() => '?').join(',')})`
      ).all(...profileUids);
      users.forEach((u) => profileMap.set(u.uid, u));
    }
    list.forEach((m) => {
      m.media = parseMedia(m.media);
      if (m.share_type === 'redpacket') {
        m.share = { type: 'redpacket', packet: packetMap.get(Number(m.share_id)) || null };
      } else if (m.share_type === 'post') {
        const p = postMap.get(Number(m.share_id));
        m.share = { type: 'post', id: Number(m.share_id), post: p || null };
      } else if (m.share_type === 'profile') {
        const u = profileMap.get(m.share_id);
        m.share = { type: 'profile', id: m.share_id, user: u || null };
      }
    });
  }

  router.get('/groups/:id/messages', auth, async (req, res) => {
    const member = await assertMember(req.params.id, req.user.uid);
    if (!member) return res.status(403).json({ error: '你不在该群聊中' });
    await db.prepare(
      `UPDATE chat_group_members SET last_read_at = ${NOW_TEXT} WHERE group_id = ? AND user_uid = ?`
    ).run(req.params.id, req.user.uid);
    await db.prepare(`UPDATE group_messages SET content = '', media = NULL, share_type = NULL, share_id = NULL, original_content = NULL, original_media = NULL, original_share_type = NULL, original_share_id = NULL, body_pruned_at = COALESCE(body_pruned_at, ${NOW_TEXT}) WHERE body_pruned_at IS NULL AND body_hash IS NOT NULL AND created_at::timestamp < (now() AT TIME ZONE 'Asia/Shanghai') - interval '30 days'`).run();
    const list = await db.prepare(
      `SELECT gm.id, gm.group_id, gm.from_uid, gm.content, gm.media, gm.share_type, gm.share_id, gm.body_pruned_at,
              gm.recalled, gm.quote_id, gm.created_at,
              u.nickname, u.avatar, u.custom_tag, u.tag_color,
              q.content AS quote_content, q.from_uid AS quote_from_uid, q.recalled AS quote_recalled,
              (SELECT nickname FROM users qu WHERE qu.uid = q.from_uid) AS quote_from_nickname
       FROM group_messages gm
       LEFT JOIN users u ON u.uid = gm.from_uid
       LEFT JOIN group_messages q ON q.id = gm.quote_id
       WHERE gm.group_id = ? ORDER BY gm.id ASC LIMIT 500`
    ).all(req.params.id);
    list.forEach((m) => { if (m.recalled) m.media = []; });
    await attachShares(list, req.user.uid);
    res.json(list);
  });

  router.post('/groups/:id/messages', auth, async (req, res) => {
    const member = await assertMember(req.params.id, req.user.uid);
    if (!member) return res.status(403).json({ error: '你不在该群聊中' });
    const content = String(req.body.content || '').trim();
    const media = parseMedia(req.body.media);
    const shareType = req.body.shareType ? String(req.body.shareType) : null;
    const shareId = req.body.shareId ? String(req.body.shareId) : null;
    if (!content && media.length === 0 && !(shareType && shareId)) {
      return res.status(400).json({ error: '消息内容不能为空' });
    }
    if (content.length > 2000) return res.status(400).json({ error: '消息不能超过 2000 字' });
    // 引用回复：只能引用同一群内的消息
    let quote = null;
    if (req.body.quoteId) {
      quote = await db.prepare(
        `SELECT id FROM group_messages WHERE id = ? AND group_id = ?`
      ).get(Number(req.body.quoteId), req.params.id);
      if (!quote) return res.status(400).json({ error: '引用的消息不存在' });
    }
    // 5 秒内同一群、同一发送者、相同内容视为重复提交
    const duplicate = await db.prepare(
      `SELECT id FROM group_messages
       WHERE group_id = ? AND from_uid = ? AND content = ? AND COALESCE(media, '[]') = ?
         AND COALESCE(share_type, '') = ? AND COALESCE(share_id, '') = ?
         AND recalled = FALSE
         AND created_at >= to_char(now() AT TIME ZONE 'Asia/Shanghai' - interval '5 seconds','YYYY-MM-DD HH24:MI:SS')
       LIMIT 1`
    ).get(req.params.id, req.user.uid, content, JSON.stringify(media), shareType || '', shareId || '');
    if (duplicate) return res.status(429).json({ error: '请勿重复发送相同内容' });
    const bodyHash = hashChatBody(content, media, shareType, shareId);
    const r = await db.prepare(
      `INSERT INTO group_messages (group_id, from_uid, content, media, share_type, share_id, quote_id, body_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).run(req.params.id, req.user.uid, content, JSON.stringify(media), shareType, shareId, quote ? quote.id : null, bodyHash);
    const recipients = await db.prepare(`SELECT user_uid FROM chat_group_members WHERE group_id = ?`).all(req.params.id);
    for (const recipient of recipients) {
      await db.prepare(`INSERT INTO group_message_delivery_receipts (message_id, group_id, user_uid) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`).run(r.lastInsertRowid, req.params.id, recipient.user_uid);
    }
    res.json({ id: r.lastInsertRowid });
  });

  // 仅在客户端把逐条消息写入 IndexedDB 后，才确认该成员已保存。
  router.post('/groups/:id/messages/stored', auth, async (req, res) => {
    const member = await assertMember(req.params.id, req.user.uid);
    if (!member) return res.status(403).json({ error: '你不在该群聊中' });
    const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 300);
    let acknowledged = 0;
    let pruned = 0;
    for (const id of ids) {
      const msg = await db.prepare(
        `SELECT id FROM group_messages WHERE id = ? AND group_id = ?`
      ).get(id, req.params.id);
      if (!msg) continue;
      await db.prepare(
        `INSERT INTO group_message_delivery_receipts (message_id, group_id, user_uid, stored_at)
         VALUES (?, ?, ?, ${NOW_TEXT}) ON CONFLICT (message_id, user_uid)
         DO UPDATE SET stored_at = COALESCE(group_message_delivery_receipts.stored_at, EXCLUDED.stored_at)`
      ).run(id, req.params.id, req.user.uid);
      acknowledged += 1;
      const result = await db.prepare(
        `UPDATE group_messages SET content = '', media = NULL, share_type = NULL, share_id = NULL,
           original_content = NULL, original_media = NULL, original_share_type = NULL,
           original_share_id = NULL, body_pruned_at = COALESCE(body_pruned_at, ${NOW_TEXT})
         WHERE id = ? AND group_id = ?
           AND NOT EXISTS (SELECT 1 FROM group_message_delivery_receipts r WHERE r.message_id = group_messages.id AND r.stored_at IS NULL)
           AND (SELECT COUNT(*) FROM group_message_delivery_receipts r WHERE r.message_id = group_messages.id) > 0
           AND body_hash IS NOT NULL
           AND body_pruned_at IS NULL`
      ).run(id, req.params.id);
      pruned += result.changes || 0;
    }
    res.json({ ok: true, acknowledged, pruned });
  });

  // 对端成员在线时，允许已确认保存的成员把本地副本临时送回服务器中转。
  router.post('/groups/:id/messages/restore', auth, async (req, res) => {
    const member = await assertMember(req.params.id, req.user.uid);
    if (!member) return res.status(403).json({ error: '你不在该群聊中' });
    const rows = Array.isArray(req.body.messages) ? req.body.messages.slice(0, 50) : [];
    let restored = 0;
    for (const row of rows) {
      const id = Number(row?.id);
      if (!Number.isInteger(id) || id <= 0) continue;
      const msg = await db.prepare(
        `SELECT id, group_id, body_hash, body_pruned_at, recalled FROM group_messages
         WHERE id = ? AND group_id = ?`
      ).get(id, req.params.id);
      if (!msg || !msg.body_pruned_at || !msg.body_hash || msg.recalled) continue;
      const receipt = await db.prepare(
        `SELECT stored_at FROM group_message_delivery_receipts WHERE message_id = ? AND user_uid = ?`
      ).get(id, req.user.uid);
      if (!receipt?.stored_at) continue;
      const otherMembers = await db.prepare(
        `SELECT user_uid FROM chat_group_members WHERE group_id = ? AND user_uid <> ?`
      ).all(req.params.id, req.user.uid);
      let targetOnline = false;
      for (const target of otherMembers) {
        const online = await db.prepare(
          `SELECT user_uid FROM chat_presence WHERE user_uid = ?
           AND last_seen_at::timestamp >= (now() AT TIME ZONE 'Asia/Shanghai') - interval '2 minutes' LIMIT 1`
        ).get(target.user_uid);
        if (online) { targetOnline = true; break; }
      }
      if (!targetOnline) continue;
      const content = String(row.content || '').slice(0, 2000);
      const media = parseMedia(row.media);
      const shareType = row.share_type ? String(row.share_type).slice(0, 40) : null;
      const shareId = row.share_id ? String(row.share_id).slice(0, 120) : null;
      if (hashChatBody(content, media, shareType, shareId) !== msg.body_hash) continue;
      const result = await db.prepare(
        `UPDATE group_messages SET content = ?, media = ?, share_type = ?, share_id = ?, body_pruned_at = NULL
         WHERE id = ? AND group_id = ? AND body_pruned_at IS NOT NULL AND body_hash = ?`
      ).run(content, JSON.stringify(media), shareType, shareId, id, req.params.id, msg.body_hash);
      restored += result.changes || 0;
    }
    res.json({ ok: true, restored });
  });

  // 撤回自己发送的群消息（保留占位提示）
  router.delete('/groups/:id/messages/:msgId', auth, async (req, res) => {
    const msg = await db.prepare(
      `SELECT id, from_uid, group_id, recalled FROM group_messages WHERE id = ? AND group_id = ?`
    ).get(req.params.msgId, req.params.id);
    if (!msg) return res.status(404).json({ error: '消息不存在' });
    if (msg.from_uid !== req.user.uid) return res.status(403).json({ error: '只能撤回自己发送的消息' });
    if (msg.recalled) return res.status(400).json({ error: '消息已撤回' });
    await db.prepare(
      `UPDATE group_messages
       SET original_content = content, original_media = media,
           original_share_type = share_type, original_share_id = share_id,
           recalled = TRUE, recalled_at = ${NOW_TEXT},
           content = '', media = NULL, share_type = NULL, share_id = NULL
       WHERE id = ?`
    ).run(msg.id);
    res.json({ ok: true });
  });

  // ---------- 群红包 ----------
  router.post('/groups/:id/redpacket', auth, async (req, res) => {
    const member = await assertMember(req.params.id, req.user.uid);
    if (!member) return res.status(403).json({ error: '你不在该群聊中' });
    const total = Number(req.body.total);
    const count = Number(req.body.count);
    const note = String(req.body.note || '恭喜发财，大吉大利').slice(0, 60);
    if (!Number.isInteger(total) || total <= 0 || total > 100000) {
      return res.status(400).json({ error: '红包总鹏币需为 1-100000 的整数' });
    }
    if (!Number.isInteger(count) || count <= 0 || count > 100 || count > total) {
      return res.status(400).json({ error: '红包个数需为 1-100 且不超过总鹏币' });
    }
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });
    // 红包税率 1%，与转账手续费一致：不足 1 鹏币按 1 鹏币收取，由发送者额外承担。
    const fee = Math.max(1, Math.ceil(total * 0.01));
    const totalDebit = total + fee;
    const me = await db.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId);
    if (!me || Number(me.coins) < totalDebit) return res.status(400).json({ error: `鹏币不足：红包 ${total} + 税费 ${fee}，共需 ${totalDebit} 鹏币` });
    let packetId = null;
    let messageId = null;
    let balance = 0;
    await db.transaction(async (tx) => {
      const debit = await tx.prepare(`UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?`).run(totalDebit, req.user.dbId, totalDebit);
      if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
      const p = await tx.prepare(
        `INSERT INTO red_packets (group_id, sender_uid, note, total, remaining, count, remaining_count)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`
      ).run(req.params.id, req.user.uid, note, total, total, count, count);
      packetId = p.lastInsertRowid;
      await tx.prepare(`INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason)
        VALUES (?, ?, ?, 'redpacket_tax', ?)`).run(req.user.uid, -fee,
          (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins,
          `群红包 1% 税费（红包金额 ${total} 鹏币）`);
      await tx.prepare(`INSERT INTO app_meta (key, value) VALUES ('redpacket_tax_coins', ?)
        ON CONFLICT (key) DO UPDATE SET value = (COALESCE(app_meta.value, '0')::bigint + EXCLUDED.value::bigint)::text`).run(String(fee));
      const m = await tx.prepare(
        `INSERT INTO group_messages (group_id, from_uid, content, share_type, share_id)
         VALUES (?, ?, ?, 'redpacket', ?) RETURNING id`
      ).run(req.params.id, req.user.uid, `[红包] ${note}`, packetId);
      messageId = m.lastInsertRowid;
      balance = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins;
    });
    res.json({ id: packetId, messageId, coins: balance });
  });

  router.post('/redpackets/:id/claim', auth, async (req, res) => {
    const packet = await db.prepare(`SELECT * FROM red_packets WHERE id = ?`).get(req.params.id);
    if (!packet) return res.status(404).json({ error: '红包不存在' });
    const member = await assertMember(packet.group_id, req.user.uid);
    if (!member) return res.status(403).json({ error: '你不在该群聊中' });
    const existing = await db.prepare(
      `SELECT amount FROM red_packet_claims WHERE packet_id = ? AND claimer_uid = ?`
    ).get(packet.id, req.user.uid);
    if (existing) {
      const coins = (await db.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins;
      return res.json({ ok: true, amount: existing.amount, already: true, coins });
    }
    if (Number(packet.remaining_count) <= 0 || Number(packet.remaining) <= 0) {
      return res.status(400).json({ error: '红包已被抢光' });
    }
    const remainingCount = Number(packet.remaining_count);
    const remaining = Number(packet.remaining);
    let amount = Math.floor(remaining / remainingCount);
    if (remainingCount > 1 && remaining > amount * remainingCount) {
      amount += Math.floor(Math.random() * (remaining - amount * remainingCount + 1));
    }
    amount = Math.max(1, Math.min(amount, remaining - (remainingCount - 1)));
    let coins = 0;
    await db.transaction(async (tx) => {
      await tx.prepare(
        `UPDATE red_packets SET remaining = remaining - ?, remaining_count = remaining_count - 1 WHERE id = ?`
      ).run(amount, packet.id);
      await tx.prepare(
        `INSERT INTO red_packet_claims (packet_id, claimer_uid, amount) VALUES (?, ?, ?) RETURNING id`
      ).run(packet.id, req.user.uid, amount);
      await tx.prepare(`UPDATE users SET coins = coins + ? WHERE id = ?`).run(amount, req.user.dbId);
      coins = (await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins;
    });
    const sender = await db.prepare(`SELECT id FROM users WHERE uid = ?`).get(packet.sender_uid);
    if (sender) await notify(sender.id, 'system', req.user.uid, null, `有人领取了你的红包（${amount} 鹏币）`);
    res.json({ ok: true, amount, already: false, coins });
  });

  router.get('/groups/:id/redpackets', auth, async (req, res) => {
    const packets = await db.prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM red_packet_claims c WHERE c.packet_id = p.id) AS claimed_count,
              (SELECT amount FROM red_packet_claims c WHERE c.packet_id = p.id AND c.claimer_uid = ?) AS my_amount
       FROM red_packets p WHERE p.group_id = ? ORDER BY p.id DESC LIMIT 30`
    ).all(req.user.uid, req.params.id);
    res.json(packets);
  });

  // ---------- 注销申请（智学网卷子图片 + 超管审批） ----------
  async function saveDeletionImages(files) {
    const urls = [];
    for (const f of files || []) {
      urls.push(await fileStorage.saveFile(
        f,
        `deletion/${Date.now()}-${Math.random().toString(16).slice(2, 8)}-${f.originalname}`
      ));
    }
    return urls;
  }

  router.post('/auth/account/request', auth, mediaUpload.array('images', 3), async (req, res) => {
    const files = req.files || [];
    if (files.length === 0) return res.status(400).json({ error: '请上传一张智学网卷子图片' });
    if (files.some((f) => !/^image\//.test(f.mimetype))) return res.status(400).json({ error: '只允许上传图片' });
    const note = String(req.body.note || '').slice(0, 500);
    const images = await saveDeletionImages(files);
    const pending = await db.prepare(
      `SELECT id FROM deletion_requests WHERE user_id = ? AND status = 'pending'`
    ).get(req.user.dbId);
    if (pending) {
      await db.prepare(`UPDATE deletion_requests SET images = ?, note = ? WHERE id = ?`)
        .run(JSON.stringify(images), note, pending.id);
      return res.json({ id: pending.id, updated: true });
    }
    const r = await db.prepare(
      `INSERT INTO deletion_requests (user_id, images, note) VALUES (?, ?, ?) RETURNING id`
    ).run(req.user.dbId, JSON.stringify(images), note);
    res.json({ id: r.lastInsertRowid });
  });

  router.get('/auth/account/request', auth, async (req, res) => {
    const rows = await db.prepare(
      `SELECT id, images, note, status, admin_note, created_at FROM deletion_requests
       WHERE user_id = ? ORDER BY id DESC LIMIT 5`
    ).all(req.user.dbId);
    rows.forEach((r) => { r.images = r.images ? JSON.parse(r.images) : []; });
    res.json(rows);
  });

  router.get('/admin/deletion-requests', superAuth, async (req, res) => {
    const status = String(req.query.status || 'pending');
    const where = status === 'all' ? '' : 'WHERE d.status = ?';
    const params = status === 'all' ? [] : [status];
    const rows = await db.prepare(
      `SELECT d.*, u.uid, u.username, u.nickname, u.avatar, u.real_name, u.class_name,
              u.grade, u.tag, u.reputation, u.banned
       FROM deletion_requests d JOIN users u ON u.id = d.user_id
       ${where} ORDER BY d.id DESC LIMIT 100`
    ).all(...params);
    rows.forEach((r) => { r.images = r.images ? JSON.parse(r.images) : []; });
    res.json(rows);
  });

  async function deleteUserAccount(userId, uid) {
    await db.transaction(async (tx) => {
      await tx.prepare(`DELETE FROM notifications WHERE user_id = ?`).run(userId);
      await tx.prepare(`DELETE FROM follows WHERE follower_id = ? OR following_id = ?`).run(userId, userId);
      await tx.prepare(`DELETE FROM friends WHERE requester_uid = ? OR addressee_uid = ?`).run(uid, uid);
      // 亲密关系：删 bond 会级联清掉双方的槽位，对方自动恢复为可绑定状态
      await tx.prepare(`DELETE FROM intimacy_bonds WHERE requester_uid = ? OR addressee_uid = ?`).run(uid, uid);
      await tx.prepare(`DELETE FROM intimacy_bond_members WHERE uid = ?`).run(uid);
      await tx.prepare(`DELETE FROM messages WHERE from_uid = ? OR to_uid = ?`).run(uid, uid);
      await tx.prepare(`DELETE FROM group_messages WHERE from_uid = ?`).run(uid);
      // 群主注销：优先把群主转给最早加入的成员，无其他成员则解散群聊
      const ownedGroups = await tx.prepare(
        `SELECT id FROM chat_groups WHERE owner_uid = ? AND is_all = FALSE`
      ).all(uid);
      for (const g of ownedGroups) {
        const heir = await tx.prepare(
          `SELECT user_uid FROM chat_group_members WHERE group_id = ? AND user_uid <> ? ORDER BY id ASC LIMIT 1`
        ).get(g.id, uid);
        if (heir) {
          await tx.prepare(`UPDATE chat_groups SET owner_uid = ? WHERE id = ?`).run(heir.user_uid, g.id);
          await tx.prepare(`UPDATE chat_group_members SET role = 'owner' WHERE group_id = ? AND user_uid = ?`).run(g.id, heir.user_uid);
        } else {
          await tx.prepare(`DELETE FROM chat_groups WHERE id = ?`).run(g.id);
        }
      }
      await tx.prepare(`DELETE FROM chat_group_members WHERE user_uid = ?`).run(uid);
      await tx.prepare(`DELETE FROM chat_group_join_requests WHERE user_uid = ?`).run(uid);
      await tx.prepare(`DELETE FROM coin_transfers WHERE from_uid = ? OR to_uid = ?`).run(uid, uid);
      await tx.prepare(`DELETE FROM reports WHERE user_id = ?`).run(userId);
      await tx.prepare(`DELETE FROM users WHERE id = ?`).run(userId);
    });
  }

  router.put('/admin/deletion-requests/:id', superAuth, async (req, res) => {
    const status = String(req.body.status || '');
    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ error: '无效的注销处理状态' });
    }
    const note = String(req.body.admin_note || '').slice(0, 500);
    const request = await db.prepare(
      `SELECT d.*, u.uid, u.id AS user_id, u.supabase_uid, u.email
       FROM deletion_requests d JOIN users u ON u.id = d.user_id WHERE d.id = ?`
    ).get(req.params.id);
    if (!request) return res.status(404).json({ error: '注销申请不存在' });

    if (status === 'approved') {
      // 先同步删除 Supabase Auth 账号，失败则不删除本地账号，避免产生可登录的孤儿账号
      if (sbAuth && typeof sbAuth.adminDeleteUser === 'function' && sbAuth.isEnabled()) {
        try {
          await sbAuth.adminDeleteUser({ id: request.supabase_uid, email: request.email });
        } catch (e) {
          console.error('[deletion] Supabase 用户删除失败:', e.message);
          return res.status(502).json({ error: `Supabase 账号删除失败，请稍后重试：${e.message}` });
        }
      }
      await db.prepare(
        `UPDATE deletion_requests SET status = ?, admin_note = ? WHERE id = ?`
      ).run(status, note, req.params.id);
      await deleteUserAccount(request.user_id, request.uid);
      await logAdminAction(req, 'approve_account_deletion', 'user', request.uid, note,
        '已删除本地账号、关联数据及 Supabase 账号');
      return res.json({ ok: true, deleted: true });
    }

    await db.prepare(
      `UPDATE deletion_requests SET status = ?, admin_note = ? WHERE id = ?`
    ).run(status, note, req.params.id);
    if (status === 'rejected') {
      await notify(request.user_id, 'system', 'system', null,
        `你的注销申请未通过${note ? `，理由：${note}` : ''}`);
    }
    await logAdminAction(req, `account_deletion_${status}`, 'user', request.uid, note, '');
    res.json({ ok: true, deleted: false });
  });

  // ---------- 超级管理员：修改 16 位数字 UID ----------
  // 这些列保存运行时文本 UID，必须和 users.uid 同事务更新；表名和列名只允许来自此常量。
  const UID_REFERENCES = [
    ['reports', 'reported_uid'],
    ['blocks', 'blocker_uid'],
    ['blocks', 'blocked_uid'],
    ['notifications', 'from_user'],
    ['friends', 'requester_uid'],
    ['friends', 'addressee_uid'],
    ['intimacy_bonds', 'requester_uid'],
    ['intimacy_bonds', 'addressee_uid'],
    ['intimacy_bond_members', 'uid'],
    ['messages', 'from_uid'],
    ['messages', 'to_uid'],
    ['coin_logs', 'user_uid'],
    ['coin_logs', 'peer_uid'],
    ['coin_transfers', 'from_uid'],
    ['coin_transfers', 'to_uid'],
    ['chat_groups', 'owner_uid'],
    ['chat_group_members', 'user_uid'],
    ['group_messages', 'from_uid'],
    ['red_packets', 'sender_uid'],
    ['red_packet_claims', 'claimer_uid'],
    ['post_views', 'viewer_uid'],
  ];
  const PROFILE_SHARE_REFERENCES = [
    ['messages', 'share_id'],
    ['group_messages', 'share_id'],
  ];

  router.put('/admin/users/:uid/uid', superAuth, async (req, res) => {
    const newUid = req.body && typeof req.body.newUid === 'string' ? req.body.newUid.trim() : '';
    const reason = String((req.body && req.body.reason) || '').trim();
    if (!/^[A-Za-z0-9]{6,20}$/.test(newUid)) return res.status(400).json({ error: '新 UID 需为 6-20 位字母或数字' });
    if (!reason) return res.status(400).json({ error: '请填写修改理由' });
    if (reason.length > 200) return res.status(400).json({ error: '修改理由最多 200 字' });
    if (newUid === req.params.uid) return res.status(400).json({ error: '新 UID 与当前 UID 相同' });

    try {
      const result = await db.transaction(async (tx) => {
        const user = await tx.prepare(`SELECT id, uid FROM users WHERE uid = ? FOR UPDATE`).get(req.params.uid);
        if (!user) {
          const err = new Error('用户不存在');
          err.status = 404;
          throw err;
        }
        const reserved = await tx.prepare(`SELECT user_id FROM user_uid_history WHERE uid = ?`).get(newUid);
        if (reserved) {
          const err = new Error('该 UID 已被使用或已被历史账号占用');
          err.status = 409;
          throw err;
        }
        // 防止新 UID 与未关联现有账号的历史业务数据串联。
        for (const [table, column] of UID_REFERENCES) {
          const conflict = await tx.prepare(`SELECT 1 AS found FROM ${table} WHERE ${column} = ? LIMIT 1`).get(newUid);
          if (conflict) {
            const err = new Error('该 UID 已存在于业务记录中，不能分配');
            err.status = 409;
            throw err;
          }
        }

        await tx.prepare(`INSERT INTO user_uid_history (uid, user_id) VALUES (?, ?) ON CONFLICT (uid) DO NOTHING`)
          .run(user.uid, user.id);
        await tx.prepare(`INSERT INTO user_uid_history (uid, user_id) VALUES (?, ?)`).run(newUid, user.id);
        await tx.prepare(`UPDATE users SET uid = ? WHERE id = ?`).run(newUid, user.id);
        for (const [table, column] of UID_REFERENCES) {
          await tx.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(newUid, user.uid);
        }
        // pair_key 是双方 UID 的排序拼接，改 UID 后需同步重算，否则同一对人能重复建关系
        await tx.prepare(
          `UPDATE intimacy_bonds SET pair_key = CASE
             WHEN requester_uid < addressee_uid THEN requester_uid || '|' || addressee_uid
             ELSE addressee_uid || '|' || requester_uid END
           WHERE requester_uid = ? OR addressee_uid = ?`
        ).run(newUid, newUid);
        for (const [table, column] of PROFILE_SHARE_REFERENCES) {
          await tx.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ? AND share_type = 'profile'`)
            .run(newUid, user.uid);
        }

        await tx.prepare(
          `INSERT INTO notifications (user_id, type, from_user, post_id, content) VALUES (?, 'system', 'system', NULL, ?)`
        ).run(user.id, `超级管理员已将你的 UID 从 ${user.uid} 修改为 ${newUid}，理由：${reason}`);
        const adminName = req.adminUser ? (req.adminUser.nickname || req.adminUser.uid) : '超级管理员';
        await tx.prepare(
          `INSERT INTO admin_logs (admin_role, admin_name, action, target_type, target_id, reason, detail)
           VALUES (?, ?, 'change_uid', 'user', ?, ?, ?)`
        ).run(req.adminRole || 'super', adminName, newUid, reason, `${user.uid} → ${newUid}；内部用户 ID：${user.id}`);
        return { oldUid: user.uid, uid: newUid };
      });
      res.json({ ok: true, ...result });
    } catch (e) {
      const status = e.status || (e.code === '23505' ? 409 : 500);
      res.status(status).json({ error: status === 500 ? `修改 UID 失败：${e.message}` : e.message });
    }
  });

  // ---------- 超级管理员：修改用户名 ----------
  router.put('/admin/users/:uid/username', superAuth, async (req, res) => {
    const reason = String((req.body && req.body.reason) || '').trim();
    if (!reason) return res.status(400).json({ error: '请填写修改理由' });
    const username = String(req.body.username || '').trim();
    if (username.length < 3 || username.length > 20) {
      return res.status(400).json({ error: '用户名需 3-20 位' });
    }
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]+$/.test(username)) {
      return res.status(400).json({ error: '用户名只能包含中英文、数字和下划线' });
    }
    const user = await db.prepare(`SELECT id, uid, username FROM users WHERE uid = ?`).get(req.params.uid);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const exists = await db.prepare(`SELECT id FROM users WHERE username = ? AND id <> ?`).get(username, user.id);
    if (exists) return res.status(400).json({ error: '该用户名已被占用' });
    await db.prepare(`UPDATE users SET username = ? WHERE id = ?`).run(username, user.id);
    await notify(user.id, 'system', 'system', null,
      `超级管理员已将你的用户名修改为 @${username}（原用户名：@${user.username}），理由：${reason}`);
    await logAdminAction(req, 'change_username', 'user', user.uid, reason, `${user.username} → ${username}`);
    res.json({ ok: true, username });
  });

  // ---------- 超级管理员：自定义标签与颜色 ----------
  router.put('/admin/users/:uid/tags', superAuth, async (req, res) => {
    const reason = String((req.body && req.body.reason) || '').trim();
    if (!reason) return res.status(400).json({ error: '请填写修改理由' });
    const user = await db.prepare(`SELECT id, uid, nickname, custom_tag, tag_color FROM users WHERE uid = ?`).get(req.params.uid);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const customTag = req.body.custom_tag === undefined ? user.custom_tag : String(req.body.custom_tag || '').slice(0, 12);
    if (req.body.tag_color !== undefined && req.body.tag_color !== '' && !/^#[0-9a-fA-F]{6}$/.test(String(req.body.tag_color))) {
      return res.status(400).json({ error: '标签颜色需为 #RRGGBB 格式' });
    }
    const tagColor = req.body.tag_color === undefined
      ? user.tag_color
      : (req.body.tag_color === '' ? null : String(req.body.tag_color));
    await db.prepare(`UPDATE users SET custom_tag = ?, tag_color = ? WHERE id = ?`)
      .run(customTag || null, tagColor || null, user.id);
    await notify(user.id, 'system', 'system', null,
      `超级管理员为你设置了新标签${customTag ? `：${customTag}` : '（已清除）'}，理由：${reason}`);
    await logAdminAction(req, 'set_user_tag', 'user', user.uid, reason, customTag || '');
    res.json({ ok: true, custom_tag: customTag || null, tag_color: tagColor || null });
  });

  // ---------- 超管查看帖子访问数据 ----------
  router.get('/admin/posts/:id/analytics', superAuth, async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: '帖子不存在' });
    const post = await db.prepare(`SELECT id, content, category, likes, views, user_id FROM posts WHERE id = ?`).get(req.params.id);
    if (!post) return res.status(404).json({ error: '帖子不存在' });
    const viewers = await db.prepare(
      `SELECT v.viewer_uid AS uid, v.view_count, v.last_viewed_at,
              u.username, u.nickname, u.avatar
       FROM post_views v LEFT JOIN users u ON u.uid = v.viewer_uid
       WHERE v.post_id = ? ORDER BY v.view_count DESC`
    ).all(req.params.id);
    const likes = await db.prepare(
      `SELECT u.uid, u.username, u.nickname, u.avatar, l.created_at
       FROM likes l LEFT JOIN users u ON u.id = l.user_id
       WHERE l.post_id = ? ORDER BY l.id DESC`
    ).all(req.params.id);
    const favorites = await db.prepare(
      `SELECT u.uid, u.username, u.nickname, u.avatar, f.created_at
       FROM favorites f LEFT JOIN users u ON u.id = f.user_id
       WHERE f.post_id = ? ORDER BY f.id DESC`
    ).all(req.params.id);
    const commenters = await db.prepare(
      `SELECT u.uid, u.username, u.nickname, u.avatar, COUNT(*) AS count, MAX(c.created_at) AS last_at
       FROM comments c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.post_id = ? GROUP BY u.uid, u.username, u.nickname, u.avatar
       ORDER BY count DESC`
    ).all(req.params.id);
    res.json({
      post,
      viewers,
      likes,
      favorites,
      commenters,
      summary: {
        view_users: viewers.length,
        view_times: viewers.reduce((s, v) => s + Number(v.view_count || 0), 0),
        likes: likes.length,
        favorites: favorites.length,
        commenters: commenters.length,
      },
    });
  });

  // ---------- 管理操作记录 ----------
  router.get('/admin/logs', adminAuth, async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const list = await db.prepare(
      `SELECT id, admin_role, admin_name, action, target_type, target_id, reason, detail, created_at
       FROM admin_logs ORDER BY id DESC LIMIT ?`
    ).all(limit);
    res.json(list);
  });

  // ---------- 我的帖子（含被拒绝的审核理由） ----------
  router.get('/my/posts', auth, async (req, res) => {
    const list = await db.prepare(
      `SELECT p.id, p.category, p.content, p.media, p.images, p.tags, p.status, p.review_note,
              p.likes, p.views, p.created_at, p.is_anonymous
       FROM posts p WHERE p.user_id = ? ORDER BY p.id DESC LIMIT 100`
    ).all(req.user.dbId);
    list.forEach((p) => {
      p.media = parseMedia(p.media);
      try { p.images = p.images ? JSON.parse(p.images) : []; } catch { p.images = []; }
      try { p.tags = p.tags ? JSON.parse(p.tags) : []; } catch { p.tags = []; }
    });
    res.json(list);
  });

  router.get('/admin/activities/:id/signups', superAuth, async (req,res) => {
    const post = await db.prepare(`SELECT id,category,activity_signup_required FROM posts WHERE id=?`).get(req.params.id);
    if (!post || post.category !== '活动' || !post.activity_signup_required) return res.status(404).json({error:'活动或报名记录不存在'});
    const rows = await db.prepare(`SELECT s.id,s.created_at,s.files,u.uid,u.nickname,u.username FROM activity_signups s JOIN users u ON u.id=s.user_id WHERE s.post_id=? ORDER BY s.id DESC`).all(post.id);
    rows.forEach(r => { try { r.files = JSON.parse(r.files || '[]'); } catch { r.files=[]; } });
    res.json(rows);
  });

  // ---------- 超级管理员发布校园活动 ----------
  // 直接建立已审核的「活动」帖子，复用现有活动报名机制。
  router.post('/admin/activities', superAuth, async (req, res) => {
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const location = String(req.body.location || '').trim().slice(0, 120);
    const startAt = String(req.body.startAt || '').trim();
    const signupRequired = req.body.signupRequired === true || req.body.signupRequired === 'true' || req.body.signupRequired === 1;
    const signupDeadline = signupRequired ? String(req.body.signupDeadline || '').trim() : null;
    const signupRequirements = signupRequired && Array.isArray(req.body.signupRequirements) ? req.body.signupRequirements.map(v => String(v || '').trim()).filter(Boolean).slice(0, 10) : [];
    if (!title) return res.status(400).json({ error: '请填写活动标题' });
    if (title.length > 100) return res.status(400).json({ error: '活动标题不能超过100字' });
    if (!description) return res.status(400).json({ error: '请填写活动介绍' });
    const category = await db.prepare(`SELECT name FROM categories WHERE name = '活动' AND is_activity = TRUE LIMIT 1`).get();
    if (!category) return res.status(409).json({ error: '「活动」板块未启用，请先在板块管理中启用活动板块' });
    if (signupRequired && (!signupDeadline || Number.isNaN(Date.parse(signupDeadline)))) {
      return res.status(400).json({ error: '请填写有效的报名截止时间' });
    }
    const image = String(req.body.image || '').trim();
    if (image && (!image.startsWith('/uploads/') && !/^https:\/\//i.test(image))) return res.status(400).json({ error: '活动图片地址无效' });
    const content = [`🎉 ${title}`, startAt ? `活动时间：${startAt.replace('T', ' ')}` : '', location ? `活动地点：${location}` : '', '', description].filter((line, i, arr) => line !== '' || (i > 0 && arr[i - 1] !== '')).join('\n').trim();
    if (content.length > 3000) return res.status(400).json({ error: '活动介绍及附加信息总长度不能超过3000字' });
    // 管理员密码登录可能没有绑定普通用户记录；此时以系统身份发布，不伪造用户身份。
    const adminUser = req.adminUser || await db.prepare(`SELECT id, nickname FROM users WHERE role = 'super' ORDER BY id LIMIT 1`).get();
    const publisherId = adminUser ? (adminUser.id || adminUser.dbId || null) : null;
    const publisherName = adminUser && adminUser.nickname ? adminUser.nickname : '超级管理员';
    const result = await db.prepare(
      `INSERT INTO posts
        (user_id, category, content, tags, nickname, images, media, quote_post_id,
         activity_signup_required, activity_signup_deadline, activity_signup_requirements,
         is_anonymous, status, is_staff, staff_role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).run(publisherId, category.name, content, '[]', publisherName, JSON.stringify(image ? [image] : []), '[]', null, signupRequired, signupDeadline, JSON.stringify(signupRequirements), false, 'approved', true, 'super');
    await logAdminAction(req, 'publish_activity', 'post', result.lastInsertRowid, title, JSON.stringify({
      start_at: startAt, location, image: image || null, signup_required: signupRequired, signup_deadline: signupDeadline,
    }));
    res.json({ ok: true, id: result.lastInsertRowid, category: category.name, status: 'approved' });
  });


  router.get('/admin/moderation-settings', superAuth, async (req,res) => {
    const rows=await db.prepare(`SELECT key,value FROM app_meta WHERE key IN ('force_delete_penalty_enabled','force_delete_penalty_points')`).all();
    const v=Object.fromEntries(rows.map(r=>[r.key,r.value]));
    res.json({enabled:v.force_delete_penalty_enabled!=='false',points:Math.max(0,Number(v.force_delete_penalty_points??10)||0)});
  });
  router.put('/admin/moderation-settings', superAuth, async (req,res) => {
    const enabled=req.body.enabled===true; const points=Math.max(0,Math.min(100,Math.floor(Number(req.body.points)||0)));
    await db.prepare(`INSERT INTO app_meta(key,value) VALUES('force_delete_penalty_enabled',?) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`).run(String(enabled));
    await db.prepare(`INSERT INTO app_meta(key,value) VALUES('force_delete_penalty_points',?) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`).run(String(points));
    await logAdminAction(req,'update_moderation_settings','settings','force_delete','',JSON.stringify({enabled,points}));
    res.json({enabled,points});
  });
  router.get('/admin/announcements', superAuth, async (req,res) => res.json(await db.prepare(`SELECT * FROM announcements ORDER BY id DESC LIMIT 100`).all()));
  router.post('/admin/announcements', superAuth, async (req,res) => {
    const title=String(req.body.title||'').trim().slice(0,100); const content=String(req.body.content||'').trim().slice(0,3000); const image=req.body.image?String(req.body.image).trim():null;
    if(!title||!content)return res.status(400).json({error:'公告标题和内容不能为空'});
    if(image&&!image.startsWith('/uploads/')&&!/^https:\/\//i.test(image))return res.status(400).json({error:'公告图片地址无效'});
    const r=await db.prepare(`INSERT INTO announcements(title,content,image) VALUES(?,?,?) RETURNING id`).run(title,content,image);
    await logAdminAction(req,'publish_announcement','announcement',r.lastInsertRowid,title,'');
    res.json({ok:true,id:r.lastInsertRowid});
  });
  router.put('/admin/announcements/:id', superAuth, async (req,res) => { await db.prepare(`UPDATE announcements SET active=? WHERE id=?`).run(req.body.active===true,req.params.id);res.json({ok:true}); });
  router.delete('/admin/announcements/:id', superAuth, async (req,res) => { await db.prepare(`DELETE FROM announcements WHERE id=?`).run(req.params.id);res.json({ok:true}); });

  // ---------- 板块管理（超级管理员） ----------
  router.get('/admin/categories', superAuth, async (req, res) => {
    const list = await db.prepare(
      `SELECT c.id, c.name, c.icon, c.sort_order, c.is_activity, c.created_at,
              (SELECT COUNT(*) FROM posts p WHERE p.category = c.name) AS post_count
       FROM categories c ORDER BY c.sort_order, c.id`
    ).all();
    res.json(list);
  });

  router.post('/admin/categories', superAuth, async (req, res) => {
    const name = String(req.body.name || '').trim();
    const icon = String(req.body.icon || '📝').slice(0, 4) || '📝';
    const sortOrder = Number(req.body.sort_order) || 0;
    const isActivity = req.body.is_activity === true || req.body.is_activity === 'true' || req.body.is_activity === 1;
    if (name.length < 1 || name.length > 12) return res.status(400).json({ error: '板块名称需 1-12 个字符' });
    const exists = await db.prepare(`SELECT id FROM categories WHERE name = ?`).get(name);
    if (exists) return res.status(400).json({ error: '板块已存在' });
    // 允许重新创建此前被删除的默认板块
    await db.prepare(`DELETE FROM categories_dismissed WHERE name = ?`).run(name);
    const r = await db.prepare(
      `INSERT INTO categories (name, icon, sort_order, is_activity) VALUES (?, ?, ?, ?) RETURNING id`
    ).run(name, icon, sortOrder, isActivity);
    await logAdminAction(req, 'create_category', 'category', r.lastInsertRowid, name, '');
    res.json({ id: r.lastInsertRowid });
  });

  router.put('/admin/categories/:id', superAuth, async (req, res) => {
    const cat = await db.prepare(`SELECT id, name FROM categories WHERE id = ?`).get(req.params.id);
    if (!cat) return res.status(404).json({ error: '板块不存在' });
    const name = req.body.name === undefined ? cat.name : String(req.body.name || '').trim();
    if (name.length < 1 || name.length > 12) return res.status(400).json({ error: '板块名称需 1-12 个字符' });
    if (name !== cat.name) {
      const exists = await db.prepare(`SELECT id FROM categories WHERE name = ? AND id <> ?`).get(name, cat.id);
      if (exists) return res.status(400).json({ error: '板块名称已存在' });
    }
    const sets = [];
    const params = [];
    if (req.body.name !== undefined && name !== cat.name) {
      sets.push('name = ?');
      params.push(name);
    }
    if (req.body.icon !== undefined) { sets.push('icon = ?'); params.push(String(req.body.icon || '📝').slice(0, 4) || '📝'); }
    if (req.body.sort_order !== undefined) { sets.push('sort_order = ?'); params.push(Number(req.body.sort_order) || 0); }
    if (req.body.is_activity !== undefined) {
      sets.push('is_activity = ?');
      params.push(req.body.is_activity === true || req.body.is_activity === 'true' || req.body.is_activity === 1);
    }
    if (sets.length === 0) return res.json({ ok: true });
    params.push(cat.id);
    await db.prepare(`UPDATE categories SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    if (name !== cat.name) {
      await db.prepare(`UPDATE posts SET category = ? WHERE category = ?`).run(name, cat.name);
    }
    await logAdminAction(req, 'update_category', 'category', cat.id, cat.name, name);
    res.json({ ok: true });
  });

  router.delete('/admin/categories/:id', superAuth, async (req, res) => {
    const cat = await db.prepare(`SELECT id, name FROM categories WHERE id = ?`).get(req.params.id);
    if (!cat) return res.status(404).json({ error: '板块不存在' });
    const fallback = await db.prepare(
      `SELECT name FROM categories WHERE id <> ? ORDER BY sort_order, id LIMIT 1`
    ).get(cat.id);
    if (!fallback) return res.status(400).json({ error: '至少需要保留一个板块' });
    await db.prepare(`UPDATE posts SET category = ? WHERE category = ?`).run(fallback.name, cat.name);
    await db.prepare(`DELETE FROM categories WHERE id = ?`).run(cat.id);
    await db.prepare(`INSERT INTO categories_dismissed (name) VALUES (?) ON CONFLICT DO NOTHING`).run(cat.name);
    await logAdminAction(req, 'delete_category', 'category', cat.id, cat.name, `帖子已迁移至「${fallback.name}」`);
    res.json({ ok: true, moved_to: fallback.name });
  });


  // ---------- 亲密关系商店：火花道具、关系改名、礼物 ----------
  const INTIMACY_SHOP_ITEMS = {
    spark_revive: { name: '火花重燃卡', price: 100 },
    spark_freeze: { name: '火花冻结卡', price: 50 },
  };
  const INTIMACY_GIFTS = {
    rose: { name: '玫瑰花', emoji: '🌹', price: 5, points: 5 },
    bouquet: { name: '花束', emoji: '💐', price: 20, points: 22 },
    cake: { name: '小蛋糕', emoji: '🍰', price: 10, points: 10 },
    teddy: { name: '泰迪熊', emoji: '🧸', price: 30, points: 35 },
    gem: { name: '星光宝石', emoji: '💎', price: 50, points: 60 },
    crown: { name: '永恒皇冠', emoji: '👑', price: 100, points: 130 },
    heart: { name: '专属爱心', emoji: '❤️', price: 200, points: 280 },
  };
  const intimacyBondForUser = async (uid, bondId, tx = db) => tx.prepare(
    `SELECT b.*, CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END AS peer_uid,
            u.id AS peer_db_id, u.nickname AS peer_nickname
     FROM intimacy_bonds b
     JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
     WHERE b.id = ? AND (b.requester_uid = ? OR b.addressee_uid = ?) AND b.status = 'accepted'`
  ).get(uid, uid, Number(bondId), uid, uid);

  router.get('/intimacy/shop', auth, async (req, res) => {
    const uid = req.user.uid;
    await db.prepare(
      `INSERT INTO intimacy_bond_state (bond_id)
       SELECT id FROM intimacy_bonds
       WHERE status = 'accepted' AND (requester_uid = ? OR addressee_uid = ?)
       ON CONFLICT (bond_id) DO NOTHING`
    ).run(uid, uid);
    await db.prepare(
      `UPDATE intimacy_bond_state
       SET streak_lost_at = COALESCE(streak_lost_at, NOW())
       WHERE bond_id IN (
         SELECT id FROM intimacy_bonds WHERE status = 'accepted' AND (requester_uid = ? OR addressee_uid = ?)
       )
       AND streak_days > 0 AND last_interaction_date < (NOW() AT TIME ZONE 'Asia/Shanghai')::date - 1
       AND (freeze_until IS NULL OR freeze_until <= NOW()) AND streak_lost_at IS NULL`
    ).run(uid, uid);
    const [bonds, inventory, history] = await Promise.all([
      db.prepare(
        `SELECT b.id AS bond_id, b.relation_type, b.requester_uid, b.addressee_uid,
                CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END AS peer_uid,
                u.nickname AS peer_nickname, s.intimacy_points, s.streak_days,
                s.last_interaction_date, s.streak_lost_at, s.last_revived_at, s.freeze_until
         FROM intimacy_bonds b
         JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
         LEFT JOIN intimacy_bond_state s ON s.bond_id = b.id
         WHERE b.status = 'accepted' AND (b.requester_uid = ? OR b.addressee_uid = ?)
         ORDER BY b.id DESC`
      ).all(uid, uid, uid, uid),
      db.prepare(`SELECT item_key, quantity FROM intimacy_inventory WHERE uid = ? ORDER BY item_key`).all(uid),
      db.prepare(
        `SELECT l.id, l.action, l.item_key, l.quantity, l.coins_delta, l.points_delta,
                l.peer_uid, l.details, l.created_at
         FROM intimacy_item_logs l WHERE l.uid = ? ORDER BY l.id DESC LIMIT 40`
      ).all(uid),
    ]);
    res.json({
      items: Object.entries(INTIMACY_SHOP_ITEMS).map(([key, value]) => ({ key, ...value })),
      gifts: Object.entries(INTIMACY_GIFTS).map(([key, value]) => ({ key, ...value })),
      bonds, inventory, history,
    });
  });

  router.post('/intimacy/items/buy', auth, async (req, res) => {
    const itemKey = String(req.body.itemKey || '');
    const item = INTIMACY_SHOP_ITEMS[itemKey];
    if (!item) return res.status(400).json({ error: '道具不存在' });
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });
    let balance = 0;
    try {
      await db.transaction(async (tx) => {
        const debit = await tx.prepare(
          `UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?`
        ).run(item.price, req.user.dbId, item.price);
        if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
        await tx.prepare(
          `INSERT INTO intimacy_inventory (uid, item_key, quantity) VALUES (?, ?, 1)
           ON CONFLICT (uid, item_key) DO UPDATE SET quantity = intimacy_inventory.quantity + 1`
        ).run(req.user.uid, itemKey);
        balance = Number((await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins);
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason)
           VALUES (?, ?, ?, 'intimacy_item_buy', ?)`
        ).run(req.user.uid, -item.price, balance, `购买亲密关系道具：${item.name}`);
        await tx.prepare(
          `INSERT INTO intimacy_item_logs (uid, item_key, action, quantity, coins_delta, details)
           VALUES (?, ?, 'buy', 1, ?, ?)`
        ).run(req.user.uid, itemKey, -item.price, item.name);
      });
    } catch (e) {
      if (e.message === 'INSUFFICIENT_COINS') return res.status(400).json({ error: '余额不足，无法购买该道具' });
      throw e;
    }
    res.json({ ok: true, coins: balance, itemKey, quantity: 1 });
  });

  router.post('/intimacy/items/use', auth, async (req, res) => {
    const itemKey = String(req.body.itemKey || '');
    const bondId = Number(req.body.bondId);
    if (!INTIMACY_SHOP_ITEMS[itemKey]) return res.status(400).json({ error: '道具不存在' });
    const bond = await intimacyBondForUser(req.user.uid, bondId);
    if (!bond) return res.status(404).json({ error: '请先选择已建立的亲密关系' });
    let result;
    try {
      result = await db.transaction(async (tx) => {
        const state = await tx.prepare(`SELECT * FROM intimacy_bond_state WHERE bond_id = ? FOR UPDATE`).get(bondId);
        if (!state) throw new Error('STATE_MISSING');
        if (itemKey === 'spark_revive') {
          if (!state.streak_lost_at) throw new Error('STREAK_NOT_LOST');
          const lostAt = new Date(state.streak_lost_at).getTime();
          if (!Number.isFinite(lostAt) || Date.now() - lostAt > 14 * 24 * 60 * 60 * 1000) throw new Error('REVIVE_EXPIRED');
          if (state.last_revived_at && new Date(state.last_revived_at).getTime() >= lostAt) throw new Error('REVIVE_COOLDOWN');
        } else {
          if (!state.streak_days || state.streak_lost_at) throw new Error('NO_ACTIVE_STREAK');
          if (state.freeze_until && new Date(state.freeze_until).getTime() > Date.now()) throw new Error('ALREADY_FROZEN');
        }
        const consume = await tx.prepare(
          `UPDATE intimacy_inventory SET quantity = quantity - 1
           WHERE uid = ? AND item_key = ? AND quantity > 0`
        ).run(req.user.uid, itemKey);
        if (!consume.changes) throw new Error('NO_ITEM');
        if (itemKey === 'spark_revive') {
          await tx.prepare(
            `UPDATE intimacy_bond_state SET streak_days = GREATEST(streak_days, 1),
               last_interaction_date = CURRENT_DATE, streak_lost_at = NULL,
               last_revived_at = NOW(), freeze_until = NULL WHERE bond_id = ?`
          ).run(bondId);
        } else {
          await tx.prepare(
            `UPDATE intimacy_bond_state SET freeze_until = NOW() + INTERVAL '24 hours' WHERE bond_id = ?`
          ).run(bondId);
        }
        await tx.prepare(
          `INSERT INTO intimacy_item_logs (uid, bond_id, item_key, action, quantity, peer_uid, details)
           VALUES (?, ?, ?, 'use', 1, ?, ?)`
        ).run(req.user.uid, bondId, itemKey, bond.peer_uid,
          itemKey === 'spark_revive' ? '恢复最近14天内中断的火花' : '冻结火花24小时');
        return { ok: true, itemKey, freezeHours: itemKey === 'spark_freeze' ? 24 : 0 };
      });
    } catch (e) {
      const messages = {
        STATE_MISSING: '亲密关系状态暂不可用，请刷新重试',
        STREAK_NOT_LOST: '当前火花尚未中断，无需使用重燃卡',
        REVIVE_EXPIRED: '火花中断已超过14天，无法重燃',
        REVIVE_COOLDOWN: '本次火花中断已经重燃过，不能连续重燃',
        NO_ACTIVE_STREAK: '当前没有可冻结的连续火花',
        ALREADY_FROZEN: '火花已经处于冻结状态',
        NO_ITEM: '背包中没有该道具',
      };
      if (messages[e.message]) return res.status(400).json({ error: messages[e.message] });
      throw e;
    }
    res.json(result);
  });

  router.post('/intimacy/:bondId/rename', auth, async (req, res) => {
    const bondId = Number(req.params.bondId);
    const relationName = String(req.body.relationName || '').trim().slice(0, 24);
    if (!relationName) return res.status(400).json({ error: '请输入新的亲密关系名称' });
    const bond = await intimacyBondForUser(req.user.uid, bondId);
    if (!bond) return res.status(404).json({ error: '亲密关系不存在或已解除' });
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });
    let balance = 0;
    try {
      await db.transaction(async (tx) => {
        const debit = await tx.prepare(`UPDATE users SET coins = coins - 20 WHERE id = ? AND coins >= 20`).run(req.user.dbId);
        if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
        await tx.prepare(`UPDATE intimacy_bonds SET relation_type = ? WHERE id = ? AND status = 'accepted'`).run(relationName, bondId);
        balance = Number((await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins);
        await tx.prepare(
          `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
           VALUES (?, -20, ?, 'intimacy_rename', ?, ?)`
        ).run(req.user.uid, balance, `修改亲密关系名称为「${relationName}」`, bond.peer_uid);
        await tx.prepare(
          `INSERT INTO intimacy_item_logs (uid, bond_id, item_key, action, quantity, coins_delta, peer_uid, details)
           VALUES (?, ?, 'relation_name', 'rename', 1, -20, ?, ?)`
        ).run(req.user.uid, bondId, bond.peer_uid, relationName);
      });
    } catch (e) {
      if (e.message === 'INSUFFICIENT_COINS') return res.status(400).json({ error: '余额不足，修改关系名称需要20币' });
      throw e;
    }
    await notify(bond.peer_db_id, 'system', req.user.uid, null, `亲密关系名称已修改为「${relationName}」`);
    res.json({ ok: true, relation_type: relationName, coins: balance });
  });

  router.post('/intimacy/gift', auth, async (req, res) => {
    const bondId = Number(req.body.bondId);
    const giftKey = String(req.body.giftKey || '');
    const gift = INTIMACY_GIFTS[giftKey];
    if (!gift) return res.status(400).json({ error: '礼物不存在' });
    const bond = await intimacyBondForUser(req.user.uid, bondId);
    if (!bond) return res.status(404).json({ error: '请先选择已建立的亲密关系' });
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({ error: pay.error, code: pay.code });
    let balance = 0;
    await db.transaction(async (tx) => {
      const debit = await tx.prepare(
        `UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?`
      ).run(gift.price, req.user.dbId, gift.price);
      if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
      await tx.prepare(
        `INSERT INTO intimacy_bond_state (bond_id) VALUES (?) ON CONFLICT (bond_id) DO NOTHING`
      ).run(bondId);
      await tx.prepare(
        `UPDATE intimacy_bond_state SET intimacy_points = intimacy_points + ? WHERE bond_id = ?`
      ).run(gift.points, bondId);
      await tx.prepare(
        `INSERT INTO intimacy_gifts (bond_id, sender_uid, receiver_uid, gift_key, gift_name, emoji, price, points)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(bondId, req.user.uid, bond.peer_uid, giftKey, gift.name, gift.emoji, gift.price, gift.points);
      balance = Number((await tx.prepare(`SELECT coins FROM users WHERE id = ?`).get(req.user.dbId)).coins);
      await tx.prepare(
        `INSERT INTO coin_logs (user_uid, delta, balance_after, type, reason, peer_uid)
         VALUES (?, ?, ?, 'intimacy_gift', ?, ?)`
      ).run(req.user.uid, -gift.price, balance, `赠送亲密礼物：${gift.name}`, bond.peer_uid);
      await tx.prepare(
        `INSERT INTO intimacy_item_logs (uid, bond_id, item_key, action, quantity, coins_delta, points_delta, peer_uid, details)
         VALUES (?, ?, ?, 'gift', 1, ?, ?, ?, ?)`
      ).run(req.user.uid, bondId, giftKey, -gift.price, gift.points, bond.peer_uid, gift.name);
      await tx.prepare(
        `INSERT INTO intimacy_item_logs (uid, bond_id, item_key, action, quantity, points_delta, peer_uid, details)
         VALUES (?, ?, ?, 'gift_received', 1, ?, ?, ?)`
      ).run(bond.peer_uid, bondId, giftKey, gift.points, req.user.uid, gift.name);
    }).catch((e) => { throw e; });
    await notify(bond.peer_db_id, 'system', req.user.uid, null,
      `收到亲密好友赠送的${gift.emoji}${gift.name}，亲密度 +${gift.points}`);
    res.json({ ok: true, coins: balance, gift, pointsAdded: gift.points });
  });

  router.get('/intimacy/:bondId/gifts', auth, async (req, res) => {
    const bond = await intimacyBondForUser(req.user.uid, Number(req.params.bondId));
    if (!bond) return res.status(404).json({ error: '亲密关系不存在或已解除' });
    const gifts = await db.prepare(
      `SELECT g.id, g.sender_uid, g.receiver_uid, g.gift_key, g.gift_name, g.emoji,
              g.price, g.points, g.created_at, u.nickname AS sender_nickname
       FROM intimacy_gifts g JOIN users u ON u.uid = g.sender_uid
       WHERE g.bond_id = ? ORDER BY g.id DESC LIMIT 50`
    ).all(Number(req.params.bondId));
    res.json(gifts);
  });

  router.post('/intimacy/interaction/:peerUid', auth, async (req, res) => {
    const peerUid = String(req.params.peerUid || '');
    const bond = await db.prepare(
      `SELECT id FROM intimacy_bonds WHERE status = 'accepted'
       AND ((requester_uid = ? AND addressee_uid = ?) OR (requester_uid = ? AND addressee_uid = ?)) LIMIT 1`
    ).get(req.user.uid, peerUid, peerUid, req.user.uid);
    if (!bond) return res.json({ ok: true, tracked: false });
    const today = await db.prepare(`SELECT to_char(NOW() AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day`).get();
    const message = await db.prepare(
      `SELECT id FROM messages
       WHERE ((from_uid = ? AND to_uid = ?) OR (from_uid = ? AND to_uid = ?))
         AND created_at >= ? ORDER BY id DESC LIMIT 1`
    ).get(req.user.uid, peerUid, peerUid, req.user.uid, today.day);
    if (!message) return res.json({ ok: true, tracked: false });
    await db.prepare(`INSERT INTO intimacy_bond_state (bond_id) VALUES (?) ON CONFLICT (bond_id) DO NOTHING`).run(bond.id);
    const state = await db.prepare(`SELECT * FROM intimacy_bond_state WHERE bond_id = ?`).get(bond.id);
    if (state.streak_lost_at) return res.json({ ok: true, tracked: true, lost: true });
    if (state.last_interaction_date && String(state.last_interaction_date).slice(0, 10) === today.day) {
      return res.json({ ok: true, tracked: true, alreadyCounted: true });
    }
    const frozen = state.freeze_until && new Date(state.freeze_until).getTime() > Date.now();
    const lastDay = state.last_interaction_date ? String(state.last_interaction_date).slice(0, 10) : '';
    const yesterday = await db.prepare(`SELECT to_char((NOW() AT TIME ZONE 'Asia/Shanghai')::date - 1, 'YYYY-MM-DD') AS day`).get();
    if (lastDay && lastDay !== yesterday.day && !frozen) {
      await db.prepare(`UPDATE intimacy_bond_state SET streak_lost_at = NOW() WHERE bond_id = ? AND streak_lost_at IS NULL`).run(bond.id);
      return res.json({ ok: true, tracked: true, lost: true });
    }
    await db.prepare(
      `UPDATE intimacy_bond_state
       SET streak_days = CASE WHEN streak_days = 0 THEN 1 WHEN ? THEN streak_days ELSE streak_days + 1 END,
           intimacy_points = intimacy_points + 1, last_interaction_date = CURRENT_DATE
       WHERE bond_id = ?`
    ).run(!!frozen, bond.id);
    res.json({ ok: true, tracked: true });
  });


  // ---------- Intimacy shop: spark items, gifts and relationship rename ----------
  const SHOP_ITEMS = { spark_revive: { name: '火花重燃卡', price: 100 }, spark_freeze: { name: '火花冻结卡', price: 50 } };
  const SHOP_GIFTS = {
    rose: { name: '玫瑰花', emoji: '🌹', price: 5, points: 5 },
    bouquet: { name: '花束', emoji: '💐', price: 20, points: 22 },
    cake: { name: '小蛋糕', emoji: '🍰', price: 10, points: 10 },
    teddy: { name: '泰迪熊', emoji: '🧸', price: 30, points: 35 },
    gem: { name: '星光宝石', emoji: '💎', price: 50, points: 60 },
    crown: { name: '永恒皇冠', emoji: '👑', price: 100, points: 130 },
    heart: { name: '专属爱心', emoji: '❤️', price: 200, points: 280 },
  };
  const getBond = (uid, id, source = db) => source.prepare(
    `SELECT b.*, CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END AS peer_uid,
            u.id AS peer_db_id, u.nickname AS peer_nickname
     FROM intimacy_bonds b JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
     WHERE b.id = ? AND (b.requester_uid = ? OR b.addressee_uid = ?) AND b.status = 'accepted'`
  ).get(uid, uid, Number(id), uid, uid);

  router.get('/intimacy/shop', auth, async (req, res) => {
    const uid = req.user.uid;
    await db.prepare(`INSERT INTO intimacy_bond_state (bond_id)
      SELECT id FROM intimacy_bonds WHERE status = 'accepted' AND (requester_uid = ? OR addressee_uid = ?)
      ON CONFLICT (bond_id) DO NOTHING`).run(uid, uid);
    await db.prepare(`UPDATE intimacy_bond_state SET streak_lost_at = COALESCE(streak_lost_at, NOW())
      WHERE bond_id IN (SELECT id FROM intimacy_bonds WHERE status = 'accepted' AND (requester_uid = ? OR addressee_uid = ?))
      AND streak_days > 0 AND last_interaction_date < CURRENT_DATE - 1
      AND (freeze_until IS NULL OR freeze_until <= NOW()) AND streak_lost_at IS NULL`).run(uid, uid);
    const [bonds, inventory, history] = await Promise.all([
      db.prepare(`SELECT b.id AS bond_id, b.relation_type,
        CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END AS peer_uid,
        u.nickname AS peer_nickname, s.intimacy_points, s.streak_days, s.last_interaction_date,
        s.streak_lost_at, s.last_revived_at, s.freeze_until
        FROM intimacy_bonds b JOIN users u ON u.uid = CASE WHEN b.requester_uid = ? THEN b.addressee_uid ELSE b.requester_uid END
        LEFT JOIN intimacy_bond_state s ON s.bond_id = b.id
        WHERE b.status = 'accepted' AND (b.requester_uid = ? OR b.addressee_uid = ?) ORDER BY b.id DESC`).all(uid,uid,uid,uid),
      db.prepare(`SELECT item_key, quantity FROM intimacy_inventory WHERE uid = ? ORDER BY item_key`).all(uid),
      db.prepare(`SELECT id, action, item_key, quantity, coins_delta, points_delta, peer_uid, details, created_at
        FROM intimacy_item_logs WHERE uid = ? ORDER BY id DESC LIMIT 40`).all(uid),
    ]);
    res.json({ items: Object.entries(SHOP_ITEMS).map(([key,v])=>({key,...v})),
      gifts: Object.entries(SHOP_GIFTS).map(([key,v])=>({key,...v})), bonds, inventory, history });
  });

  router.post('/intimacy/items/buy', auth, async (req, res) => {
    const key = String(req.body.itemKey || ''), item = SHOP_ITEMS[key];
    if (!item) return res.status(400).json({error:'道具不存在'});
    const pay = await verifyPayPassword(req);
    if (!pay.ok) return res.status(pay.status).json({error:pay.error,code:pay.code});
    let balance = 0;
    try {
      await db.transaction(async tx => {
        const debit = await tx.prepare(`UPDATE users SET coins=coins-? WHERE id=? AND coins>=?`).run(item.price,req.user.dbId,item.price);
        if (!debit.changes) throw new Error('INSUFFICIENT_COINS');
        await tx.prepare(`INSERT INTO intimacy_inventory(uid,item_key,quantity) VALUES(?,?,1)
          ON CONFLICT(uid,item_key) DO UPDATE SET quantity=intimacy_inventory.quantity+1`).run(req.user.uid,key);
        balance = Number((await tx.prepare('SELECT coins FROM users WHERE id=?').get(req.user.dbId)).coins);
        await tx.prepare(`INSERT INTO coin_logs(user_uid,delta,balance_after,type,reason)
          VALUES(?,?,?,'intimacy_item_buy',?)`).run(req.user.uid,-item.price,balance,`购买亲密道具：${item.name}`);
        await tx.prepare(`INSERT INTO intimacy_item_logs(uid,item_key,action,quantity,coins_delta,details)
          VALUES(?,?,'buy',1,?,?)`).run(req.user.uid,key,-item.price,item.name);
      });
    } catch(e) { if(e.message==='INSUFFICIENT_COINS') return res.status(400).json({error:'余额不足，无法购买该道具'}); throw e; }
    res.json({ok:true,coins:balance,itemKey:key});
  });

  router.post('/intimacy/items/use', auth, async (req, res) => {
    const key=String(req.body.itemKey||''), bondId=Number(req.body.bondId);
    if(!SHOP_ITEMS[key]) return res.status(400).json({error:'道具不存在'});
    const bond=await getBond(req.user.uid,bondId);
    if(!bond) return res.status(404).json({error:'请先选择已建立的亲密关系'});
    try {
      await db.transaction(async tx=>{
        const state=await tx.prepare('SELECT * FROM intimacy_bond_state WHERE bond_id=? FOR UPDATE').get(bondId);
        if(!state) throw new Error('STATE_MISSING');
        if(key==='spark_revive'){
          if(!state.streak_lost_at) throw new Error('STREAK_NOT_LOST');
          const lost= new Date(state.streak_lost_at).getTime();
          if(!Number.isFinite(lost)||Date.now()-lost>14*86400000) throw new Error('REVIVE_EXPIRED');
          if(state.last_revived_at&&new Date(state.last_revived_at).getTime()>=lost) throw new Error('REVIVE_COOLDOWN');
        } else {
          if(!state.streak_days||state.streak_lost_at) throw new Error('NO_ACTIVE_STREAK');
          if(state.freeze_until&&new Date(state.freeze_until).getTime()>Date.now()) throw new Error('ALREADY_FROZEN');
        }
        const used=await tx.prepare('UPDATE intimacy_inventory SET quantity=quantity-1 WHERE uid=? AND item_key=? AND quantity>0').run(req.user.uid,key);
        if(!used.changes) throw new Error('NO_ITEM');
        if(key==='spark_revive') await tx.prepare(`UPDATE intimacy_bond_state SET streak_days=GREATEST(streak_days,1),
          last_interaction_date=(NOW() AT TIME ZONE 'Asia/Shanghai')::date,streak_lost_at=NULL,last_revived_at=NOW(),freeze_until=NULL WHERE bond_id=?`).run(bondId);
        else await tx.prepare(`UPDATE intimacy_bond_state SET freeze_until=NOW()+INTERVAL '24 hours' WHERE bond_id=?`).run(bondId);
        await tx.prepare(`INSERT INTO intimacy_item_logs(uid,bond_id,item_key,action,quantity,peer_uid,details)
          VALUES(?,?,?,'use',1,?,?)`).run(req.user.uid,bondId,key,bond.peer_uid,key==='spark_revive'?'重燃火花':'冻结火花24小时');
      });
    } catch(e) {
      const msgs={STATE_MISSING:'关系状态暂不可用，请刷新重试',STREAK_NOT_LOST:'火花尚未中断，无需重燃',
        REVIVE_EXPIRED:'火花中断已超过14天，无法重燃',REVIVE_COOLDOWN:'本次中断已经重燃过，不能连续重燃',
        NO_ACTIVE_STREAK:'当前没有可冻结的连续火花',ALREADY_FROZEN:'火花已经冻结中',NO_ITEM:'背包中没有该道具'};
      if(msgs[e.message]) return res.status(400).json({error:msgs[e.message]}); throw e;
    }
    res.json({ok:true,itemKey:key});
  });

  router.post('/intimacy/:bondId/rename', auth, async (req,res)=>{
    const bondId=Number(req.params.bondId), name=String(req.body.relationName||'').trim().slice(0,24);
    if(!name) return res.status(400).json({error:'请输入新的亲密关系名称'});
    const bond=await getBond(req.user.uid,bondId);
    if(!bond) return res.status(404).json({error:'亲密关系不存在或已解除'});
    const pay=await verifyPayPassword(req);
    if(!pay.ok) return res.status(pay.status).json({error:pay.error,code:pay.code});
    let balance=0;
    try {
      await db.transaction(async tx=>{
        const debit=await tx.prepare('UPDATE users SET coins=coins-20 WHERE id=? AND coins>=20').run(req.user.dbId);
        if(!debit.changes) throw new Error('INSUFFICIENT_COINS');
        await tx.prepare(`UPDATE intimacy_bonds SET relation_type=? WHERE id=? AND status='accepted'`).run(name,bondId);
        balance=Number((await tx.prepare('SELECT coins FROM users WHERE id=?').get(req.user.dbId)).coins);
        await tx.prepare(`INSERT INTO coin_logs(user_uid,delta,balance_after,type,reason,peer_uid)
          VALUES(?,-20,?,'intimacy_rename',?,?)`).run(req.user.uid,balance,`修改关系名称为「${name}」`,bond.peer_uid);
        await tx.prepare(`INSERT INTO intimacy_item_logs(uid,bond_id,item_key,action,quantity,coins_delta,peer_uid,details)
          VALUES(?,?,'relation_name','rename',1,-20,?,?)`).run(req.user.uid,bondId,bond.peer_uid,name);
      });
    } catch(e){if(e.message==='INSUFFICIENT_COINS')return res.status(400).json({error:'余额不足，修改名称需要20币'});throw e;}
    await notify(bond.peer_db_id,'system',req.user.uid,null,`亲密关系名称已修改为「${name}」`);
    res.json({ok:true,relation_type:name,coins:balance});
  });

  router.post('/intimacy/gift', auth, async (req,res)=>{
    const bondId=Number(req.body.bondId), key=String(req.body.giftKey||''), gift=SHOP_GIFTS[key];
    if(!gift) return res.status(400).json({error:'礼物不存在'});
    const bond=await getBond(req.user.uid,bondId);
    if(!bond) return res.status(404).json({error:'请先选择已建立的亲密关系'});
    const pay=await verifyPayPassword(req);
    if(!pay.ok) return res.status(pay.status).json({error:pay.error,code:pay.code});
    let balance=0;
    try {
      await db.transaction(async tx=>{
        const debit=await tx.prepare('UPDATE users SET coins=coins-? WHERE id=? AND coins>=?').run(gift.price,req.user.dbId,gift.price);
        if(!debit.changes) throw new Error('INSUFFICIENT_COINS');
        await tx.prepare('INSERT INTO intimacy_bond_state(bond_id) VALUES(?) ON CONFLICT(bond_id) DO NOTHING').run(bondId);
        await tx.prepare('UPDATE intimacy_bond_state SET intimacy_points=intimacy_points+? WHERE bond_id=?').run(gift.points,bondId);
        await tx.prepare(`INSERT INTO intimacy_gifts(bond_id,sender_uid,receiver_uid,gift_key,gift_name,emoji,price,points)
          VALUES(?,?,?,?,?,?,?,?)`).run(bondId,req.user.uid,bond.peer_uid,key,gift.name,gift.emoji,gift.price,gift.points);
        balance=Number((await tx.prepare('SELECT coins FROM users WHERE id=?').get(req.user.dbId)).coins);
        await tx.prepare(`INSERT INTO coin_logs(user_uid,delta,balance_after,type,reason,peer_uid)
          VALUES(?,?,?,'intimacy_gift',?,?)`).run(req.user.uid,-gift.price,balance,`赠送礼物：${gift.name}`,bond.peer_uid);
        await tx.prepare(`INSERT INTO intimacy_item_logs(uid,bond_id,item_key,action,quantity,coins_delta,points_delta,peer_uid,details)
          VALUES(?,?,?,'gift',1,?,?,?,?)`).run(req.user.uid,bondId,key,-gift.price,gift.points,bond.peer_uid,gift.name);
        await tx.prepare(`INSERT INTO intimacy_item_logs(uid,bond_id,item_key,action,quantity,points_delta,peer_uid,details)
          VALUES(?,?,?,'gift_received',1,?,?,?)`).run(bond.peer_uid,bondId,key,gift.points,req.user.uid,gift.name);
      });
    } catch(e){if(e.message==='INSUFFICIENT_COINS')return res.status(400).json({error:'余额不足，无法赠送礼物'});throw e;}
    await notify(bond.peer_db_id,'system',req.user.uid,null,`收到亲密好友赠送的${gift.emoji}${gift.name}，亲密度 +${gift.points}`);
    res.json({ok:true,coins:balance,gift,pointsAdded:gift.points});
  });

  router.get('/intimacy/:bondId/gifts', auth, async (req,res)=>{
    const bond=await getBond(req.user.uid,Number(req.params.bondId));
    if(!bond) return res.status(404).json({error:'亲密关系不存在或已解除'});
    const gifts=await db.prepare(`SELECT g.id,g.sender_uid,g.receiver_uid,g.gift_key,g.gift_name,g.emoji,g.price,g.points,g.created_at,u.nickname AS sender_nickname
      FROM intimacy_gifts g JOIN users u ON u.uid=g.sender_uid WHERE g.bond_id=? ORDER BY g.id DESC LIMIT 50`).all(Number(req.params.bondId));
    res.json(gifts);
  });

  router.post('/intimacy/interaction/:peerUid', auth, async (req,res)=>{
    const peer=String(req.params.peerUid||'');
    const bond=await db.prepare(`SELECT id FROM intimacy_bonds WHERE status='accepted'
      AND ((requester_uid=? AND addressee_uid=?) OR (requester_uid=? AND addressee_uid=?)) LIMIT 1`).get(req.user.uid,peer,peer,req.user.uid);
    if(!bond) return res.json({ok:true,tracked:false});
    const day=await db.prepare(`SELECT to_char(NOW() AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS day`).get();
    const msg=await db.prepare(`SELECT id FROM messages WHERE ((from_uid=? AND to_uid=?) OR (from_uid=? AND to_uid=?))
      AND created_at>=? ORDER BY id DESC LIMIT 1`).get(req.user.uid,peer,peer,req.user.uid,day.day);
    if(!msg) return res.json({ok:true,tracked:false});
    await db.prepare('INSERT INTO intimacy_bond_state(bond_id) VALUES(?) ON CONFLICT(bond_id) DO NOTHING').run(bond.id);
    const s=await db.prepare('SELECT * FROM intimacy_bond_state WHERE bond_id=?').get(bond.id);
    if(s.streak_lost_at) return res.json({ok:true,tracked:true,lost:true});
    if(s.last_interaction_date&&String(s.last_interaction_date).slice(0,10)===day.day) return res.json({ok:true,tracked:true,alreadyCounted:true});
    const frozen=s.freeze_until&&new Date(s.freeze_until).getTime()>Date.now();
    const last=s.last_interaction_date?String(s.last_interaction_date).slice(0,10):'';
    const y=await db.prepare(`SELECT to_char((NOW() AT TIME ZONE 'Asia/Shanghai')::date-1,'YYYY-MM-DD') AS day`).get();
    if(last&&last!==y.day&&!frozen){await db.prepare('UPDATE intimacy_bond_state SET streak_lost_at=NOW() WHERE bond_id=? AND streak_lost_at IS NULL').run(bond.id);return res.json({ok:true,tracked:true,lost:true});}
    await db.prepare(`UPDATE intimacy_bond_state SET streak_days=CASE WHEN streak_days=0 THEN 1 WHEN ? THEN streak_days ELSE streak_days+1 END,
      intimacy_points=intimacy_points+1,last_interaction_date=(NOW() AT TIME ZONE 'Asia/Shanghai')::date WHERE bond_id=?`).run(!!frozen,bond.id);
    res.json({ok:true,tracked:true});
  });

  app.use('/api', router);
};

module.exports._internals = {};
