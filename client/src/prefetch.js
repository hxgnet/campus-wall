import { api } from './api.js';
import { makeQueryKey, prefetchQuery } from './queryCache.js';

let started = false;

// 全量本地缓存：把全部帖子分页拉取后写入手机本地，永久保留（5 年有效期）。
// 仅在首次使用或距上次全量缓存超过 7 天时执行一次，避免反复请求数据库。
const LAST_KEY = 'campus-wall:full-cache-at';
const CACHE_MAX_AGE = 5 * 365 * 24 * 60 * 60 * 1000;
const REFRESH_GAP = 7 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 20;
const MAX_PAGES = 100;
const SOCIAL_LIMIT = 20;

const homeParams = (page) => ({ category: 'all', page, pageSize: PAGE_SIZE, sort: 'new', excludePinned: 1 });

function loadLast() {
  try { return Number(localStorage.getItem(LAST_KEY) || 0); } catch { return 0; }
}

function saveLast() {
  try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* 存储不可用时忽略 */ }
}

export function prefetchAppData() {
  if (started) return;
  started = true;

  const run = async () => {
    if (Date.now() - loadLast() < REFRESH_GAP) return;
    saveLast();

    const cache = (key, fetcher) => prefetchQuery(key, fetcher, { maxAge: CACHE_MAX_AGE });

    try {
      // 分类、置顶、热榜、活动
      await cache('categories', () => api.getCategories());
      await cache('posts:pinned', () => api.getPinnedPosts());
      await cache('posts:hot', () => api.getHotPosts());
      const activityParams = { category: '活动', page: 1, pageSize: 5, sort: 'new' };
      await cache(makeQueryKey('posts', activityParams), () => api.getPosts(activityParams));

      // 全部信息流分页缓存
      const first = await cache(makeQueryKey('posts', homeParams(1)), () => api.getPosts(homeParams(1)));
      const total = Number(first && first.total ? first.total : 0);
      const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / PAGE_SIZE)));
      for (let page = 2; page <= pages; page += 1) {
        await cache(makeQueryKey('posts', homeParams(page)), () => api.getPosts(homeParams(page)));
      }

      // 各板块第一页
      const categoryList = await cache('categories', () => api.getCategories());
      const names = Array.isArray(categoryList) && categoryList.length
        ? categoryList.map((c) => c.name)
        : ['表白墙', '失物招领', '二手交易', '吐槽', '问答', '求助', '其他'];
      for (const category of names) {
        const params = { category, page: 1, pageSize: PAGE_SIZE, sort: 'new', excludePinned: 1 };
        await cache(makeQueryKey('posts', params), () => api.getPosts(params));
      }

      // 帖子详情也提前落本地，未点开过的帖子同样可直接秒开
      const latest = Array.isArray(first?.posts) ? first.posts : [];
      for (const post of latest.slice(0, 20)) {
        await cache(`post:${post.id}`, () => api.getPost(post.id));
      }

      // 已登录用户：私信中心、群资料与群聊天记录一并缓存到本机
      if (localStorage.getItem('token')) {
        const groups = await cache('hub:groups', () => api.getGroups());
        await cache('hub:conversations', () => api.getConversations());
        for (const group of (Array.isArray(groups) ? groups : []).slice(0, SOCIAL_LIMIT)) {
          await cache(makeQueryKey('group', { id: group.id }), () => api.getGroup(group.id));
          await cache(makeQueryKey('group-messages', { id: group.id }), () => api.getGroupMessages(group.id));
        }
      }
    } catch { /* 弱网中断不阻塞页面，下次再补齐 */ }

    // 只预热自有静态分包，不主动下载任何媒体文件
    import('./pages/PostDetail.jsx');
    import('./pages/CreatePost.jsx');
    import('./pages/Profile.jsx');
    import('./pages/Activities.jsx');
    import('./pages/MessagesHub.jsx');
  };

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(() => { run(); }, { timeout: 3000 });
  } else {
    setTimeout(run, 1500);
  }
}
