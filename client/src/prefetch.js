import { api } from './api.js';
import { makeQueryKey, prefetchQuery, isCacheEnabled } from './queryCache.js';

let started = false;

// 全量本地缓存：把全部帖子分页拉取后写入手机本地，永久保留（5 年有效期）。
// 仅在首次使用或距上次全量缓存超过 7 天时执行一次，避免反复请求数据库。
const LAST_KEY = 'campus-wall:full-cache-at';
const CACHE_MAX_AGE = 5 * 365 * 24 * 60 * 60 * 1000;
const REFRESH_GAP = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 20;
const MAX_PAGES = 5;
const SOCIAL_LIMIT = 20;
const homeParams = (page) => ({ category: 'all', page, pageSize: PAGE_SIZE, sort: 'new', excludePinned: 1 });

function loadLast() { try { return Number(localStorage.getItem(LAST_KEY) || 0); } catch { return 0; } }
function saveLast() { try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch {} }
function idle() {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) window.requestIdleCallback(resolve, { timeout: 1200 });
    else setTimeout(resolve, 180);
  });
}
function mediaUrls(post) {
  const list = [];
  const add = (value) => {
    if (!value || typeof value !== 'string') return;
    if (/\.(mp4|mov|webm|mp3|m4a|wav)(\?|$)/i.test(value)) return;
    if (/^(https?:|\/)/.test(value)) list.push(new URL(value, location.origin).href);
  };
  (post?.images || []).forEach(add);
  (post?.media || []).forEach((m) => { if (m?.type === 'image' || m?.type === 'sticker') add(m.url); });
  add(post?.avatar);
  return list;
}
function queueMedia(posts) {
  const urls = [...new Set((posts || []).flatMap(mediaUrls))].slice(0, 300);
  if (urls.length && navigator.serviceWorker?.controller) navigator.serviceWorker.controller.postMessage({ type: 'PREFETCH_MEDIA', urls });
}
async function inBatches(items, size, worker) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(worker));
    await idle();
  }
}

export function prefetchAppData() {
  if (started) return;
  started = true;
  const run = async () => {
    const last = loadLast();
    if (Date.now() - last < REFRESH_GAP) return;
    const cache = (key, fetcher) => {
      const raw = String(key);
      let decoded = raw;
      try { decoded = decodeURIComponent(raw); } catch {}
      const category = decoded.includes('活动') ? 'activities' : /^(posts|post:|categories|posts:)/.test(raw) ? 'posts'
        : /^(hub:conversations|messages|conversation)/.test(raw) ? 'messages'
        : /^(hub:groups|group:|group-messages)/.test(raw) ? 'groups'
        : /^(activities|activity)/.test(raw) ? 'activities'
        : /^(sticker-market|store|sticker:|my-stickers)/.test(raw) ? 'store'
        : /^(notifications|notification)/.test(raw) ? 'notifications'
        : /^(friends|friend:|intimacy|friend-requests)/.test(raw) ? 'friends' : null;
      return prefetchQuery(key, fetcher, { maxAge: CACHE_MAX_AGE, persist: !category || isCacheEnabled(category) });
    };
    let completed = false;
    try {
      const categories = await cache('categories', () => api.getCategories());
      const categoryNames = Array.isArray(categories) && categories.length
        ? categories.map((c) => c.name).filter(Boolean)
        : ['表白墙', '失物招领', '二手交易', '吐槽', '问答', '求助', '其他'];
      await Promise.all([
        cache('posts:pinned', () => api.getPinnedPosts()),
        cache('posts:hot', () => api.getHotPosts()),
        cache(makeQueryKey('posts', { category: '活动', page: 1, pageSize: 10, sort: 'new' }), () => api.getPosts({ category: '活动', page: 1, pageSize: 10, sort: 'new' })),
      ]);
      const first = await cache(makeQueryKey('posts', homeParams(1)), () => api.getPosts(homeParams(1)));
      const total = Number(first?.total || first?.count || 0);
      const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / PAGE_SIZE)));
      const allPosts = [...(first?.posts || [])];
      const pageTasks = Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2);
      await inBatches(pageTasks, 1, async (page) => {
        const result = await cache(makeQueryKey('posts', homeParams(page)), () => api.getPosts(homeParams(page)));
        if (Array.isArray(result?.posts)) allPosts.push(...result.posts);
      });
      // 各板块逐页预取，不阻塞用户正在看的页面
      for (const category of categoryNames) {
        const params = { category, page: 1, pageSize: PAGE_SIZE, sort: 'new', excludePinned: 1 };
        const result = await cache(makeQueryKey('posts', params), () => api.getPosts(params));
        const categoryTotal = Number(result?.total || result?.count || 0);
        const categoryPages = Math.min(MAX_PAGES, Math.ceil(categoryTotal / PAGE_SIZE));
        const rest = Array.from({ length: Math.max(0, categoryPages - 1) }, (_, i) => i + 2);
        await inBatches(rest.slice(0, 1), 1, async (page) => {
          const q = { ...params, page };
          const data = await cache(makeQueryKey('posts', q), () => api.getPosts(q));
          if (Array.isArray(data?.posts)) allPosts.push(...data.posts);
        });
      }
      // 详情页提前缓存：覆盖分页预取到的帖子，而不是只缓存首页前 20 条
      const uniquePosts = [...new Map(allPosts.map((post) => [String(post.id), post])).values()];
      await inBatches(uniquePosts.slice(0, 30), 2, async (post) => {
        await cache(`post:${post.id}`, () => api.getPost(post.id));
      });
      // 官方商品、好友、通知等常用入口预热；用户私有数据按 UID 分区缓存。
      if (isCacheEnabled('store')) await cache('sticker-market:recommended-search', () => api.getStickerMarket());
      if (localStorage.getItem('token')) {
        const privateTasks = [];
        if (isCacheEnabled('notifications')) privateTasks.push(cache('notifications:list', () => api.getNotifications()));
        if (isCacheEnabled('friends')) privateTasks.push(cache('friends:list', () => api.getFriends()), cache('friend-requests:list', () => api.getFriendRequests()), cache('intimacy:list', () => api.getIntimacy()));
        await Promise.all(privateTasks);
      }
      // 已登录用户的常用入口和最近会话预热；私密数据按当前账号隔离存储
      if (localStorage.getItem('token') && (isCacheEnabled('groups') || isCacheEnabled('messages'))) {
        const [groups, conversations] = await Promise.all([
          isCacheEnabled('groups') ? cache('hub:groups', () => api.getGroups()) : Promise.resolve([]),
          isCacheEnabled('messages') ? cache('hub:conversations', () => api.getConversations()) : Promise.resolve([]),
        ]);
        // 对尚未点开的最近私信也做后台预热，缓存按当前账号 UID 隔离。
        if (isCacheEnabled('messages')) {
          const recent = (Array.isArray(conversations) ? conversations : []).slice(0, SOCIAL_LIMIT);
          await inBatches(recent, 3, async (conversation) => {
            await Promise.all([
              cache(makeQueryKey('conversation', { uid: conversation.uid }), () => api.getConversation(conversation.uid)),
              cache(makeQueryKey('user', { uid: conversation.uid }), () => api.getUser(conversation.uid)),
            ]);
          });
        }
        for (const group of (isCacheEnabled('groups') && Array.isArray(groups) ? groups : []).slice(0, SOCIAL_LIMIT)) {
          await Promise.all([
            cache(makeQueryKey('group', { id: group.id }), () => api.getGroup(group.id)),
            cache(makeQueryKey('group-messages', { id: group.id }), () => api.getGroupMessages(group.id)),
          ]);
        }
      }
      if (isCacheEnabled('media')) queueMedia(uniquePosts);
      completed = true;
    } catch { /* 弱网时保留已成功缓存的数据，下次继续补齐 */ }
    if (completed) saveLast();
    // 分包在空闲时下载，避免抢占首屏网络与主线程
    await idle();
    import('./pages/PostDetail.jsx');
    import('./pages/CreatePost.jsx');
    import('./pages/Profile.jsx');
    import('./pages/Activities.jsx');
    import('./pages/MessagesHub.jsx');
  };
  // 先完成首屏渲染，再用后台任务逐步补齐缓存
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) window.requestIdleCallback(() => run(), { timeout: 8000 });
  else setTimeout(run, 8000);
}
