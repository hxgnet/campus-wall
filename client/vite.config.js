import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 构建版本号：每次 build 生成一个新值，注入到 index.html。
// WebView 套壳 APP（WebIntoApp）靠它判断线上是否有新版本，实现网址更新后 APP 同步刷新。
const APP_VERSION = String(Date.now());

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'inject-app-version',
      transformIndexHtml(html) {
        // 把 index.html 里的 %%APP_VERSION%% 占位符替换为本次构建版本号（带引号）
        return html.replace(/%%APP_VERSION%%/g, JSON.stringify(APP_VERSION));
      },
    },
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
  },
});
