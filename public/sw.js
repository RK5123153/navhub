/*
 * 拾页 NavHub 的 Service Worker：只做「应用外壳」缓存，让用户断网也能打开。
 *
 * ## 为什么必须谨慎处理缓存
 *
 * 这是一个**数据存在 localStorage** 的应用，用户对「我的数据」非常敏感。
 * SW 缓存里只有 HTML / JS / CSS 这些静态资源，绝不能缓存任何用户数据——
 * 而用户数据本来也不会进 SW（它只在 localStorage 里）。
 *
 * ## 为什么用 network-first
 *
 * cache-first 会在用户清缓存后仍然拿到旧版本前端代码，
 * 导致「我明明更新了却看不到新功能」且用户无法自行解决。
 * network-first + 离线回退缓存是这类工具型应用更稳妥的选择：
 * 有网时永远拿最新，没网时才用缓存。
 */

const CACHE_NAME = 'navhub-shell-v2';

/** 外壳资源：这些是断网时也必须能拿到的。 */
const SHELL_ASSETS = ['./', './index.html', './manifest.webmanifest'];

/**
 * 带内容 hash 的构建产物匹配模式。
 *
 * 只有这些资源会随版本更替产生「上一版的残留」：Vite 产物名带 hash，
 * 新版本上线后旧 hash 文件再也不会被请求，但它们会一直躺在同名缓存里。
 * 只清理这一类，避免误删 fetch 处理器顺手缓存的导航请求等仍有用的条目。
 */
const HASHED_ASSET_PATTERN = /\.(?:js|css|webmanifest|png|svg|woff2?)(?:\?|$)/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      // 安装失败不能阻塞：某个资源拿不到时宁可不做离线缓存，也不能让 SW 装不上。
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

/**
 * 接收页面主动上报的静态资源清单，写入缓存。
 *
 * 为什么需要这一步：Vite 产物文件名带内容 hash（如 index-DLpn01CP.js），
 * SW 安装时无从得知这些名字。如果只缓存 index.html，用户「打开一次后立刻断网」
 * 会拿到 HTML 却拿不到 JS，页面直接白屏——比不做离线更糟（用户会以为应用坏了）。
 *
 * 清单由 main.tsx 用 performance.getEntriesByType('resource') 采集后上报，
 * 因此 SW 不需要猜文件名，也不会缓存到过期资源。
 *
 * ## 为什么必须顺手清理旧条目
 *
 * CACHE_NAME 是跨构建不变的固定字符串，而 Vite 每次构建都会产出新的 hash 文件名。
 * 结果是同名缓存里会永久堆积历次版本的产物：用户每更新一次就多一份死资源，
 * 永远不会被请求、也永远不会被清掉（activate 只删「其他名字」的缓存）。
 *
 * 这里以「本次上报的清单 + 外壳资源」为准，删掉缓存里其余的带 hash 产物。
 * 判定口径是「不在本次清单里」，不是「比本次清单旧」，因为 SW 无从得知构建顺序；
 * 而当前页面已经加载完成，它上报的就是当前版本实际用到的资源。
 */
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'navhub:report-assets' || !Array.isArray(data.urls)) {
    return;
  }
  const reported = data.urls.filter(
    (url) => typeof url === 'string' && url.startsWith(self.location.origin),
  );
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        const keep = new Set(SHELL_ASSETS.map((asset) => new URL(asset, self.location.href).href));
        reported.forEach((url) => keep.add(url));

        const requests = await cache.keys();
        await Promise.all(
          requests
            .filter((request) => {
              const href = request.url;
              return HASHED_ASSET_PATTERN.test(href) && !keep.has(href);
            })
            .map((request) => cache.delete(request)),
        );

        await Promise.all(reported.map((url) => cache.add(url).catch(() => undefined)));
      })
      .catch(() => undefined),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // 只处理 GET；POST 等一律直连。
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // 跨域资源（字体等）不拦截：缓存它们会引入无意义的配额占用，
  // 且离线时字体失败有系统降级，不影响可用性。
  if (url.origin !== self.location.origin) {
    return;
  }

  // 接口响应**绝不**进缓存。
  //
  // 改造后 /api/* 返回的是用户数据（收藏、分类、快照列表）。缓存它会造成两个问题：
  // ① 用户看到的收藏是过期的，却没有任何提示；
  // ② 登出之后设备上仍留着上一个会话的数据。
  // 离线时的只读副本由 IndexedDB 单独管理，不走 SW 缓存。
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        // 成功时顺手更新缓存，让下次离线能拿到这一版。
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => undefined);
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) {
          return cached;
        }
        // 导航请求（打开页面）没命中缓存时回退到首页外壳：
        // 用户可能收藏了某个站内地址，断网时至少能看到应用界面而不是浏览器错误页。
        if (request.mode === 'navigate') {
          const shell = await caches.match('./index.html');
          if (shell) {
            return shell;
          }
        }
        throw new Error('离线且没有缓存');
      }),
  );
});
