import { api } from './api.js';
import { makeQueryKey, prefetchQuery } from './queryCache.js';

let started = false;

// 本地优先的预缓存：
// 1. 数据写入手机本地缓存（localStorage + 内存），页面优先读本地
// 2. 只有本地缺失或超过有效期时才请求后端，避免反复调用数据库和存储
// 3. 限制并发为 2，不预下载图片，减少带宽与服务器压力
const MINUTE = 60 * 1000;

function runLimited(tasks, limit = 2) {
  let index = 0;
  const worker = async () => {
    while (index < tasks.length) {
      const task = tasks[index];
      index += 1;
      try { await task(); } catch { /* 单个失败不影响其他任务 */ }
    }
  };
  return Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

export function prefetchAppData() {
  if (started) return;
  started = true;

  const run = () => {
    const jobs = [];
    const add = (key, fetcher, maxAge) => jobs.push(() => prefetchQuery(key, fetcher, { maxAge }));

    add('categories', () => api.getCategories(), 60 * MINUTE);
    add('posts:pinned', () => api.getPinnedPosts(), 30 * MINUTE);
    add('posts:hot', () => api.getHotPosts(), 15 * MINUTE);

    const home = { category: 'all', page: 1, pageSize: 20, sort: 'new', excludePinned: 1 };
    add(makeQueryKey('posts', home), () => api.getPosts(home), 10 * MINUTE);

    const activities = { category: '活动', page: 1, pageSize: 5, sort: 'new' };
    add(makeQueryKey('posts', activities), () => api.getPosts(activities), 15 * MINUTE);

    // 按需补齐：只有本地没有该板块缓存时才会真正发请求
    ['表白墙', '失物招领', '二手交易', '吐槽', '问答', '求助', '其他'].forEach((category) => {
      const params = { category, page: 1, pageSize: 20, sort: 'new', excludePinned: 1 };
      add(makeQueryKey('posts', params), () => api.getPosts(params), 10 * MINUTE);
    });

    runLimited(jobs, 2);

    // 只预热前端代码分包（自有静态资源），不请求任何媒体文件
    import('./pages/PostDetail.jsx');
    import('./pages/CreatePost.jsx');
    import('./pages/Profile.jsx');
    import('./pages/Activities.jsx');
    import('./pages/MessagesHub.jsx');
  };

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    setTimeout(run, 1500);
  }
}
