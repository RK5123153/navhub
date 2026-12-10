/**
 * 后端接口冒烟测试。
 *
 * 用途：不依赖浏览器，直接打真实 HTTP 接口，验证
 * 「鉴权 / CSRF / 迁移 / 增删改查 / 搜索 / 快照回滚」这条链路是通的。
 *
 * 鉴权模型是**读公开、写要管理员**（见 docs/plan-guest-read-admin-write.md）：
 * 第 [1] 段先以游客身份验证读放行、写被拒，再登录成管理员跑后面的流程。
 *
 * 跑法：
 *   node scripts/api-smoke.mjs http://127.0.0.1:8787 <口令>
 *
 * 它会**写入**测试数据（建分类、收藏、快照）。请指向一个测试库，
 * 别对着正式库跑。
 */

import { generateKeyPairSync, sign } from 'node:crypto';

const base = process.argv[2] ?? 'http://127.0.0.1:8787';
const password = process.argv[3] ?? '';

let cookie = '';
let failures = 0;
let checks = 0;

function check(label, condition, detail = '') {
  checks += 1;
  if (condition) {
    console.log(`  ✓ ${label}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function call(method, path, body, { headers = {}, withCsrf = true } = {}) {
  const init = { method, headers: { ...headers } };
  if (cookie) {
    init.headers.Cookie = cookie;
  }
  if (withCsrf) {
    init.headers['X-NavHub-Request'] = '1';
  }
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await fetch(`${base}${path}`, init);
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) {
    cookie = setCookie.split(';')[0];
  }
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

console.log(`目标：${base}`);

console.log('\n[1] 鉴权：读公开，写要管理员');
{
  // ── 游客（还没有会话）──
  const guestSession = await call('GET', '/api/auth/session', undefined, { withCsrf: false });
  check('游客 /api/auth/session 返回 200', guestSession.status === 200, `实际 ${guestSession.status}`);
  check(
    '游客身份是 isAdmin=false',
    guestSession.body?.isAdmin === false,
    `实际 ${JSON.stringify(guestSession.body?.isAdmin)}`,
  );

  const guestBootstrap = await call('GET', '/api/bootstrap', undefined, { withCsrf: false });
  check('游客读 /api/bootstrap 返回 200', guestBootstrap.status === 200, `实际 ${guestBootstrap.status}`);

  const guestSearch = await call('GET', '/api/search?q=x', undefined, { withCsrf: false });
  check('游客读 /api/search 返回 200', guestSearch.status === 200, `实际 ${guestSearch.status}`);

  // 导出是只读操作，游客必须能导：这是「复制一份收藏到自己的浏览器」的路子。
  const guestBackup = await call('GET', '/api/backup/export', undefined, { withCsrf: false });
  check('游客导出完整备份返回 200', guestBackup.status === 200, `实际 ${guestBackup.status}`);

  const guestBookmarks = await call('GET', '/api/backup/export-html', undefined, { withCsrf: false });
  check('游客导出浏览器书签返回 200', guestBookmarks.status === 200, `实际 ${guestBookmarks.status}`);
  check(
    '浏览器书签是 Netscape 格式',
    typeof guestBookmarks.body === 'string' &&
      guestBookmarks.body.includes('NETSCAPE-Bookmark-file-1'),
    typeof guestBookmarks.body === 'string' ? '' : '响应不是文本',
  );

  // 写接口一律拒绝游客：带不带 CSRF 头都拒——说明拒的是身份，不是 CSRF。
  const guestWrite = await call(
    'POST',
    '/api/bookmarks',
    { name: '游客写的', url: 'https://example.com' },
    { withCsrf: false },
  );
  check('游客写 /api/bookmarks 返回 401', guestWrite.status === 401, `实际 ${guestWrite.status}`);
  check(
    '游客写被拒的 code 是 admin-required',
    guestWrite.body?.error?.code === 'admin-required',
    `实际 ${guestWrite.body?.error?.code}`,
  );

  const guestWriteWithCsrf = await call('POST', '/api/bookmarks', {
    name: '游客写的',
    url: 'https://example.com',
  });
  check(
    '带 CSRF 头的游客写请求同样被拒 401',
    guestWriteWithCsrf.status === 401,
    `实际 ${guestWriteWithCsrf.status}`,
  );

  // 其余写接口也要逐一确认没有「漏标成 public」。
  const guestWritePaths = [
    ['PATCH', '/api/bookmarks/some-id', { name: 'x' }],
    ['DELETE', '/api/bookmarks/some-id', undefined],
    ['POST', '/api/bookmarks/some-id/favorite', undefined],
    ['POST', '/api/bookmarks/some-id/visit', undefined],
    ['POST', '/api/bookmarks/some-id/restore', undefined],
    ['DELETE', '/api/bookmarks/some-id/purge', undefined],
    ['POST', '/api/bookmarks/some-id/tags', { tags: ['x'] }],
    ['POST', '/api/bookmarks/bulk', { ids: [], action: 'delete' }],
    ['POST', '/api/bookmarks/reorder', { pairs: [] }],
    ['POST', '/api/categories', { name: '游客建的分类' }],
    ['PATCH', '/api/categories/some-id', { name: 'x' }],
    ['DELETE', '/api/categories/some-id', undefined],
    ['PUT', '/api/settings', { theme: 'dark' }],
    ['POST', '/api/backup/import', { store: { version: 1, categories: [], bookmarks: [] } }],
    ['POST', '/api/store/replace', { store: { version: 1, categories: [], bookmarks: [] } }],
    ['POST', '/api/snapshots', { reason: 'manual' }],
    ['DELETE', '/api/snapshots/some-id', undefined],
    ['POST', '/api/snapshots/some-id/rollback', undefined],
    ['POST', '/api/links/check', { ids: [] }],
    ['POST', '/api/migrate', { store: { version: 1, categories: [], bookmarks: [] } }],
  ];
  for (const [method, path, body] of guestWritePaths) {
    const response = await call(method, path, body);
    check(
      `游客 ${method} ${path} 被拒 401`,
      response.status === 401,
      `实际 ${response.status}`,
    );
  }

  // 原始库导出：虽然是个 GET，但文件里含管理员会话 token，必须收口。
  const guestRaw = await call('GET', '/api/export/raw', undefined, { withCsrf: false });
  check('游客导出原始库返回 401', guestRaw.status === 401, `实际 ${guestRaw.status}`);

  // ── 管理员（登录之后）──
  const noCsrf = await call('POST', '/api/auth/login', { password: 'x' }, { withCsrf: false });
  check('写请求缺 X-NavHub-Request 头被拒', noCsrf.status === 403, `实际 ${noCsrf.status}`);

  const bad = await call('POST', '/api/auth/login', { password: 'definitely-wrong' });
  check('错误口令返回 401', bad.status === 401, `实际 ${bad.status}`);

  const login = await call('POST', '/api/auth/login', { password });
  check('正确口令登录成功', login.status === 200, `实际 ${login.status}`);

  const adminSession = await call('GET', '/api/auth/session');
  check(
    '登录后身份是 isAdmin=true',
    adminSession.body?.isAdmin === true,
    `实际 ${JSON.stringify(adminSession.body?.isAdmin)}`,
  );
}

console.log('\n[2] 一次性迁移');
let migratedIds = [];
{
  const before = await call('GET', '/api/bootstrap');
  const wasEmpty = before.body?.meta?.empty === true;
  if (!wasEmpty) {
    // 这个测试把自己的样例数据（bm_1 / bm_2 / 测试分类 / 子分类）写进库里再断言，
    // 库非空时迁移会被跳过，那些样例也就不存在——后面几项会**假失败**。
    // 所以这里喊一嗓子，而不是让人对着莫名其妙的 ✗ 猜哪里坏了。
    console.log(
      '\n  ⚠ 目标库不是空的：迁移被跳过，本测试自带的样例数据不会写进去。\n' +
        '    下面与「示例站点 / 测试分类 / 量子纠缠 / 标签 测试」有关的检查会失败——\n' +
        '    那是环境问题，不是代码问题。请指向一个空库重跑。\n',
    );
  }

  const store = {
    version: 3,
    categories: [
      { id: 'uncategorized', name: '未分类', order: 1, parentId: null },
      { id: 'cat_a', name: '测试分类', order: 0, parentId: null },
      { id: 'cat_b', name: '子分类', order: 0, parentId: 'cat_a' },
    ],
    bookmarks: [
      {
        id: 'bm_1',
        name: '示例站点',
        url: 'https://example.com/',
        description: '测试用',
        categoryId: 'cat_a',
        favorite: true,
        order: 0,
        visits: 7,
        lastVisitedAt: 1700000000000,
        createdAt: 1700000000000,
        tags: ['测试', 'tag'],
      },
      {
        id: 'bm_2',
        name: '第二个站点',
        url: 'https://example.org/',
        description: '备注里有个关键词 量子纠缠',
        categoryId: 'cat_b',
        favorite: false,
        order: 0,
        visits: 0,
        lastVisitedAt: 0,
        createdAt: 1700000000001,
        tags: [],
      },
    ],
  };

  const migrate = await call('POST', '/api/migrate', {
    store,
    theme: 'dark',
    words: ['word1', 'word2'],
    onboardingSeen: true,
  });
  if (wasEmpty) {
    check('迁移接口接受数据', migrate.status === 200, `实际 ${migrate.status} ${JSON.stringify(migrate.body)}`);
    check(
      '迁移计数正确',
      // 3 个分类 = 客户端给的 2 个 + 服务端保证存在的兜底分类「未分类」。
      migrate.body?.migrated?.bookmarks === 2 && migrate.body?.migrated?.categories === 3,
      JSON.stringify(migrate.body?.migrated),
    );
  } else {
    check('库非空时迁移被拒（409）', migrate.status === 409, `实际 ${migrate.status}`);
  }

  const after = await call('GET', '/api/bootstrap');
  if (!wasEmpty) {
    console.log('  · 库非空，跳过迁移后的逐字段比对（请用空库重跑本脚本）');
    migratedIds = after.body?.bookmarks?.map((b) => b.id) ?? [];
  } else {
    check('bootstrap 返回 2 个收藏', after.body?.bookmarks?.length === 2, `实际 ${after.body?.bookmarks?.length}`);
    check(
      '分类层级保留（子分类的 parentId 指向父分类）',
      after.body?.categories?.find((c) => c.id === 'cat_b')?.parentId === 'cat_a',
    );
    const first = after.body?.bookmarks?.find((b) => b.id === 'bm_1');
    check('标星标记保留', first?.favorite === true);
    check('访问次数保留', first?.visits === 7);
    check('标签保留', Array.isArray(first?.tags) && first.tags.includes('测试'));
    check('主题设置保留', after.body?.settings?.theme === 'dark');
    check('单词进度保留', after.body?.settings?.words?.length === 2);
    check('引导状态保留', after.body?.settings?.onboardingSeen === true);
    migratedIds = after.body?.bookmarks?.map((b) => b.id) ?? [];
  }
}

console.log('\n[3] 增删改查');
{
  const created = await call('POST', '/api/bookmarks', {
    name: '新建的收藏',
    url: 'example.net',
    description: '描述',
    categoryId: 'cat_a',
    tags: ['新'],
  });
  check('新增收藏返回 201', created.status === 201, `实际 ${created.status}`);
  check('网址自动补全协议', created.body?.bookmark?.url === 'https://example.net/', created.body?.bookmark?.url);
  check('新收藏标签写入', created.body?.bookmark?.tags?.includes('新'));
  const newId = created.body?.bookmark?.id;

  const patched = await call('PATCH', `/api/bookmarks/${newId}`, {
    name: '改过的名字',
    url: 'https://example.net/changed',
  });
  check('编辑收藏生效', patched.body?.bookmark?.name === '改过的名字');
  check('编辑后网址更新', patched.body?.bookmark?.url === 'https://example.net/changed');

  const visited = await call('POST', `/api/bookmarks/${newId}/visit`);
  check('访问计数 +1', visited.body?.visits === 1, JSON.stringify(visited.body));

  const fav = await call('POST', `/api/bookmarks/${newId}/favorite`);
  check('切换常用标记', fav.body?.bookmark?.favorite === true);

  const reordered = await call('POST', '/api/bookmarks/reorder', {
    pairs: [{ id: newId, order: 0 }],
  });
  check('批量重排写入成功', reordered.status === 200, `实际 ${reordered.status}`);

  const bulk = await call('POST', '/api/bookmarks/bulk', {
    ids: [newId],
    action: 'move',
    payload: { categoryId: 'cat_b' },
  });
  check('批量移动生效', bulk.body?.affected === 1, JSON.stringify(bulk.body));

  const bulkFav = await call('POST', '/api/bookmarks/bulk', {
    ids: [newId],
    action: 'favorite',
    payload: { favorite: false },
  });
  check('批量设常用生效', bulkFav.body?.affected === 1);

  const deleted = await call('DELETE', `/api/bookmarks/${newId}`);
  check('删除返回 204', deleted.status === 204, `实际 ${deleted.status}`);

  const restored = await call('POST', `/api/bookmarks/${newId}/restore`);
  check('从回收站还原', restored.status === 200 && restored.body?.bookmark?.id === newId);

  const purged = await call('DELETE', `/api/bookmarks/${newId}/purge`);
  check('彻底删除返回 204', purged.status === 204, `实际 ${purged.status}`);
}

console.log('\n[4] 分类与标签');
{
  const created = await call('POST', '/api/categories', { name: '新分类' });
  check('新增分类返回 201', created.status === 201, `实际 ${created.status}`);

  const renamed = await call('PATCH', `/api/categories/${created.body?.category?.id}`, { name: '改名了' });
  check('重命名分类生效', renamed.body?.category?.name === '改名了');

  const duplicated = await call('POST', '/api/categories', { name: '改名了' });
  check('同级重名被拒（409）', duplicated.status === 409, `实际 ${duplicated.status}`);

  const removed = await call('DELETE', `/api/categories/${created.body?.category?.id}`);
  check('删除分类返回其下收藏数', removed.status === 200, `实际 ${removed.status}`);

  const tags = await call('GET', '/api/tags');
  check('标签接口返回计数', Array.isArray(tags.body?.tags) && tags.body.tags.length > 0);
}

console.log('\n[5] 搜索');
{
  const byName = await call('GET', '/api/search?q=示例');
  check('按站名命中', byName.body?.total >= 1, JSON.stringify(byName.body?.total));

  const byNotes = await call('GET', '/api/search?q=量子纠缠');
  check(
    '备注里的词能被全文检索命中',
    byNotes.body?.items?.some((b) => b.id === 'bm_2'),
    JSON.stringify(byNotes.body?.items?.map((b) => b.id)),
  );

  const short = await call('GET', '/api/search?q=量');
  check('少于 3 字的查询走 LIKE 兜底且能命中', short.body?.total >= 1, JSON.stringify(short.body?.total));

  const byTag = await call('GET', '/api/search?tag=测试');
  check('按标签筛选命中', byTag.body?.total >= 1, JSON.stringify(byTag.body?.total));

  const favorite = await call('GET', '/api/search?favorite=1');
  check('按标星筛选命中', favorite.body?.total >= 1, JSON.stringify(favorite.body?.total));
}

console.log('\n[6] 备份与快照');
{
  const exported = await call('GET', '/api/backup/export');
  check('导出备份是 navhub-backup 格式', exported.body?.format === 'navhub-backup');
  check('导出备份带收藏', Array.isArray(exported.body?.store?.bookmarks));

  // 浏览器书签 HTML：分类变文件夹，收藏变链接。
  const html = await call('GET', '/api/backup/export-html');
  const htmlText = typeof html.body === 'string' ? html.body : '';
  check('浏览器书签导出返回 200', html.status === 200, `实际 ${html.status}`);
  check('浏览器书签是 Netscape 格式', htmlText.includes('NETSCAPE-Bookmark-file-1'));
  check('浏览器书签含 <A HREF 链接', htmlText.includes('<A HREF='));
  check(
    '浏览器书签含分类文件夹',
    htmlText.includes('<H3') && htmlText.includes('测试分类'),
    htmlText.slice(0, 120),
  );
  check(
    '浏览器书签里的网址已转义',
    !htmlText.includes('"javascript:') && !/<A HREF="[^"]*[^"]<[^"]*"/.test(htmlText),
  );

  const snapshot = await call('POST', '/api/snapshots', { reason: 'manual' });
  check('创建快照返回 201', snapshot.status === 201, `实际 ${snapshot.status}`);
  const snapshotId = snapshot.body?.snapshot?.id;

  // 快照现在是增量：kind 必须是 delta，体积远小于一份全量。
  check('快照是增量存储', snapshot.body?.snapshot?.kind === 'delta', snapshot.body?.snapshot?.kind);
  check(
    '增量快照体积很小（< 8KB）',
    (snapshot.body?.snapshot?.bytes ?? 999999) < 8192,
    `${snapshot.body?.snapshot?.bytes} 字节`,
  );
  check(
    '快照归属手动链',
    snapshot.body?.snapshot?.chain === 'manual',
    snapshot.body?.snapshot?.chain,
  );

  const list = await call('GET', '/api/snapshots');
  check('快照列表可读', Array.isArray(list.body?.items) && list.body.items.length >= 1);
  check(
    '列表里不出现基座',
    list.body.items.every((item) => item.kind !== 'base'),
  );

  // 额度：手动 2 + 自动 1 = 3 份，手动那份不会被自动备份挤掉。
  await call('POST', '/api/snapshots', { reason: 'manual' });
  await call('POST', '/api/snapshots', { reason: 'before-import' });
  await call('POST', '/api/snapshots', { reason: 'before-bulk-delete' });
  const quota = await call('GET', '/api/snapshots');
  const manualItems = quota.body.items.filter((item) => item.chain === 'manual');
  const autoItems = quota.body.items.filter((item) => item.chain === 'auto');
  check('快照总数不超过 3', quota.body.items.length <= 3, `${quota.body.items.length} 份`);
  check('手动快照不超过 2 份', manualItems.length <= 2, `${manualItems.length} 份`);
  check('自动快照不超过 1 份', autoItems.length <= 1, `${autoItems.length} 份`);
  check(
    '手动备份没被自动备份挤掉',
    manualItems.length >= 1,
    `手动 ${manualItems.length} 份 / 自动 ${autoItems.length} 份`,
  );

  // 改一条数据，再回滚，看是否恢复原状。
  const before = await call('GET', '/api/bootstrap');
  const target = before.body.bookmarks[0];
  await call('PATCH', `/api/bookmarks/${target.id}`, { name: '回滚前的临时改名' });
  const changed = await call('GET', '/api/bootstrap');
  check(
    '改动已生效',
    changed.body.bookmarks.find((b) => b.id === target.id)?.name === '回滚前的临时改名',
  );

  const rollback = await call('POST', `/api/snapshots/${snapshotId}/rollback`);
  check('回滚返回 200', rollback.status === 200, `实际 ${rollback.status}`);

  const after = await call('GET', '/api/bootstrap');
  const restored = after.body.bookmarks.find((b) => b.id === target.id);
  check('回滚后字段与快照时一致', restored?.name === target.name, `${restored?.name} vs ${target.name}`);
  check(
    '回滚后收藏数量不变',
    after.body.bookmarks.length === before.body.bookmarks.length,
    `回滚后 ${after.body.bookmarks.length} vs 快照时 ${before.body.bookmarks.length}`,
  );
  // 分类归属也要不变：回滚走的是「从备份拷回数据」这条路径，
  // 曾经在这里把 category_id 读成 undefined，结果所有收藏都掉进「未分类」。
  const categoryBefore = new Map(before.body.bookmarks.map((b) => [b.id, b.categoryId]));
  const moved = after.body.bookmarks.filter((b) => categoryBefore.get(b.id) !== b.categoryId);
  check(
    '回滚后每条收藏的分类归属不变',
    moved.length === 0,
    moved.length > 0 ? `有 ${moved.length} 条换了分类，例如 ${moved[0].name}` : '',
  );

  const removed = await call('DELETE', `/api/snapshots/${snapshotId}`);
  check('删除快照返回 204', removed.status === 204, `实际 ${removed.status}`);
}

console.log('\n[7] 设置与导出原始库');
{
  const put = await call('PUT', '/api/settings', { theme: 'light' });
  check('设置写入生效', put.body?.settings?.theme === 'light');

  const raw = await fetch(`${base}/api/export/raw`, { headers: { Cookie: cookie } });
  check('导出原始库文件返回 200', raw.status === 200, `实际 ${raw.status}`);
  const buffer = Buffer.from(await raw.arrayBuffer());
  check('导出的文件是 SQLite 库', buffer.subarray(0, 15).toString('utf8') === 'SQLite format 3');
}

console.log('\n[8] 管理员密钥登录');
{
  // 生成一对 Ed25519 密钥，登记公钥，走「挑战 → 签名 → 换会话」。
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const registered = await call('POST', '/api/auth/keys', { publicKeyPem, label: '冒烟测试' });
  check('登记公钥返回 201', registered.status === 201, `实际 ${registered.status}`);
  const keyId = registered.body?.key?.id;

  const challenge = await call('POST', '/api/auth/challenge', {});
  check('取挑战返回 200', challenge.status === 200, `实际 ${challenge.status}`);
  check(
    'nonce 是 32 字节',
    Buffer.from(challenge.body?.nonce ?? '', 'base64').length === 32,
  );

  const signature = sign(null, Buffer.from(challenge.body.nonce, 'base64'), privateKey).toString('base64');
  check('签名是 64 字节', Buffer.from(signature, 'base64').length === 64);

  // 换一个干净的 cookie：不能复用管理员的会话，否则测的是「已有会话能不能写」，
  // 而不是「签名能不能换到会话」。
  const adminCookie = cookie;
  cookie = '';
  const verified = await call('POST', '/api/auth/verify', {
    challengeId: challenge.body.challengeId,
    signature,
  });
  check('签名换会话返回 200', verified.status === 200, `实际 ${verified.status}`);
  const keySession = await call('GET', '/api/auth/session');
  check('签名登录后是管理员', keySession.body?.isAdmin === true, JSON.stringify(keySession.body));

  // 重放：同一个挑战不能用第二次。
  cookie = '';
  const replay = await call('POST', '/api/auth/verify', {
    challengeId: challenge.body.challengeId,
    signature,
  });
  check('同一个挑战不能重放', replay.status === 401, `实际 ${replay.status}`);

  // 错签名必须被拒。
  cookie = '';
  const challenge2 = await call('POST', '/api/auth/challenge', {});
  const badSignature = await call('POST', '/api/auth/verify', {
    challengeId: challenge2.body.challengeId,
    signature: Buffer.alloc(64, 1).toString('base64'),
  });
  check('错误签名被拒', badSignature.status === 401, `实际 ${badSignature.status}`);

  cookie = adminCookie;

  // 恢复码：没配恢复码时应该报「还没设置」，而不是把服务搞崩。
  const badRecovery = await call('POST', '/api/auth/recover', { code: 'wrong-code' });
  check('错误恢复码被拒', badRecovery.status === 401, `实际 ${badRecovery.status}`);

  // 吊销公钥后，这把钥匙不能再登录。
  await call('DELETE', `/api/auth/keys/${keyId}`);
  cookie = '';
  const challenge3 = await call('POST', '/api/auth/challenge', {});
  const signature3 = sign(
    null,
    Buffer.from(challenge3.body.nonce, 'base64'),
    privateKey,
  ).toString('base64');
  const afterRevoke = await call('POST', '/api/auth/verify', {
    challengeId: challenge3.body.challengeId,
    signature: signature3,
  });
  check('吊销后的密钥不能再登录', afterRevoke.status === 401, `实际 ${afterRevoke.status}`);
  cookie = adminCookie;
}

console.log(`\n共 ${checks} 项检查，失败 ${failures} 项`);
process.exit(failures === 0 ? 0 : 1);
