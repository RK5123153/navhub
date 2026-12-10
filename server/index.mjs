import { createServer } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasCsrfHeader, readSession, resolvePassword } from './auth.mjs';
import { openDatabase, runMigrations } from './db.mjs';
import { sendError, sendJson } from './http.mjs';
import { createRouter, registerRoutes } from './routes.mjs';
import { resolveStaticFile, sendStaticFile } from './static.mjs';

/**
 * NavHub 服务端入口。
 *
 * 启动顺序是有讲究的：先建库 → 跑迁移 → 解析口令 → 才开 HTTP。
 * 反过来的话，第一个请求可能落在没建表的库上。
 *
 * ## 访问模型：读公开，写要管理员（方案 §3）
 *
 * 游客不需要登录就能浏览全部收藏；任何会改动数据的操作都要管理员会话。
 * 整个应用只有**一个**管理员账号，所以「有没有会话」= 「是不是管理员」。
 *
 * ## 监听地址的硬规则（D12）
 *
 * 默认只监听 127.0.0.1。绑定 0.0.0.0（局域网访问）时**必须**由环境变量
 * 显式提供口令。
 *
 * 这条规则的理由在「读公开」之后变了：现在**读本来就是敞开的**，
 * 这条规则保护的是**管理员权限**——自动生成的管理员口令只打印一次，
 * 用户很可能已经错过了，那就没人能改数据了。
 * （真忘了可以删掉 data/.auth 重启，会重新生成一把新的；口令文件与库文件是分开的。）
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(HERE, '..');

const DATA_DIR = resolve(process.env.NAVHUB_DATA_DIR ?? join(PROJECT_ROOT, 'data'));
const BACKUP_DIR = join(DATA_DIR, 'backups');
const DB_FILE = join(DATA_DIR, 'navhub.db');
const AUTH_FILE = join(DATA_DIR, '.auth');
/** 管理员公钥库。**只有公钥**——私钥在用户自己手里，不在服务器上。 */
const ADMIN_KEYS_FILE = join(DATA_DIR, 'admin-keys.json');
const DIST_DIR = resolve(process.env.NAVHUB_DIST_DIR ?? join(PROJECT_ROOT, 'dist'));
/** 设计文档目录：接口参考页与 OpenAPI 规范放在 docs/api/ 下（生成物）。 */
const DOCS_DIR = resolve(process.env.NAVHUB_DOCS_DIR ?? join(PROJECT_ROOT, 'docs'));
/**
 * Scalar（OpenAPI 参考渲染器）的浏览器端 bundle。
 *
 * 走**本地**而不是 CDN：局域网部署常���处在到不了 jsdelivr 的网络里，
 * 而这份文件已经随 npm 依赖装在本地了。自己写一份表格页等于重复造轮子，
 * 用官方的又不用依赖 CDN —— 两头都占。
 */
const SCALAR_BUNDLE = join(
  PROJECT_ROOT,
  'node_modules',
  '@scalar',
  'api-reference',
  'dist',
  'browser',
  'standalone.js',
);

const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? 8787);

async function main() {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(BACKUP_DIR, { recursive: true });

  const db = openDatabase(DB_FILE);
  runMigrations(db);
  // 清掉过期会话：它们已经没有任何用处，却会一直占着表。
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  // 回收站里的东西最多留 30 天：再久之前删的，用户早就忘了它是什么，
  // 留着只是占地方。清理在启动时做一次就够了。
  db.prepare('DELETE FROM bookmarks WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(
    Date.now() - 30 * 24 * 60 * 60 * 1000,
  );

  const passwordRecord = await resolvePassword(AUTH_FILE);

  if (HOST === '0.0.0.0' && !process.env.NAVHUB_PASSWORD) {
    console.error(
      '[NavHub] 拒绝启动：绑定 0.0.0.0（局域网访问）必须显式设置环境变量 NAVHUB_PASSWORD。\n' +
        '        读现在是公开的，但这条规则保护的是**管理员权限**：自动生成的\n' +
        '        管理员口令只打印一次，错过之后就没人能改这台机器上的数据了。\n' +
        '        例：NAVHUB_PASSWORD=你的口令 HOST=0.0.0.0 npm start\n' +
        '        （真忘了可以删掉 data/.auth 重启，会重新生成一把新的）',
    );
    process.exit(1);
  }

  const ctx = {
    db,
    dbFile: DB_FILE,
    backupDir: BACKUP_DIR,
    adminKeysFile: ADMIN_KEYS_FILE,
    docsDir: DOCS_DIR,
    scalarBundle: SCALAR_BUNDLE,
    passwordRecord,
    cookieSecure: process.env.NAVHUB_COOKIE_SECURE === '1',
  };

  const router = createRouter();
  registerRoutes(router, ctx);

  const server = createServer((req, res) => {
    handle(req, res, router, ctx).catch((error) => {
      console.error('[NavHub] 请求处理失败：', error);
      if (!res.headersSent) {
        sendError(res, 500, 'internal-error', '服务器出错了，请看后端日志。');
      } else {
        res.end();
      }
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(`[NavHub] 已启动：http://${HOST}:${PORT}`);
    console.log(`[NavHub] 数据文件：${DB_FILE}`);
    console.log('[NavHub] 访问模型：读公开（游客免登录），写操作需要管理员会话。');
    console.log('[NavHub] 管理员密钥：npm run admin:keygen 生成（私钥只在你手里，服务器只存公钥）');
    if (passwordRecord.generated) {
      console.log(`[NavHub] 自动生成的管理员口令：${passwordRecord.password}`);
      console.log('[NavHub] （已写入 data/.auth；建议自己改成 NAVHUB_PASSWORD 环境变量）');
    }
    if (!existsSync(DIST_DIR)) {
      console.log('[NavHub] 未找到 dist/，当前只提供 API。开发期请用 npm run dev 打开前端。');
    }
  });
}

/** 分发请求：API 走路由，其余走静态托管。 */
async function handle(req, res, router, ctx) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    await handleApi(req, res, url, router, ctx);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendError(res, 405, 'method-not-allowed', '不支持的请求方法。');
    return;
  }

  const file = resolveStaticFile(DIST_DIR, pathname);
  if (!file) {
    sendError(res, 404, 'not-found', '找不到这个页面。');
    return;
  }
  sendStaticFile(res, file);
}

/**
 * API 分发：路由匹配 → 鉴权 → CSRF → 处理器。
 *
 * ## 为什么顺序改了
 *
 * 改造前是「先鉴权、后匹配路由」：那时未登录的人不该知道有哪些接口。
 * 现在**读是公开的**，必须先匹配出这条路由才知道它要不要管理员，
 * 所以顺序倒了过来。
 *
 * 鉴权失败返回的 code 固定是 `admin-required`：前端据此弹「管理员登录」
 * 框，而不是把它当成普通错误弹一个 toast。
 */
async function handleApi(req, res, url, router, ctx) {
  const pathname = url.pathname;

  const route = router.routes.find(
    (item) => item.method === req.method && item.regex.test(pathname),
  );
  if (!route) {
    sendError(res, 404, 'route-not-found', '接口不存在。');
    return;
  }

  // 鉴权：读公开，写要管理员。整个应用只有一个管理员账号，
  // 所以「有没有会话」就等于「是不是管理员」。
  if (route.auth === 'admin' && !readSession(ctx.db, req)) {
    sendError(res, 401, 'admin-required', '这个操作需要管理员登录。');
    return;
  }

  // CSRF：所有写请求必须带自定义头。跨站表单无法设置自定义头，
  // 因此带上这个头的请求一定来自本应用自己的页面。
  const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
  if (isWrite && !hasCsrfHeader(req)) {
    sendError(res, 403, 'missing-csrf-header', '请求缺少 X-NavHub-Request 头，已拒绝。');
    return;
  }

  const match = route.regex.exec(pathname);
  const params = {};
  route.names.forEach((name, index) => {
    params[name] = decodeURIComponent(match[index + 1]);
  });

  try {
    // 参数挂回原对象而不是展开复制：req.socket 这类原型上的属性
    // 展开复制会丢掉（登录限速要靠它取 IP）。
    req.params = params;
    req.parsedUrl = url;
    await route.handler(req, res, params);
  } catch (error) {
    const status = error?.status ?? 500;
    const code = error?.code ?? 'internal-error';
    const message = status === 500 ? '服务器出错了，请看后端日志。' : error.message;
    if (status === 500) {
      console.error('[NavHub] 接口异常：', error);
    }
    sendError(res, status, code, message);
  }
}

main().catch((error) => {
  console.error('[NavHub] 启动失败：', error);
  process.exit(1);
});
