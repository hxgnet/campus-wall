import { api } from './api.js';
import { makeQueryKey, prefetchQuery, isCacheEnabled } from './queryCache.js';

let started = false;
const LAST_KEY = 'campus-wall:light-prefetch-at';
const REFRESH_GAP = 30 * 60 * 1000;

function loadLast() {
  try { return Number(localStorage.getItem(LAST_KEY) || 0); } catch { return 0; }
}
function saveLast() {
  try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch {}
}
function idle() {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      window.requestIdleCallback(resolve, { timeout: 2500 });
    } else {
      setTimeout(resolve, 1200);
    }
  });
}

export function prefetchAppData() {
  if (started) return;
  started = true;

  const run = async () => {
    if (Date.now() - loadLast() < REFRESH_GAP) return;

    // 只预热首页真正需要的少量公开数据，不在后台批量拉取私信、群聊和媒体。
    const tasks = [
      prefetchQuery(makeQueryKey('posts', {
        category: 'all', page: 1, pageSize: 20, sort: 'new', excludePinned: 1,
      }), () => api.getPosts({
        category: 'all', page: 1, pageSize: 20, sort: 'new', excludePinned: 1,
      }), { maxAge: 5 * 60 * 1000 }),
      prefetchQuery('posts:pinned', () => api.getPinnedPosts(), { maxAge: 10 * 60 * 1000 }),
      prefetchQuery('categories', () => api.getCategories(), { maxAge: 60 * 60 * 1000 }),
    ];

    if (isCacheEnabled('activities')) {
      const params = { category: '活动', page: 1, pageSize: 5, sort: 'new' };
      tasks.push(prefetchQuery(makeQueryKey('posts', params), () => api.getPosts(params), {
        maxAge: 5 * 60 * 1000,
      }));
    }

    await Promise.allSettled(tasks);
    saveLast();

    // 页面分包只在空闲时预热，避免抢占首屏网络。
    await idle();
    import('./pages/PostDetail.jsx');
    import('./pages/Profile.jsx');
    import('./pages/Activities.jsx');
    import('./pages/MessagesHub.jsx');
  };

  // 先让首屏完成，再启动轻量预热。
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(() => run(), { timeout: 10000 });
  } else {
    setTimeout(run, 10000);
  }
}
