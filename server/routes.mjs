import { readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { STORE_VERSION, UNCATEGORIZED_ID } from '../shared/constants.mjs';
import {
  addBookmark,
  addCategory,
  bulkAction,
  deleteCategory,
  getBookmark,
  getJsonSetting,
  getSetting,
  loadBookmarks,
  loadCategories,
  loadStore,
  loadStats,
  loadTagCounts,
  purgeBookmark,
  recordVisit,
  renameCategory,
  reorderBookmarks,
  replaceStore,
  restoreBookmark,
  searchBookmarks,
  setBookmarkTags,
  setJsonSetting,
  setSetting,
  softDeleteBookmark,
  toggleFavorite,
  updateBookmark,
  StoreError,
} from './store.mjs';
import { readJsonBody, sendError, sendJson, sendNoContent } from './http.mjs';
import {
  clearLoginFailures,
  clearSessionCookie,
  createSession,
  destroySession,
  loginRateLimit,
  readSession,
  recordLoginFailure,
  sessionCookie,
  verifyPassword,
} from './auth.mjs';
import { createSnapshot, deleteSnapshot, listSnapshots, rollbackSnapshot } from './snapshots.mjs';
import { checkLinks } from './links.mjs';
import { getFavicon, makeDomainChecker } from './favicon.mjs';
import { buildBookmarksHtml } from './bookmarks-html.mjs';
import {
  addKey,
  issueChallenge,
  listKeys,
  recoverAdminAccess,
  revokeKey,
  verifyChallengeSignature,
} from './admin-keys.mjs';
import { createPublicKey } from 'node:crypto';

/**
 * API 路由表。
 *
 * ## 为什么路由层不写 SQL
 *
 * 数据访问全部收在 store.mjs。这里只处理三件事：解析参数、调用领域函数、
 * 把结果翻译成 HTTP 响应（状态码 + JSON）。好处是换数据库驱动时
 * 只需要动 store.mjs，路由与前端契约一个字都不用改。
 *
 * ## 契约约定（方案 §6）
 *
 * - 错误统一 `{ error: { code, message } }`，message 是**用户看得懂的中文**，
 *   前端 toast 直接显示它。
 * - 时间一律 epoch ms。
 * - 判重键是 `normalizeUrl(url)` 的完整结果。
 */

const SNAPSHOT_REASONS = new Set(['before-import', 'before-bulk-delete', 'before-reset', 'manual']);

/**
 * 路由的权限标记。
 *
 * - `public`：不需要会话，游客也能调。
 * - `admin`：需要管理员会话。
 *
 * @typedef {'public' | 'admin'} RouteAuth
 */

/**
 * 简易路由器：路径里 :name 的段会被解析成参数。
 *
 * ## 权限默认规则（方案 §3.1）
 *
 * **读公开，写要管理员。** GET/HEAD 默认 `public`，其余方法默认 `admin`，
 * 只有显式声明才覆盖。
 *
 * 为什么用「默认 admin」而不是「默认 public + 白名单」：
 * 白名单要有人维护，而新增接口时**忘了加进白名单**的后果是
 * 某个写接口对游客敞开——这是安全漏洞。反过来（默认 admin，
 * 新接口天生受保护，漏标只会让它对游客不可用）最坏情况只是
 * 功能用不了，不会漏权限。
 *
 * @param {{ auth?: 'public' | 'admin' }} [options]
 */
export function createRouter() {
  const routes = [];
  const add = (method, path, handler, options = {}) => {
    const names = [];
    const pattern = path
      .split('/')
      .map((segment) => {
        if (!segment.startsWith(':')) {
          return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
        names.push(segment.slice(1));
        return '([^/]+)';
      })
      .join('/');
    const isRead = method === 'GET' || method === 'HEAD';
    const auth = options.auth ?? (isRead ? 'public' : 'admin');
    routes.push({ method, regex: new RegExp(`^${pattern}$`), names, handler, auth });
  };
  return { add, routes };
}

/** 是否为「库为空」：没有任何收藏，且除兜底分类外没有别的分类。 */
function isLibraryEmpty(db) {
  const bookmarks = db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n ?? 0;
  const categories =
    db
      .prepare('SELECT COUNT(*) AS n FROM categories WHERE id != ?')
      .get(UNCATEGORIZED_ID).n ?? 0;
  return bookmarks === 0 && categories === 0;
}

/** 读取当前的用户设置集合（主题 / 单词进度 / 引导状态）。 */
function readUserSettings(db) {
  return {
    theme: getSetting(db, 'theme', 'light'),
    words: getJsonSetting(db, 'words.mastered', []),
    /** 单词复习进度：{ 单词: { stage, nextReviewAt } }。 */
    wordsReview: getJsonSetting(db, 'words.review', {}),
    onboardingSeen: getSetting(db, 'onboardingSeen', '0') === '1',
    themeId: getSetting(db, 'themeId', null),
    homeModules: getJsonSetting(db, 'home.modules', null),
  };
}

/** 把用户设置写回库里（只写请求里显式带了的字段）。 */
function writeUserSettings(db, payload) {
  if (typeof payload.theme === 'string' && (payload.theme === 'light' || payload.theme === 'dark')) {
    setSetting(db, 'theme', payload.theme);
  }
  if (Array.isArray(payload.words)) {
    setJsonSetting(
      db,
      'words.mastered',
      payload.words.filter((item) => typeof item === 'string'),
    );
  }
  if (payload.wordsReview && typeof payload.wordsReview === 'object') {
    setJsonSetting(db, 'words.review', payload.wordsReview);
  }
  if (typeof payload.onboardingSeen === 'boolean') {
    setSetting(db, 'onboardingSeen', payload.onboardingSeen ? '1' : '0');
  }
  if (typeof payload.themeId === 'string' || payload.themeId === null) {
    setSetting(db, 'themeId', payload.themeId ?? '');
  }
  if (payload.homeModules !== undefined) {
    setJsonSetting(db, 'home.modules', payload.homeModules);
  }
}

/**
 * 注册全部 API 路由。
 *
 * ctx 由 index.mjs 注入：数据库连接、口令记录、目录路径、
 * 以及「重开数据库」的能力（回滚快照时要用）。
 */
export function registerRoutes(router, ctx) {
  const { db } = ctx;

  /* ───────────── 鉴权 ───────────── */

  /**
   * 当前身份。
   *
   * 整个应用只有**一个**管理员账号，所以「有没有会话」就等于「是不是管理员」，
   * 不需要角色表。游客拿到的是 `{ isAdmin: false }`——读照样放行。
   */
  // @api 查当前身份 | 有会话就是管理员，没有就是游客。游客照样能调所有读接口。
  router.add('GET', '/api/auth/session', (req, res) => {
    sendJson(res, 200, { isAdmin: readSession(db, req) !== null });
  });

  /**
   * 发起签名挑战。
   *
   * 密钥登录的第一步：服务端给一个一次性 nonce，浏览器用私钥签它。
   * nonce 两分钟过期、用掉即废，所以签名不能重放。
   */
  // @api 取一个一次性签名挑战 | 私钥登录的第一步。返回 32 字节随机 nonce 与它的 challengeId；nonce 用掉即废、2 分钟过期，所以签名不能重放。
  router.add('POST', '/api/auth/challenge', (req, res) => {
    sendJson(res, 200, issueChallenge());
  }, { auth: 'public' });

  /**
   * 用签名换会话。
   *
   * 验签通过才建会话——这与口令登录是等价的强度，但私钥不用过网。
   */
  // @api 验签换管理员会话 | 把私钥对 nonce 的签名回传，服务端用公钥验签，通过则下发会话 Cookie。私钥全程不经过网络。
  // @body challengeId: 挑战 id
  // @body signature: base64 的 64 字节 Ed25519 签名
  router.add('POST', '/api/auth/verify', async (req, res) => {
    const body = await readJsonBody(req);
    const result = verifyChallengeSignature(ctx.adminKeysFile, body.challengeId, body.signature);
    if (!result.ok) {
      // 区分「没验过」和「服务器上根本没有这把钥匙」：
      // 后者通常是拿错了机器上生成的密钥，得说清楚。
      const message =
        result.reason === 'no-keys'
          ? '这台服务器上还没有登记任何管理员密钥。'
          : result.reason === 'no-matching-key'
            ? '签名没通过校验：这台服务器上没有登记对应的公钥（密钥可能是另一台机器生成的）。'
            : result.reason === 'challenge-expired'
              ? '登录请求已过期，请重试。'
              : '签名没通过校验，请重试。';
      sendError(res, 401, 'bad-signature', message);
      return;
    }
    const token = createSession(db);
    res.setHeader('Set-Cookie', sessionCookie(token, ctx.cookieSecure));
    sendJson(res, 200, { isAdmin: true, keyId: result.keyId });
  }, { auth: 'public' });

  /**
   * 用恢复码换一把新密钥。
   *
   * 私钥丢了时的救命通道：恢复码能铸出一把新密钥（旧的全部吊销）。
   * 它是一把 bearer token，所以按口令登录那样限速。
   */
  // @api 用恢复码换一把新密钥 | 私钥丢了时的救命通道。恢复码正确则吊销全部旧公钥、生成新密钥对，并把新私钥返回一次（只此一次）。所有已有会话同时作废。
  // @body code: 生成密钥时打印的 32 位十六进制恢复码
  router.add('POST', '/api/auth/recover', async (req, res) => {
    const ip = req.socket?.remoteAddress ?? 'unknown';
    const waitSeconds = loginRateLimit(ip);
    if (waitSeconds > 0) {
      sendError(res, 429, 'too-many-attempts', `尝试次数过多，请 ${waitSeconds} 秒后再试。`);
      return;
    }
    const body = await readJsonBody(req);
    try {
      const result = await recoverAdminAccess(ctx.adminKeysFile, body.code);
      clearLoginFailures(ip);
      // 换密钥 = 换人接手：把已有会话全部作废，旧的管理员凭证不许继续用。
      db.exec('DELETE FROM sessions');
      sendJson(res, 200, { keyId: result.key.id, privateKeyPem: result.privateKeyPem });
    } catch (error) {
      recordLoginFailure(ip);
      sendError(res, 401, 'bad-recovery-code', error.message || '恢复码不对。');
    }
  }, { auth: 'public' });

  /**
   * 列出已登记的管理员公钥。
   *
   * 多设备就是多登记几把公钥；哪把泄露了单独吊销哪把。
   */
  // @api 列出已登记的管理员公钥 | 每台设备一把公钥，可以单独吊销。只返回公钥，私钥不在服务器上。
  router.add('GET', '/api/auth/keys', (req, res) => {
    sendJson(res, 200, { keys: listKeys(ctx.adminKeysFile) });
  });

  /** 登记一把新公钥（另一台设备）。 */
  // @api 登记一把新的管理员公钥 | 为另一台设备登记公钥。登记后那台设备就能用它的私钥登录。多设备场景下按设备各登记一把。
  // @body publicKeyPem: SPKI 格式的 PEM 公钥
  // @body label: 给人看的名字
  router.add('POST', '/api/auth/keys', async (req, res) => {
    const body = await readJsonBody(req);
    if (typeof body.publicKeyPem !== 'string' || !body.publicKeyPem.includes('BEGIN PUBLIC KEY')) {
      sendError(res, 400, 'invalid-public-key', '这不是一把公钥。');
      return;
    }
    try {
      // 先验一下公钥本身是不是合法的 Ed25519 公钥，别把坏数据存进去。
      createPublicKey(body.publicKeyPem);
    } catch {
      sendError(res, 400, 'invalid-public-key', '公钥格式不对。');
      return;
    }
    const key = addKey(ctx.adminKeysFile, body.publicKeyPem, body.label);
    sendJson(res, 201, { key });
  });

  /** 吊销一把公钥。 */
  // @api 吊销一把管理员公钥 | 吊销后那把私钥不能再登录（私钥泄露时用它止血）。
  // @param id: 公钥 id
  router.add('DELETE', '/api/auth/keys/:id', (req, res) => {
    if (!revokeKey(ctx.adminKeysFile, req.params.id)) {
      sendError(res, 404, 'key-not-found', '找不到这把密钥。');
      return;
    }
    sendNoContent(res);
  });

  // 登录是「进管理」的入口，不能自己拦自己（否则管理员永远登不进来）。
  // @api 用管理员口令登录 | 口令是服务端启动时打印的那个。口令在局域网 HTTP 下是明文传输的，只在可信网络里用。同一 IP 每分钟最多失败 5 次。
  // @body password: 管理员口令
  router.add('POST', '/api/auth/login', async (req, res) => {
    const ip = req.socket?.remoteAddress ?? 'unknown';
    const waitSeconds = loginRateLimit(ip);
    if (waitSeconds > 0) {
      sendError(
        res,
        429,
        'too-many-attempts',
        `登录失败次数过多，请 ${waitSeconds} 秒后再试。`,
      );
      return;
    }
    const body = await readJsonBody(req);
    const ok = await verifyPassword(body.password, ctx.passwordRecord);
    if (!ok) {
      recordLoginFailure(ip);
      sendError(res, 401, 'bad-credentials', '口令不对。');
      return;
    }
    clearLoginFailures(ip);
    const token = createSession(db);
    res.setHeader('Set-Cookie', sessionCookie(token, ctx.cookieSecure));
    sendJson(res, 200, { isAdmin: true });
  }, { auth: 'public' });

  // 没有会话时退出是无害的空操作，放行省得前端要先判身份。
  // @api 退出管理员身份 | 销毁当前会话并清掉 Cookie。没有会话时是无害的空操作。
  router.add('POST', '/api/auth/logout', (req, res) => {
    destroySession(db, req);
    res.setHeader('Set-Cookie', clearSessionCookie(ctx.cookieSecure));
    sendNoContent(res);
  }, { auth: 'public' });

  /* ───────────── 全量拉取 ───────────── */

  // @api 全量拉取收藏、分类与设置 | 前端首屏用这个接口把整个库读进内存。收藏量很大时它比 /api/search 重，但换来一次读全。
  router.add('GET', '/api/bootstrap', (req, res) => {
    const store = loadStore(db);
    const snapshots = listSnapshots(db);
    let dbBytes = 0;
    try {
      dbBytes = statSync(ctx.dbFile).size;
    } catch {
      dbBytes = 0;
    }
    sendJson(res, 200, {
      categories: store.categories,
      bookmarks: store.bookmarks,
      settings: readUserSettings(db),
      meta: {
        empty: isLibraryEmpty(db),
        migrated: getSetting(db, 'migrated', '0') === '1',
        dbBytes,
        schemaVersion: STORE_VERSION,
        snapshotCount: snapshots.length,
        lastSnapshotAt: snapshots[0]?.createdAt ?? null,
        trashCount: db.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE deleted_at IS NOT NULL').get().n ?? 0,
      },
    });
  });

  /* ───────────── 一次性迁移 ───────────── */

  // @api 一次性迁移（只对空库有意义） | 把浏览器 localStorage 里的老数据搬进数据库。库里已有数据时返回 409。
  // @body store: { version, categories[], bookmarks[] }
  router.add('POST', '/api/migrate', async (req, res) => {
    if (!isLibraryEmpty(db)) {
      sendError(res, 409, 'library-not-empty', '库里已经有数据了，不能再迁移。');
      return;
    }
    const body = await readJsonBody(req);
    if (!body.store || !Array.isArray(body.store.bookmarks)) {
      sendError(res, 400, 'invalid-store', '迁移内容格式不对。');
      return;
    }
    replaceStore(db, body.store);
    writeUserSettings(db, body);
    setSetting(db, 'migrated', '1');
    sendJson(res, 200, {
      migrated: {
        bookmarks: loadBookmarks(db).length,
        categories: loadCategories(db).length,
      },
    });
  });

  /* ───────────── 收藏 ───────────── */

  // @api 新增一条收藏 | 服务端负责 id、时间戳与排序号，所以客户端不必也不该自己造这些。网址会先做规范化，判重键是规范化后的完整网址。
  // @body name: 站名
  // @body url: 网址
  // @body description: 一句话描述
  // @body notes: 备注
  // @body categoryId: 分类 id
  // @body tags: 标签数组
  // @body inbox: 是否先丢进收集箱
  router.add('POST', '/api/bookmarks', async (req, res) => {
    const body = await readJsonBody(req);
    sendJson(res, 201, { bookmark: addBookmark(db, body) });
  });

  // @api 批量操作收藏 | 一次处理多条：移动分类、删除、设常用、改标签、进/出收集箱、归档。
  // @body ids: 收藏 id 数组
  // @body action: move | delete | favorite | tag | restore | inbox | archive
  // @body payload: 各 action 的参数
  router.add('POST', '/api/bookmarks/bulk', async (req, res) => {
    const body = await readJsonBody(req);
    const affected = bulkAction(db, body.ids, body.action, body.payload ?? {});
    sendJson(res, 200, { affected });
  });

  // @api 写入手动排序 | 拖拽排序或上移下移之后调用。手动顺序是全局一条序列，不是每个分类一条。
  // @body pairs: [{ id, order }]
  router.add('POST', '/api/bookmarks/reorder', async (req, res) => {
    const body = await readJsonBody(req);
    if (!Array.isArray(body.pairs)) {
      sendError(res, 400, 'invalid-pairs', '排序数据格式不对。');
      return;
    }
    reorderBookmarks(db, body.pairs);
    sendJson(res, 200, { ok: true });
  });

  // @api 编辑一条收藏 | 字段按传入的更新，未传的保持原样。
  // @param id: 收藏 id
  // @body name: 站名
  // @body url: 网址
  // @body description: 描述
  // @body notes: 备注
  // @body categoryId: 分类 id
  // @body tags: 标签数组
  router.add('PATCH', '/api/bookmarks/:id', async (req, res) => {
    const body = await readJsonBody(req);
    sendJson(res, 200, { bookmark: updateBookmark(db, req.params.id, body) });
  });

  // @api 删除一条收藏（进回收站） | 软删除：收藏还在库里，只是标记为已删除。可以在回收站里还原，或彻底删除。
  // @param id: 收藏 id
  router.add('DELETE', '/api/bookmarks/:id', (req, res) => {
    softDeleteBookmark(db, req.params.id);
    sendNoContent(res);
  });

  // @api 从回收站还原
  // @param id: 收藏 id
  router.add('POST', '/api/bookmarks/:id/restore', (req, res) => {
    sendJson(res, 200, { bookmark: restoreBookmark(db, req.params.id) });
  });

  // @api 彻底删除（不可还原）
  // @param id: 收藏 id
  router.add('DELETE', '/api/bookmarks/:id/purge', (req, res) => {
    purgeBookmark(db, req.params.id);
    sendNoContent(res);
  });

  // @api 记录一次访问 | 访问次数 +1 并更新时间戳。游客的浏览不计入（统计只反映管理员自己的使用）。
  // @param id: 收藏 id
  router.add('POST', '/api/bookmarks/:id/visit', (req, res) => {
    sendJson(res, 200, recordVisit(db, req.params.id));
  });

  // @api 切换「常用」标记
  // @param id: 收藏 id
  router.add('POST', '/api/bookmarks/:id/favorite', (req, res) => {
    sendJson(res, 200, { bookmark: toggleFavorite(db, req.params.id) });
  });

  // @api 设置一条收藏的标签 | 整体替换该收藏的标签集合，不是追加。
  // @param id: 收藏 id
  // @body tags: 标签数组
  router.add('POST', '/api/bookmarks/:id/tags', async (req, res) => {
    const body = await readJsonBody(req);
    setBookmarkTags(db, req.params.id, body.tags);
    sendJson(res, 200, { bookmark: getBookmark(db, req.params.id) });
  });

  /* ───────────── 分类 ───────────── */

  // @api 新增分类 | 不传 parentId 是一级分类，传了就是二级分类。
  // @body name: 分类名
  // @body parentId: 父分类 id（不传即一级）
  router.add('POST', '/api/categories', async (req, res) => {
    const body = await readJsonBody(req);
    sendJson(res, 201, { category: addCategory(db, body.name, body.parentId ?? null) });
  });

  // @api 重命名分类
  // @param id: 分类 id
  // @body name: 新名字
  router.add('PATCH', '/api/categories/:id', async (req, res) => {
    const body = await readJsonBody(req);
    sendJson(res, 200, { category: renameCategory(db, req.params.id, body.name) });
  });

  // @api 删除分类 | 其下的收藏移入「未分类」。删一级分类会连同它的二级分类一起删。
  // @param id: 分类 id
  router.add('DELETE', '/api/categories/:id', (req, res) => {
    sendJson(res, 200, deleteCategory(db, req.params.id));
  });

  /* ───────────── 搜索与标签 ───────────── */

  // @api 全文检索与组合筛选 | 服务端 FTS5 全文索引（站名 / 描述 / 备注 / 网址 / 标签 / 分类名）。少于三个字符的查询自动退回 LIKE 匹配。支持分类、标签、常用、链接状态、收集箱、回收站的组合筛选与分页。
  router.add('GET', '/api/search', (req, res) => {
    const params = Object.fromEntries(req.parsedUrl.searchParams.entries());
    sendJson(res, 200, searchBookmarks(db, params));
  });

  // @api 列出所有标签与各自的使用次数
  router.add('GET', '/api/tags', (req, res) => {
    sendJson(res, 200, { tags: loadTagCounts(db) });
  });

  /* ───────────── 备份 ───────────── */

  // @api 导出完整备份（JSON） | NavHub 自己的无损备份格式，含收藏、分类层级、备注、标签、常用标记、访问次数、主题与单词进度。可以原样恢复回来。
  router.add('GET', '/api/backup/export', (req, res) => {
    const store = loadStore(db);
    const settings = readUserSettings(db);
    const backup = {
      format: 'navhub-backup',
      formatVersion: 1,
      exportedAt: Date.now(),
      app: { storeVersion: STORE_VERSION },
      store: {
        version: STORE_VERSION,
        categories: store.categories,
        bookmarks: store.bookmarks,
      },
      theme: settings.theme,
      words: settings.words,
      onboardingSeen: settings.onboardingSeen,
    };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="navhub-backup-${new Date()
        .toISOString()
        .slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(backup, null, 2));
  });

  /**
   * 导出为浏览器书签 HTML。
   *
   * **对游客开放**：这是「把收藏复制一份到自己的浏览器」的路子，
   * 只读不写，不该要求管理员身份。完整备份 JSON 同理。
   */
  // @api 导出为浏览器书签（HTML） | Netscape 书签格式：分类变成文件夹、收藏带上描述与标签。可直接导入 Chrome / Edge / Firefox / Safari。备注、访问次数这类 NavHub 专有信息不在里面（只在完整备份里）。
  router.add('GET', '/api/backup/export-html', (req, res) => {
    const store = loadStore(db);
    const html = buildBookmarksHtml(store);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="navhub-bookmarks-${new Date()
        .toISOString()
        .slice(0, 10)}.html"`,
      'Cache-Control': 'no-store',
    });
    res.end(html);
  });

  // @api 从备份文件恢复 | 原样恢复，不经过导入物化流水线——所以备注、标签、访问次数、分类层级、书签 id 全部保住。
  // @body store: { version, categories[], bookmarks[] }
  // @body theme: light | dark
  // @body words: 已掌握的词
  // @body onboardingSeen: 是否看过引导
  router.add('POST', '/api/backup/import', async (req, res) => {
    const body = await readJsonBody(req);
    if (!body.store || !Array.isArray(body.store.bookmarks)) {
      sendError(res, 400, 'invalid-store', '备份内容格式不对。');
      return;
    }
    replaceStore(db, body.store);
    writeUserSettings(db, body);
    sendJson(res, 200, { report: body.report ?? null });
  });

  // @api 整库替换 | 把给定的 store 整体写进库，旧的全部丢掉。导入覆盖模式与恢复示例数据都走它。
  // @body store: { version, categories[], bookmarks[] }
  router.add('POST', '/api/store/replace', async (req, res) => {
    const body = await readJsonBody(req);
    if (!body.store || !Array.isArray(body.store.bookmarks)) {
      sendError(res, 400, 'invalid-store', '要写入的数据格式不对。');
      return;
    }
    replaceStore(db, body.store);
    sendJson(res, 200, { ok: true });
  });

  /* ───────────── 快照 ───────────── */

  // @api 列出快照 | 最多 3 份：手动 2 份、自动 1 份。每份存的是相对基座的增量，所以体积很小。
  router.add('GET', '/api/snapshots', (req, res) => {
    sendJson(res, 200, { items: listSnapshots(db) });
  });

  // @api 存一份快照 | reason 为 manual 是手动快照（手动链额度 2），其它值是自动快照（自动链额度 1）。
  // @body reason: manual | before-import | before-bulk-delete
  router.add('POST', '/api/snapshots', async (req, res) => {
    const body = await readJsonBody(req);
    const reason = SNAPSHOT_REASONS.has(body.reason) ? body.reason : 'manual';
    const snapshot = createSnapshot(ctx, db, reason);
    sendJson(res, 201, { snapshot });
  });

  // @api 恢复到某份快照 | 收藏、分类、标签、访问次数一起回到那一刻。整个写回在一个事务里完成，要么全成功要么原样不动。
  // @param id: 快照 id
  router.add('POST', '/api/snapshots/:id/rollback', async (req, res) => {
    const ok = rollbackSnapshot(ctx, db, req.params.id);
    if (!ok) {
      sendError(res, 404, 'snapshot-not-found', '找不到这个撤销点。');
      return;
    }
    sendJson(res, 200, { ok: true });
  });

  // @api 删掉一份快照
  // @param id: 快照 id
  router.add('DELETE', '/api/snapshots/:id', (req, res) => {
    deleteSnapshot(db, req.params.id);
    sendNoContent(res);
  });

  /* ───────────── 失效链接检测 ───────────── */

  // @api 检测链接是否还活着 | 服务端发 HEAD 请求（并发 8、单站超时 5 秒）。结果区分「超时 / 连不上 / HTTP 状态码」，但只标「疑似失效」不断言已失效。
  // @body ids: 收藏 id 数组
  router.add('POST', '/api/links/check', async (req, res) => {
    const body = await readJsonBody(req);
    const results = await checkLinks(db, body.ids);
    sendJson(res, 200, { results });
  });

  /* ───────────── 访问统计 ───────────── */

  // @api 访问统计 | 近 N 天的访问趋势、分类分布与 Top 收藏。N 默认 30，范围 7–365。
  router.add('GET', '/api/stats', (req, res) => {
    const days = Number(req.parsedUrl.searchParams.get('days')) || 30;
    sendJson(res, 200, loadStats(db, Math.min(Math.max(days, 7), 365)));
  });

  /* ───────────── favicon ───────────── */
  // @api 取站点的 favicon | 服务端抓取并缓存（第二次起秒开，抓不到也缓存负结果）。只抓已收藏的域名。
  router.add('GET', '/api/favicon', async (req, res) => {
    const domain = req.parsedUrl.searchParams.get('domain') ?? '';
    const bookmarks = loadBookmarks(db);
    const result = await getFavicon(db, domain, makeDomainChecker(bookmarks));
    if (!result) {
      res.writeHead(404, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': result.mime,
      'Content-Length': result.bytes.length,
      // 图标不会变（除非站点换了），可以让浏览器缓存很久。
      'Cache-Control': 'public, max-age=604800',
    });
    res.end(result.bytes);
  });

  /* ───────────── 设置 ───────────── */

  // @api 读设置 | 主题、单词进度、首页模块配置、引导状态等。
  router.add('GET', '/api/settings', (req, res) => {
    sendJson(res, 200, { settings: readUserSettings(db) });
  });

  // @api 写设置 | 只写请求里显式带了的字段。
  // @body theme: light | dark
  // @body words: 已掌握的词
  // @body wordsReview: 复习进度
  // @body homeModules: 首页模块配置
  // @body themeId: 主题 id
  // @body onboardingSeen: 是否看过引导
  router.add('PUT', '/api/settings', async (req, res) => {
    const body = await readJsonBody(req);
    writeUserSettings(db, body);
    sendJson(res, 200, { settings: readUserSettings(db) });
  });

  /* ───────────── 静态导出 ───────────── */

  /**
   * 「导出原始库文件」：数据库损坏时的抢救入口。
   *
   * **必须是管理员专属**：导出的 .db 里含 `sessions` 表，那里面存着管理员
   * 的会话 token——游客拿到这个文件就等于拿到了管理员凭证。
   * 所以它虽然是个 GET（不改数据），却要显式标成 admin。
   */
  // @api 导出原始 SQLite 库文件 | 管理员专属：这个 .db 里含 sessions 表，也就是管理员的会话凭证——游客拿到就等于拿到管理员权限。数据出问题时把它交给开发者分析用。
  router.add('GET', '/api/export/raw', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="navhub-${new Date()
        .toISOString()
        .slice(0, 10)}.db"`,
      'Cache-Control': 'no-store',
    });
    res.end(readFileSync(ctx.dbFile));
  }, { auth: 'admin' });

  /* ───────────── 接口文档 ───────────── */

  /**
   * API 参考页与 OpenAPI 规范。
   *
   * 两者都是**生成物**（`scripts/gen-openapi.mjs` 从路由表 + 描述覆盖层产出），
   * 所以这里只是把文件读出来发出去——不重新生成，免得服务端和仓库里的产物不一致。
   *
   * **公开可读**：接口文档不是用户数据，游客看得到没有坏处；
   * 而「导出原始库文件」那种真正要管理员的接口，在文档里已标注了权限。
   */
  // @api 接口参考页 | 零依赖的静态页，由 scripts/gen-openapi.mjs 从路由表生成。
  router.add('GET', '/api/docs', (req, res) => {
    const file = join(ctx.docsDir, 'api', 'generated', 'index.html');
    if (!existsSync(file)) {
      sendError(res, 404, 'docs-not-generated', '接口文档还没生成，跑一下 npm run gen:api。');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(readFileSync(file));
  });

  // @api OpenAPI 3.1 规范 | 机器可读版本，同一份生成物。
  router.add('GET', '/api/openapi.json', (req, res) => {
    const file = join(ctx.docsDir, 'api', 'generated', 'openapi.json');
    if (!existsSync(file)) {
      sendError(res, 404, 'docs-not-generated', '接口规范还没生成，跑一下 npm run gen:api。');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(readFileSync(file));
  });

  /**
   * Scalar 的浏览器端 bundle。
   *
   * 从 node_modules 里读出来直接发出去：这样接口文档**不依赖任何 CDN**
   * （局域网部署常在到不了 jsdelivr 的网络里），用的又确实是官方包，
   * 而不是自己搓一份表格页。
   */
  router.add('GET', '/api/docs/scalar.js', (req, res) => {
    if (!existsSync(ctx.scalarBundle)) {
      sendError(
        res,
        404,
        'scalar-missing',
        '没找到 Scalar 的前端文件，跑一次 npm install 装上 @scalar/api-reference。',
      );
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      // 4MB 的大文件，让浏览器缓存住，别每次开文档都重下。
      'Cache-Control': 'public, max-age=604800',
    });
    res.end(readFileSync(ctx.scalarBundle));
  });
}

export { StoreError };
