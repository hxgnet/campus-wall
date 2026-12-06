import { api } from './api.js';
import { makeQueryKey, prefetchQuery } from './queryCache.js';

let started = false;

// 空闲时预取首页各板块与常用页面数据，并预热图片与路由分包，减少进入页面时的等待
export function prefetchAppData() {
  if (started) return;
  started = true;
  const run = () => {
    const categories = ['表白墙', '失物招领', '二手交易', '吐槽', '问答', '求助', '其他'];
    const jobs = [
      prefetchQuery('categories', () => api.getCategories()),
      prefetchQuery('posts:pinned', () => api.getPinnedPosts()),
      prefetchQuery(makeQueryKey('posts', { category: 'all', page: 1, pageSize: 20, sort: 'new', excludePinned: 1 }),
        () => api.getPosts({ category: 'all', page: 1, pageSize: 20, sort: 'new', excludePinned: 1 })),
      prefetchQuery(makeQueryKey('posts', { category: 'all', page: 1, pageSize: 20, sort: 'hot', excludePinned: 1 }),
        () => api.getPosts({ category: 'all', page: 1, pageSize: 20, sort: 'hot', excludePinned: 1 })),
      prefetchQuery(makeQueryKey('posts', { category: '活动', page: 1, pageSize: 5, sort: 'new' }),
        () => api.getPosts({ category: '活动', page: 1, pageSize: 5, sort: 'new' })),
      ...categories.map((category) => prefetchQuery(
        makeQueryKey('posts', { category, page: 1, pageSize: 20, sort: 'new', excludePinned: 1 }),
        () => api.getPosts({ category, page: 1, pageSize: 20, sort: 'new', excludePinned: 1 })
      )),
    ];

    Promise.all(jobs).then((results) => {
      const urls = [];
      results.forEach((data) => {
        (data?.posts || []).forEach((post) => {
          (post.media || []).forEach((m) => { if (m && m.url) urls.push(m.url); });
        });
      });
      urls.slice(0, 30).forEach((url) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      });
    }).catch(() => {});

    // 预热常用页面的代码分包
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
