import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base 使用相对路径：构建产物可以直接丢到任意子目录或静态托管上打开。
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});
