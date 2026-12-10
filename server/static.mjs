import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

/**
 * 生产期的静态资源托管。
 *
 * ## 为什么生产期由 Node 托管而不是交给 Nginx 之类
 *
 * 这个应用是**单文件自托管**：用户在自己电脑上跑一个 Node 进程，
 * 不想再装反向代理。开发期用 Vite dev server 托管前端，生产期就把
 * `dist/` 交给这个进程——同源意味着 Cookie 同源、鉴权不需要额外配置。
 *
 * ## 路径穿越防护
 *
 * `resolve` 之后再检查是否仍位于根目录内。少这一步，
 * 一个 `GET /../../.ssh/id_rsa` 就能把服务器上的任意文件读出来。
 */

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * 把 URL 路径映射到 dist/ 里的文件。
 *
 * 返回 null 表示路径非法（穿越出根目录）。找不到文件时回退到 index.html：
 * 这是单页应用，站内地址都是 hash 路由，刷新任何路径都应该回到首页。
 */
export function resolveStaticFile(rootDir, urlPath) {
  const root = resolve(rootDir);
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const candidate = resolve(join(root, normalize(decoded)));
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    return null;
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return candidate;
  }
  const index = join(root, 'index.html');
  return existsSync(index) ? index : null;
}

/** 发送一个静态文件。 */
export function sendStaticFile(res, filePath) {
  const type = CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  const stat = statSync(filePath);
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    // 带 hash 的产物可以长缓存；index.html 绝不能缓存，否则更新后用户拿到旧壳。
    'Cache-Control': filePath.endsWith('index.html')
      ? 'no-cache'
      : 'public, max-age=31536000, immutable',
  });
  createReadStream(filePath).pipe(res);
}
