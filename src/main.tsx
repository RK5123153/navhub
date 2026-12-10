import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AdminProvider } from './store/useAdmin';
import './index.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('找不到 #root 挂载点，请检查 index.html');
}

createRoot(container).render(
  <StrictMode>
    {/*
      AdminProvider 包在最外层：身份判断与「管理员登录」弹窗要在
      App 之下也存在，否则子组件没法用闸门。
    */}
    <AdminProvider>
      <App />
    </AdminProvider>
  </StrictMode>,
);

/**
 * 注册 Service Worker，让用户能装到主屏幕、断网也能打开。
 *
 * 只在生产构建里注册：开发时注册 SW 会缓存旧的模块资源，
 * 造成「改了代码但页面没变」的假象，浪费大量排查时间。
 *
 * 失败静默忽略：SW 装不上只是失去离线能力，不该影响正常使用。
 */
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((registration) => {
        /**
         * 把本页实际加载过的静态资源报给 SW 预热缓存。
         *
         * 为什么需要：Vite 产物文件名带内容 hash，SW 安装时无从得知这些名字。
         * 只缓存 index.html 的话，用户「打开一次后立刻断网」会拿到 HTML 却拿不到 JS，
         * 页面直接白屏——比不做离线更糟。
         *
         * 用 performance.getEntriesByType('resource') 采集实际加载过的资源，
         * 因此不会缓存到不存在的文件，也不会漏掉当前这一版的 bundle。
         */
        const reportAssets = () => {
          const worker =
            registration.active ?? registration.waiting ?? registration.installing;
          if (!worker) {
            return;
          }
          const urls = performance
            .getEntriesByType('resource')
            .map((entry) => entry.name)
            .filter((name) => name.startsWith(window.location.origin))
            .filter((name) => /\.(?:js|css|webmanifest|png|svg|woff2?)(?:\?|$)/i.test(name));
          if (urls.length > 0) {
            worker.postMessage({ type: 'navhub:report-assets', urls });
          }
        };

        // SW 首次安装时 active 可能还是 null，等它就绪再报一次。
        if (registration.active) {
          reportAssets();
        } else {
          navigator.serviceWorker.ready.then(reportAssets).catch(() => undefined);
        }
      })
      .catch(() => undefined);
  });
}
