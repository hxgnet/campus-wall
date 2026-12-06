import { api } from './api.js';
import { makeQueryKey, prefetchQuery } from './queryCache.js';

let started = false;

// 空闲时预取首页各板块与常用页面数据，并预热图片与路由分包，减少进入页面时的等待
export function prefetchAppData() {
  if (started) return;
  started = true;
  const run = () => {
    const categories = ['表白墙', '失物招领', '二手交易', '吐槽', '问答', '求助', '其他'];
    const sorts = ['new', 'hot'];
    const homeParams = (sort, page) => ({ category: 'all', page, pageSize: 20, sort, excludePinned: 1 });
    const jobs = [
      prefetchQuery('categories', () => api.getCategories()),
      prefetchQuery('posts:pinned', () => api.getPinnedPosts()),
      prefetchQuery('posts:hot', () => api.getHotPosts()),
      prefetchQuery(makeQueryKey('posts', { category: '活动', page: 1, pageSize: 5, sort: 'new' }),
        () => api.getPosts({ category: '活动', page: 1, pageSize: 5, sort: 'new' })),
    ];
    // 首页前 3 页（最新 / 热门）
    sorts.forEach((sort) => {
      [1, 2, 3].forEach((page) => {
        jobs.push(prefetchQuery(makeQueryKey('posts', homeParams(sort, page)), () => api.getPosts(homeParams(sort, page))));
      });
    });
    // 每个板块前 2 页
    categories.forEach((category) => {
      [1, 2].forEach((page) => {
        const params = { category, page, pageSize: 20, sort: 'new', excludePinned: 1 };
        jobs.push(prefetchQuery(makeQueryKey('posts', params), () => api.getPosts(params)));
      });
    });

    Promise.all(jobs).then((results) => {
      const urls = [];
      const postIds = [];
      results.forEach((data) => {
        (data?.posts || []).forEach((post) => {
          if (postIds.length < 4) postIds.push(post.id);
          (post.media || []).forEach((m) => { if (m && m.url) urls.push(m.url); });
        });
      });
      urls.slice(0, 80).forEach((url) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      });
      // 预热前几篇帖子详情
      postIds.slice(0, 4).forEach((id) => prefetchQuery(`post:${id}`, () => api.getPost(id)));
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
