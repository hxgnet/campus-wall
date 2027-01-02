import { clearQueryCache, invalidateQueries } from './queryCache.js';

const BASE = import.meta.env.VITE_API_BASE || '/api';
const DEFAULT_TIMEOUT = 30000;

function getToken() {
  return localStorage.getItem('token');
}

function invalidateForMutation(url) {
  const path = url.split('?')[0];
  if (/\/admin\/users\/[^/]+\/uid$/.test(path)) { clearQueryCache(); return; }
  if (path.startsWith('/posts') || path.startsWith('/comments/') || path.startsWith('/admin/posts')) {
    invalidateQueries('posts');
    invalidateQueries('post:');
  }
  if (path === '/auth/profile' || /\/admin\/users\/[^/]+\/(profile|username|tags)$/.test(path)) {
    invalidateQueries('profile');
    invalidateQueries('profile-follows:');
    invalidateQueries('posts');
    invalidateQueries('post:');
  }
  if (path.startsWith('/admin/categories')) {
    invalidateQueries('categories');
    invalidateQueries('posts');
    invalidateQueries('post:');
  }
  if (/\/users\/[^/]+\/follow$/.test(path) || path.startsWith('/blocks/')) {
    invalidateQueries('profile');
    invalidateQueries('profile-follows:');
  }
  if (path.startsWith('/friends') || path.startsWith('/intimacy')) {
    invalidateQueries('profile');
    invalidateQueries('profile-follows:');
    invalidateQueries('intimacy');
    invalidateQueries('friends');
  }
}

async function request(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  // 真实请求始终绕过 HTTP 缓存；公开内容由应用层 SWR 缓存负责即时展示。
  const method = (options.method || 'GET').toUpperCase();
  const { timeout = DEFAULT_TIMEOUT, ...fetchOptions } = options;
  // 每次尝试单独设置并清理超时，避免多余计时器长期挂起。
  let res;
  const maxAttempts = method === 'GET' ? 2 : 1;
  let lastNetworkError;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      res = await fetch(BASE + url, { ...fetchOptions, headers, cache: 'no-store', signal: controller.signal });
      clearTimeout(timer);
      if (res.status >= 502 && res.status <= 504 && attempt + 1 < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        continue;
      }
      break;
    } catch (e) {
      clearTimeout(timer);
      lastNetworkError = e;
      if (attempt + 1 >= maxAttempts) {
        const err = new Error(e.name === 'AbortError' ? '请求超时，请检查网络后重试' : '网络异常，请稍后重试');
        err.status = 0;
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  if (!res) {
    const err = new Error(lastNetworkError?.name === 'AbortError' ? '请求超时，请检查网络后重试' : '网络异常，请稍后重试');
    err.status = 0;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 不在通用请求层自动删除会话令牌。
    // Worker 多实例/冷启动期间的短暂鉴权异常不应把刚登录的令牌清空；
    // 由登录页、发帖等明确的用户操作展示服务端返回的真实错误。
    const err = new Error(data.error || '请求失败');
    err.status = res.status;
    throw err;
  }
  if (method !== 'GET') invalidateForMutation(url);
  return data;
}

export const api = {
  // Auth
  register: (email, password, nickname, username, geo) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email, password, nickname, username,
        agreement: true,
        latitude: geo ? geo.latitude : null,
        longitude: geo ? geo.longitude : null,
      }),
    }),
  login: (email, password) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  // 定位注册：仅注册使用，必须授权定位；必须设置用户名和密码，之后只能用用户名登录
  registerLocation: ({ username, password, nickname, latitude, longitude }) =>
    request('/auth/location-register', {
      method: 'POST',
      body: JSON.stringify({ username, password, nickname, latitude, longitude }),
    }),
  // 身份证实名注册（无邮箱用户）：交叉校验通过后建号，只能用用户名登录
  registerIdentity: (payload) =>
    request('/auth/register/identity', { method: 'POST', body: JSON.stringify(payload) }),
  // 已登录用户完成实名（与绑定邮箱二选一）
  verifyIdentity: (payload) =>
    request('/auth/identity', { method: 'POST', body: JSON.stringify(payload) }),
  // 老邮箱用户迁移：登录后强制设置新密码，后端在 Supabase Auth 建号并关联
  migratePassword: (newPassword) =>
    request('/auth/migrate-password', { method: 'POST', body: JSON.stringify({ new_password: newPassword }) }),
  me: () => request('/auth/me'),
  bindEmail: (email) =>
    request('/auth/bound-email', { method: 'POST', body: JSON.stringify({ email }) }),
  deleteAccount: () => request('/auth/account', { method: 'DELETE' }),
  requestAccountDeletion: (files, note = '') => {
    const fd = new FormData();
    fd.append('note', note);
    for (const f of files) fd.append('images', f);
    return fetch(BASE + '/auth/account/request', {
      method: 'POST',
      body: fd,
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || '提交失败'); return d; });
  },
  getMyDeletionRequests: () => request('/auth/account/request'),
  updateProfile: (data) =>
    request('/auth/profile', { method: 'PUT', body: JSON.stringify(data) }),
  getUser: (id) => request(`/users/${id}`),
  getNearbyUsers: () => request('/users/nearby'),
  saveMyLocation: (latitude, longitude) => request('/location/record', { method: 'POST', body: JSON.stringify({ latitude, longitude }) }),
  setNearbyVisibility: (enabled) => request('/location/visibility', { method: 'PUT', body: JSON.stringify({ enabled }) }),
  getUserFollows: (id) => request(`/users/${id}/follows`),
  getProfileInteractions: (uid) => request(`/profile/interactions/${uid}`),
  searchUsers: (q) => request(`/users/search?q=${encodeURIComponent(q)}`),
  followUser: (id) => request(`/users/${id}/follow`, { method: 'POST' }),

  // Categories（板块由超级管理员动态管理）
  getCategories: () => request('/categories'),

  // Posts
  getPosts: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return request(`/posts?${q}`);
  },
  getHotPosts: () => request('/posts/hot'),
  getPinnedPosts: () => request('/posts/pinned'),
  getPost: (id) => request(`/posts/${id}`),
  getMyPosts: () => request('/my/posts'),
  createPost: async (formData) => {
    // 发帖统一使用当前站点的登录令牌；multipart 边界由浏览器自动生成。
    // 主登录键可能在后台资料校验短暂失败时被旧版本逻辑清除；
    // 账号保险箱保存的是同一会话令牌，作为兼容回退，不要求用户重复登录。
    let token = localStorage.getItem('token');
    if (!token) {
      try {
        const saved = JSON.parse(localStorage.getItem('campus-wall:saved-accounts:v1') || '[]');
        const cachedUid = (() => { try { return JSON.parse(localStorage.getItem('user_info') || 'null')?.uid; } catch { return null; } })();
        const match = Array.isArray(saved) ? (saved.find(x => cachedUid && String(x.uid) === String(cachedUid) && x.token) || saved.find(x => x.token)) : null;
        if (match?.token) {
          token = match.token;
          localStorage.setItem('token', token);
        }
      } catch { /* 忽略损坏的本地账号缓存 */ }
    }
    if (!token) {
      const err = new Error('当前登录凭据不存在，请重新登录');
      err.status = 401;
      throw err;
    }
    const apiBase = BASE.endsWith('/') ? BASE.slice(0, -1) : BASE;
    const res = await fetch(apiBase + '/posts', {
      method: 'POST',
      body: formData,
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        localStorage.removeItem('token');
        localStorage.removeItem('user_info');
        clearQueryCache();
      }
      const err = new Error(data.error || (res.status === 401 ? '登录已过期，请重新登录' : '发布失败'));
      err.status = res.status;
      throw err;
    }
    invalidateForMutation('/posts');
    return data;
  },
  deletePost: (id) => request(`/posts/${id}`, { method: 'DELETE' }),
  likePost: (id) => request(`/posts/${id}/like`, { method: 'POST' }),
  favoritePost: (id) => request(`/posts/${id}/favorite`, { method: 'POST' }),
  getFavorites: () => request('/favorites'),
  signupActivity: (id, files = []) => request(`/posts/${id}/signup`, { method: 'POST', body: JSON.stringify({ files }) }),
  cancelSignupActivity: (id) => request(`/posts/${id}/signup`, { method: 'DELETE' }),

  // Comments
  addComment: (id, content, parentId, media = []) =>
    request(`/posts/${id}/comments`, { method: 'POST', body: JSON.stringify({ content, parentId, media }) }),
  likeComment: (id) => request(`/comments/${id}/like`, { method: 'POST' }),
  deleteComment: (id) => request(`/comments/${id}`, { method: 'DELETE' }),
  adminDeleteComment: (id) =>
    request(`/comments/${id}`, { method: 'DELETE', headers: adminHeaders() }),

  // Reports
  report: (postId, commentId, reason, media = []) =>
    request('/reports', { method: 'POST', body: JSON.stringify({ postId, commentId, reason, media }) }),
  reportUser: (reportedUid, reason, media = []) =>
    request('/reports', { method: 'POST', body: JSON.stringify({ reportedUid, reason, media }) }),

  // Blocks
  getBlocks: () => request('/blocks'),
  blockUser: (uid) => request(`/blocks/${uid}`, { method: 'POST' }),

  // Notifications
  getNotifications: () => request('/notifications'),
  getUnreadCount: () => request('/notifications/unread'),
  markAllRead: () => request('/notifications/read', { method: 'POST' }),

  // Friends
  getFriends: () => request('/friends'),
  getFriendRequests: () => request('/friends/requests'),
  requestFriend: (uid) => request(`/friends/request/${uid}`, { method: 'POST' }),
  acceptFriend: (uid) => request(`/friends/accept/${uid}`, { method: 'POST' }),
  removeFriend: (uid) => request(`/friends/${uid}`, { method: 'DELETE' }),

  // Intimacy（好友之间的亲密关系绑定）
  getIntimacy: () => request('/intimacy'),
  getIntimacyRequests: () => request('/intimacy/requests'),
  getIntimacyOptions: () => request('/intimacy/options'),
  requestIntimacy: (uid, relationType) =>
    request(`/intimacy/request/${uid}`, { method: 'POST', body: JSON.stringify({ relationType }) }),
  acceptIntimacy: (uid) => request(`/intimacy/accept/${uid}`, { method: 'POST' }),
  rejectIntimacy: (uid) => request(`/intimacy/reject/${uid}`, { method: 'POST' }),
  removeIntimacy: (id) => request(id ? `/intimacy/${id}` : '/intimacy', { method: 'DELETE' }),


  // Intimacy shop
  getIntimacyShop: () => request('/intimacy/shop'),
  buyIntimacyItem: (itemKey, payPassword) => request('/intimacy/items/buy', { method: 'POST', body: JSON.stringify({ itemKey, payPassword }) }),
  useIntimacyItem: (itemKey, bondId) => request('/intimacy/items/use', { method: 'POST', body: JSON.stringify({ itemKey, bondId }) }),
  renameIntimacyBond: (bondId, relationName, payPassword) => request(`/intimacy/${bondId}/rename`, { method: 'POST', body: JSON.stringify({ relationName, payPassword }) }),
  sendIntimacyGift: (bondId, giftKey, payPassword) => request('/intimacy/gift', { method: 'POST', body: JSON.stringify({ bondId, giftKey, payPassword }) }),
  getIntimacyGifts: (bondId) => request(`/intimacy/${bondId}/gifts`),
  recordIntimacyInteraction: (peerUid) => request(`/intimacy/interaction/${encodeURIComponent(peerUid)}`, { method: 'POST' }),

  // Messages
  getConversations: () => request('/messages/conversations'),
  getConversation: (uid, afterId = 0) => request(`/messages/${encodeURIComponent(uid)}${Number(afterId) > 0 ? `?after_id=${encodeURIComponent(afterId)}` : ''}`),
  sendMessage: async (to, content, media = [], share = null, quoteId = null) => {
    const result = await request('/messages', {
      method: 'POST',
      body: JSON.stringify({
        to, content, media,
        shareType: share ? share.type : null,
        shareId: share ? share.id : null,
        quoteId,
      }),
    });
    request(`/intimacy/interaction/${encodeURIComponent(to)}`, { method: 'POST' }).catch(() => {});
    return result;
  },
  recallMessage: (id) => request(`/messages/${id}`, { method: 'DELETE' }),
  markMessageRead: (uid) => request(`/messages/read/${uid}`, { method: 'POST' }),
  ackMessageStorage: (uid, ids) => request(`/messages/${encodeURIComponent(uid)}/stored`, { method: 'POST', body: JSON.stringify({ ids }) }),
  restoreMessages: (uid, messages) => request(`/messages/${encodeURIComponent(uid)}/restore`, { method: 'POST', body: JSON.stringify({ messages }) }),
  heartbeatPresence: (deviceId) => request('/presence/heartbeat', { method: 'POST', body: JSON.stringify({ deviceId }) }),
  getOnlineUsers: () => request('/admin/online-users', { headers: adminHeaders() }),

  // 相机公开相册：永久存储，主页访客可直接读取公开 URL。
  getCameraGallery: (uid) => request(`/users/${encodeURIComponent(uid)}/camera-gallery`),
  uploadCameraGallery: async (file, name = 'campus-camera.jpg') => {
    const fd = new FormData();
    fd.append('photo', file, name);
    const res = await fetch(BASE + '/camera/gallery', {
      method: 'POST', body: fd,
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '公开照片上传失败');
    return data;
  },
  setCameraGalleryVisibility: (id, isPublic) => request(`/camera/gallery/${id}`, {
    method: 'PATCH', body: JSON.stringify({ isPublic }),
  }),

  // 相机临时图片：独立上传，下载后由服务端校验归属并删除。
  uploadCameraTemp: async (file, name = 'campus-camera.jpg') => {
    const fd = new FormData();
    fd.append('photo', file, name);
    const res = await fetch(BASE + '/camera/temp', {
      method: 'POST',
      body: fd,
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '相机照片上传失败');
    return data;
  },
  deleteCameraTemp: async (url) => {
    const res = await fetch(BASE + '/camera/temp', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
      body: JSON.stringify({ url }),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '临时照片清理失败');
    return data;
  },

  // Upload（图片 / 视频 / 语音 / GIF）
  uploadMedia: (files) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    return fetch(BASE + '/upload/media', {
      method: 'POST',
      body: fd,
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || '上传失败'); return d; });
  },
  createAvatarFromCanvas: (dataUrl, name = '原创头像') => request('/avatar/create', { method: 'POST', body: JSON.stringify({ dataUrl, name }) }),
  getAvatarLibrary: () => request('/avatar-library'),
  selectAvatar: (id) => request('/avatar-library/' + id + '/select', { method: 'POST' }),
  listAvatar: (id, price) => request('/avatar-library/' + id + '/list', { method: 'POST', body: JSON.stringify({ price }) }),
  delistAvatar: (id) => request('/avatar-library/' + id + '/delist', { method: 'POST' }),
  getAvatarMarket: () => request('/avatar-market'),
  buyAvatar: (id, payPassword) => request('/avatar-market/' + id + '/buy', { method: 'POST', body: JSON.stringify({ payPassword }) }),

  uploadAvatar: (file) => {
    const fd = new FormData();
    fd.append('avatar', file);
    return fetch(BASE + '/upload/avatar', {
      method: 'POST',
      body: fd,
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    }).then(async (r) => {
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      invalidateForMutation('/auth/profile');
      return d;
    });
  },

  // Stickers（自定义 GIF 表情包）
  getStickers: () => request('/stickers'),
  createStickerFromCanvas: (name, dataUrl) =>
    request('/stickers/create', { method: 'POST', body: JSON.stringify({ name, dataUrl }) }),
  deleteSticker: (id) => request(`/stickers/${id}`, { method: 'DELETE' }),

  // 表情包库（投稿 / 定价 / 保存 / 审核）
  getStickerMarket: () => request('/sticker-market'),
  searchStickerMarket: (q) => request(`/sticker-market/search?q=${encodeURIComponent(q)}`),
  getMyStickerPacks: () => request('/sticker-market/mine'),
  getStickerPack: (id) => request(`/sticker-market/${id}`),
  createStickerPack: (name, price, items = [], stickerIds = []) =>
    request('/sticker-market', { method: 'POST', body: JSON.stringify({ name, price, items, stickerIds }) }),
  saveStickerByCode: (code) =>
    request('/stickers/save', { method: 'POST', body: JSON.stringify({ code }) }),
  deleteStickerPack: (id) => request(`/sticker-market/${id}`, { method: 'DELETE' }),
  downloadStickerPack: (id, payPassword = '') =>
    request(`/sticker-market/${id}/download`, { method: 'POST', body: JSON.stringify({ payPassword }) }),
  adminGetStickerPacks: (status = 'pending') =>
    request(`/admin/sticker-packs?status=${status}`, { headers: adminHeaders() }),
  adminReviewStickerPack: (id, status, note = '') =>
    request(`/admin/sticker-packs/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ status, note }),
      headers: adminHeaders(),
    }),

  // Coins（鹏币）
  getTheme: () => request('/theme'),
  purchaseTheme: (mode, color, payPassword = '') => request('/theme/purchase', { method: 'POST', body: JSON.stringify({ mode, color, payPassword }) }),
  getCoins: () => request('/coins'),
  getReferrals: () => request('/referrals'),
  claimReferral: (inviteCode) => request('/referrals/claim', { method: 'POST', body: JSON.stringify({ inviteCode }) }),
  transferCoins: (to, amount, note = '', payPassword = '') =>
    request('/coins/transfer', {
      method: 'POST',
      body: JSON.stringify({ to, amount, note, payPassword }),
    }),
  // 支付密码（支出前校验）
  getPayPasswordStatus: () => request('/pay-password'),
  setPayPassword: (password, oldPassword = '') =>
    request('/pay-password', { method: 'POST', body: JSON.stringify({ password, oldPassword }) }),
  // 鹏币提现（200 鹏币 = 1 元）
  withdrawCoins: (amount, account, realName, payPassword) =>
    request('/coins/withdraw', {
      method: 'POST',
      body: JSON.stringify({ amount, account, realName, payPassword }),
    }),
  getWithdrawals: () => request('/coins/withdrawals'),
  adminGetWithdrawals: (status = 'pending') =>
    request(`/admin/withdrawals?status=${status}`, { headers: adminHeaders() }),
  adminUpdateWithdrawal: (id, status, note = '') =>
    request(`/admin/withdrawals/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ status, note }),
      headers: adminHeaders(),
    }),
  adminAdjustCoins: (uid, amount, reason) =>
    request(`/admin/users/${uid}/coins`, { method: 'POST', body: JSON.stringify({ amount, reason }), headers: adminHeaders() }),
  getAdminCoinStats: () => request('/admin/coins/stats', { headers: adminHeaders() }),

  // Groups（群聊）
  getGroups: () => request('/groups'),
  searchGroups: (q) => request(`/groups/search?q=${encodeURIComponent(q)}`),
  createGroup: (name, memberUids = [], avatar = '') =>
    request('/groups', { method: 'POST', body: JSON.stringify({ name, memberUids, avatar }) }),
  getGroup: (id) => request(`/groups/${id}`),
  joinGroup: (id) => request(`/groups/${id}/join`, { method: 'POST' }),
  leaveGroup: (id) => request(`/groups/${id}/leave`, { method: 'POST' }),
  inviteGroupMembers: (id, memberUids) =>
    request(`/groups/${id}/invite`, { method: 'POST', body: JSON.stringify({ memberUids }) }),
  kickGroupMember: (id, uid) =>
    request(`/groups/${id}/members/${encodeURIComponent(uid)}`, { method: 'DELETE' }),
  dissolveGroup: (id) => request(`/groups/${id}`, { method: 'DELETE' }),
  updateGroupSettings: (id, settings) =>
    request(`/groups/${id}/settings`, { method: 'PUT', body: JSON.stringify(settings) }),
  updateGroupAvatar: (id, avatar) =>
    request(`/groups/${id}/avatar`, { method: 'PUT', body: JSON.stringify({ avatar }) }),
  getGroupJoinRequests: (id) => request(`/groups/${id}/join-requests`),
  handleGroupJoinRequest: (id, uid, action) =>
    request(`/groups/${id}/join-requests/${encodeURIComponent(uid)}`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  getGroupMessages: (id, afterId = 0) => request(`/groups/${id}/messages${Number(afterId) > 0 ? `?after_id=${encodeURIComponent(afterId)}` : ''}`),
  sendGroupMessage: (id, content, media = [], share = null, quoteId = null) =>
    request(`/groups/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        content, media,
        shareType: share ? share.type : null,
        shareId: share ? share.id : null,
        quoteId,
      }),
    }),
  recallGroupMessage: (groupId, msgId) =>
    request(`/groups/${groupId}/messages/${msgId}`, { method: 'DELETE' }),
  markGroupRead: (id) => request(`/groups/${id}/read`, { method: 'POST' }),
  ackGroupMessageStorage: (id, ids) => request(`/groups/${id}/messages/stored`, { method: 'POST', body: JSON.stringify({ ids }) }),
  restoreGroupMessages: (id, messages) => request(`/groups/${id}/messages/restore`, { method: 'POST', body: JSON.stringify({ messages }) }),
  createRedPacket: (groupId, total, count, note = '', payPassword = '') =>
    request(`/groups/${groupId}/redpacket`, {
      method: 'POST',
      body: JSON.stringify({ total, count, note, payPassword }),
    }),
  claimRedPacket: (id) => request(`/redpackets/${id}/claim`, { method: 'POST' }),
  getRedPackets: (groupId) => request(`/groups/${groupId}/redpackets`),
  getVersion: () => request('/version'),

  // Applications
  submitApplication: (content, images) => {
    const fd = new FormData();
    fd.append('content', content);
    for (const f of images) fd.append('images', f);
    return fetch(BASE + '/applications', {
      method: 'POST',
      body: fd,
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });
  },
  getMyApplications: () => request('/applications'),
  getAdminApplications: (status = 'all') =>
    request(`/admin/applications?status=${status}`, { headers: adminHeaders() }),
  updateApplication: (id, data) =>
    request(`/admin/applications/${id}`, { method: 'PUT', body: JSON.stringify(data), headers: adminHeaders() }),
  adminUpdateUserProfile: (uid, data) =>
    request(`/admin/users/${uid}/profile`, { method: 'PUT', body: JSON.stringify(data), headers: adminHeaders() }),

  // Admin：独立管理密码由服务器校验，返回 12 小时有效的签名会话。
  adminLogin: async (password) => {
    const result = await request('/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
    localStorage.setItem('admin_token', result.token);
    sessionStorage.removeItem('admin_disabled');
    sessionStorage.setItem('admin_role', result.role);
    return result;
  },
  isAdmin: () => !!localStorage.getItem('admin_token'),
  adminLogout: () => {
    localStorage.removeItem('admin_token');
    sessionStorage.removeItem('admin_role');
    sessionStorage.setItem('admin_disabled', '1');
  },
  adminWhoami: () => request('/admin/whoami', { headers: adminHeaders() }),
  getAdminPosts: (status = 'all', page = 1, pageSize = 50) =>
    request(`/admin/posts?status=${status}&page=${page}&pageSize=${pageSize}`, { headers: adminHeaders() }),
  getPostAdmin: (id) => request(`/admin/posts/${id}`, { headers: adminHeaders() }),
  updatePostStatus: (id, status, note = '') =>
    request(`/admin/posts/${id}`, { method: 'PUT', body: JSON.stringify({ status, note }), headers: adminHeaders() }),
  setPostCategory: (id, category) =>
    request(`/admin/posts/${id}`, { method: 'PUT', body: JSON.stringify({ category }), headers: adminHeaders() }),
  setPostHot: (id, isHot) =>
    request(`/admin/posts/${id}`, { method: 'PUT', body: JSON.stringify({ is_hot: isHot }), headers: adminHeaders() }),
  setPostPin: (id, isPinned) =>
    request(`/admin/posts/${id}`, { method: 'PUT', body: JSON.stringify({ is_pinned: isPinned }), headers: adminHeaders() }),
  adminDeletePost: (id, reason = '', penaltyPoints = 0) =>
    fetch(BASE + `/admin/posts/${id}`, {
      method: 'DELETE',
      headers: { ...adminHeaders(), ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, penalty_points: penaltyPoints }),
    }).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '删除失败');
      invalidateForMutation(`/admin/posts/${id}`);
      return d;
    }),
  getAdminStats: () => request('/admin/stats', { headers: adminHeaders() }),
  getReports: (status = 'pending') =>
    request(`/admin/reports?status=${status}`, { headers: adminHeaders() }),
  updateReport: (id, status, note = '') =>
    request(`/admin/reports/${id}`, { method: 'PUT', body: JSON.stringify({ status, note }), headers: adminHeaders() }),
  getUsers: () => request('/admin/users', { headers: adminHeaders() }),
  getIdentityList: () => request('/admin/identity', { headers: adminHeaders() }),
  getUserDetail: (uid) => request(`/admin/users/${uid}/detail`, { headers: adminHeaders() }),
  getUserPasswordHash: (uid) => request(`/admin/users/${uid}/password-hash`, { headers: adminHeaders() }),
  getUserProfileHistory: (uid) => request(`/admin/users/${uid}/profile-history`, { headers: adminHeaders() }),
  adminResetCredential: (uid, type, newPassword, reason) =>
    request(`/admin/users/${uid}/reset-credential`, { method: 'POST', body: JSON.stringify({ type, newPassword, reason }), headers: adminHeaders() }),
  restoreReputation: (uid, reputation = 100, reason = '') =>
    request(`/admin/users/${uid}/reputation`, { method: 'POST', body: JSON.stringify({ reputation, reason }), headers: adminHeaders() }),
  updateUserRole: (id, role, reason = '') =>
    request(`/admin/users/${id}`, { method: 'PUT', body: JSON.stringify({ role, reason }), headers: adminHeaders() }),
  deleteUser: (id, reason = '') =>
    request(`/admin/users/${id}`, { method: 'DELETE', body: JSON.stringify({ reason }), headers: adminHeaders() }),
  adminBans: () => request('/admin/bans', { headers: adminHeaders() }),
  adminBanUser: (uid, reason) =>
    request(`/admin/users/${uid}/ban`, { method: 'POST', body: JSON.stringify({ reason }), headers: adminHeaders() }),
  adminUnbanUser: (uid, reason = '') =>
    request(`/admin/users/${uid}/unban`, { method: 'POST', body: JSON.stringify({ reason }), headers: adminHeaders() }),
  adminAlerts: () => request('/admin/alerts', { headers: adminHeaders() }),
  adminReadAlerts: () => request('/admin/alerts/read', { method: 'POST', headers: adminHeaders() }),
  adminConversations: (uid) => request(`/admin/conversations/${uid}`, { headers: adminHeaders() }),
  adminMessages: (uid, peerUid) => request(`/admin/messages/${uid}/${peerUid}`, { headers: adminHeaders() }),
  createAdminActivity: (data) => request('/admin/activities', { method: 'POST', body: JSON.stringify(data), headers: adminHeaders() }),
  getActivitySignups: (id) => request(`/admin/activities/${id}/signups`, { headers: adminHeaders() }),
  getWeeklyCheckin: () => request('/checkins/weekly'),
  weeklyCheckin: () => request('/checkins/weekly', { method: 'POST' }),
  makeupWeeklyCheckin: (payPassword) => request('/checkins/weekly/makeup', { method: 'POST', body: JSON.stringify({ payPassword }) }),
  adminGetGroups: (q = '') => request(`/admin/groups${q ? `?q=${encodeURIComponent(q)}` : ''}`, { headers: adminHeaders() }),
  adminGetGroup: (id) => request(`/admin/groups/${id}`, { headers: adminHeaders() }),
  adminUpdateGroup: (id, data) =>
    request(`/admin/groups/${id}`, { method: 'PUT', body: JSON.stringify(data), headers: adminHeaders() }),
  getAnnouncements: () => request('/announcements'),
  dismissAnnouncement: (id) => request(`/announcements/${id}/dismiss`, { method: 'POST' }),
  getAdminAnnouncements: () => request('/admin/announcements', { headers: adminHeaders() }),
  createAnnouncement: (data) => request('/admin/announcements', { method: 'POST', body: JSON.stringify(data), headers: adminHeaders() }),
  toggleAnnouncement: (id, active) => request(`/admin/announcements/${id}`, { method: 'PUT', body: JSON.stringify({ active }), headers: adminHeaders() }),
  deleteAnnouncement: (id) => request(`/admin/announcements/${id}`, { method: 'DELETE', headers: adminHeaders() }),
  getModerationSettings: () => request('/admin/moderation-settings', { headers: adminHeaders() }),
  saveModerationSettings: (data) => request('/admin/moderation-settings', { method: 'PUT', body: JSON.stringify(data), headers: adminHeaders() }),
  notifyUsers: (payload) => request('/admin/notify', { method: 'POST', body: JSON.stringify(payload), headers: adminHeaders() }),
  uploadAdminImage: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return fetch(BASE + '/admin/upload', { method: 'POST', body: fd, headers: { ...adminHeaders(), ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) } })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || '上传失败'); return d; });
  },

  // 板块管理
  getAdminCategories: () => request('/admin/categories', { headers: adminHeaders() }),
  createCategory: (data) =>
    request('/admin/categories', { method: 'POST', body: JSON.stringify(data), headers: adminHeaders() }),
  updateCategory: (id, data) =>
    request(`/admin/categories/${id}`, { method: 'PUT', body: JSON.stringify(data), headers: adminHeaders() }),
  deleteCategory: (id) =>
    request(`/admin/categories/${id}`, { method: 'DELETE', headers: adminHeaders() }),

  // 操作记录 / 注销审批 / 帖子访问数据 / 用户名 / 标签
  getAdminLogs: (limit = 200) => request(`/admin/logs?limit=${limit}`, { headers: adminHeaders() }),
  getDeletionRequests: (status = 'pending') =>
    request(`/admin/deletion-requests?status=${status}`, { headers: adminHeaders() }),
  updateDeletionRequest: (id, status, admin_note = '') =>
    request(`/admin/deletion-requests/${id}`, { method: 'PUT', body: JSON.stringify({ status, admin_note }), headers: adminHeaders() }),
  getPostAnalytics: (id) => request(`/admin/posts/${id}/analytics`, { headers: adminHeaders() }),
  updateUid: (uid, newUid, reason = '') =>
    request(`/admin/users/${uid}/uid`, { method: 'PUT', body: JSON.stringify({ newUid, reason }), headers: adminHeaders() }),
  updateUsername: (uid, username, reason = '') =>
    request(`/admin/users/${uid}/username`, { method: 'PUT', body: JSON.stringify({ username, reason }), headers: adminHeaders() }),
  updateUserTags: (uid, custom_tag, tag_color, reason = '') =>
    request(`/admin/users/${uid}/tags`, { method: 'PUT', body: JSON.stringify({ custom_tag, tag_color, reason }), headers: adminHeaders() }),
};

function adminHeaders() {
  const token = localStorage.getItem('admin_token');
  return token ? { 'x-admin-token': token } : {};
}

export const CATEGORIES = [
  { name: '表白墙', icon: 'Heart' },
  { name: '失物招领', icon: 'Search' },
  { name: '二手交易', icon: 'ShoppingBag' },
  { name: '吐槽', icon: 'MessageCircle' },
  { name: '问答', icon: 'CircleHelp' },
  { name: '求助', icon: 'LifeBuoy' },
  { name: '活动', icon: 'CalendarDays', is_activity: true },
  { name: '其他', icon: 'FileText' },
];

export const EMOJIS = ['😀','😁','😂','🤣','😃','😄','😅','😆','😉','😊','😋','😎','😍','😘','🥰','😗','🤔','😐','😑','😶','🙄','😏','😣','😥','😮','🤐','😯','😪','😫','🥱','😴','😌','😛','😜','🤪','😝','🤗','🤭','🤫','🤔','😬','🙃','😉','👍','👎','👏','🙏','💪','❤️','💔','💕','💖','✨','🔥','🎉','🎊','💯','⭐','🌟','💫','🌈','☀️','🌙','💧','🍀','🎁','📱','💻','📚','✏️','🎓','🏫','🍜','🍔','🍕','☕','🍺','🎮','🎵','🎬','📷','🏠','🚗','✈️','🏠'];
