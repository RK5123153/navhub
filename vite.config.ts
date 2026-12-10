import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base 使用相对路径：构建产物可以直接丢到任意子目录或静态托管上打开。
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    // 开发期把 /api 转发给本地 Node 后端。
    // 走代理而不是让前端直连 8787，是为了让浏览器看到的始终是**同源**请求：
    // 会话 Cookie 才能正常带上，也不需要在后端额外放开 CORS。
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
});
