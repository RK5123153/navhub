import {
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_BOOKMARK,
  MAX_URL_LENGTH,
  STORE_VERSION,
  UNCATEGORIZED_ID,
  UNCATEGORIZED_NAME,
} from '../shared/constants.mjs';
import { isValidNormalizedUrl, normalizeUrl } from '../shared/url.mjs';
import { createId, transaction } from './db.mjs';

/**
 * 数据访问层。
 *
 * ## 为什么所有 SQL 都收在这里
 *
 * 方案 §9 要求「后端数据访问集中在一个模块内，便于将来替换 SQLite 驱动」。
 * 同时这也是唯一的边界：路由层只处理 HTTP 语义（参数、状态码、错误消息），
 * 不写 SQL。这样换驱动或加缓存时，只需要改这一个文件。
 *
 * ## 命名约定
 *
 * 数据库列名用 snake_case（bookmark_id / sort_order），前端用的驼峰字段名
 * （categoryId / order）在这一层翻译。两边各自内部保持一致，
 * 跨界的翻译只发生在一个地方。
 */

/** 业务规则不满足时抛出的错误：带 HTTP 状态码与用户看得懂的中文。 */
export class StoreError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function badRequest(message, code = 'invalid-request') {
  return new StoreError(400, code, message);
}

function notFound(message = '找不到这条数据。') {
  return new StoreError(404, 'not-found', message);
}

/* ───────────────────────── 读取 ───────────────────────── */

/** 读全部分类（按层级顺序 + 序号的稳定排序）。 */
export function loadCategories(db) {
  return db
    .prepare('SELECT id, name, sort_order, parent_id FROM categories ORDER BY sort_order, id')
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      order: row.sort_order,
      parentId: row.parent_id ?? null,
    }));
}

/** 读全部标签与各自的使用次数。 */
export function loadTagCounts(db) {
  return db
    .prepare(
      `SELECT t.name AS name, COUNT(bt.bookmark_id) AS count
         FROM tags t
         LEFT JOIN bookmark_tags bt ON bt.tag_id = t.id
        GROUP BY t.id
        ORDER BY count DESC, t.name ASC`,
    )
    .all()
    .map((row) => ({ name: row.name, count: row.count }));
}

/**
 * 读收藏。默认不含回收站里的（阶段 2 起 deleted_at 非空即为已删除）。
 */
export function loadBookmarks(db, { includeDeleted = false } = {}) {
  const where = includeDeleted ? '' : 'WHERE deleted_at IS NULL';
  const rows = db
    .prepare(`SELECT * FROM bookmarks ${where} ORDER BY sort_order, created_at, id`)
    .all();
  const tagRows = db
    .prepare(
      `SELECT bt.bookmark_id AS bookmark_id, t.name AS name
         FROM bookmark_tags bt JOIN tags t ON t.id = bt.tag_id
        ORDER BY t.name`,
    )
    .all();
  const tagsByBookmark = new Map();
  for (const row of tagRows) {
    const list = tagsByBookmark.get(row.bookmark_id) ?? [];
    list.push(row.name);
    tagsByBookmark.set(row.bookmark_id, list);
  }
  return rows.map((row) => rowToBookmark(row, tagsByBookmark.get(row.id) ?? []));
}

function rowToBookmark(row, tags) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    description: row.description,
    notes: row.notes,
    categoryId: row.category_id,
    favorite: row.favorite === 1,
    order: row.sort_order,
    visits: row.visits,
    lastVisitedAt: row.last_visited_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tags,
    inbox: row.inbox === 1,
    deletedAt: row.deleted_at ?? null,
    linkStatus: row.link_status ?? null,
    linkCheckedAt: row.link_checked_at ?? null,
  };
}

/** 读单条收藏。 */
export function getBookmark(db, id, { includeDeleted = false } = {}) {
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  if (!row) {
    return null;
  }
  if (!includeDeleted && row.deleted_at !== null) {
    return null;
  }
  const tags = db
    .prepare(
      `SELECT t.name AS name FROM bookmark_tags bt JOIN tags t ON t.id = bt.tag_id
        WHERE bt.bookmark_id = ? ORDER BY t.name`,
    )
    .all(id)
    .map((row2) => row2.name);
  return rowToBookmark(row, tags);
}

/** 读整个 store（迁移、导出、快照计数都用它）。 */
export function loadStore(db) {
  return {
    version: STORE_VERSION,
    categories: loadCategories(db),
    bookmarks: loadBookmarks(db),
  };
}

/** 设置项读取（带默认值）。 */
export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

/** 设置项写入。 */
export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, String(value));
}

/** 读取 JSON 设置项。 */
export function getJsonSetting(db, key, fallback) {
  const raw = getSetting(db, key, null);
  if (raw === null) {
    return fallback;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** 写入 JSON 设置项。 */
export function setJsonSetting(db, key, value) {
  setSetting(db, key, JSON.stringify(value));
}

/* ───────────────────────── 写入 ───────────────────────── */

/**
 * 规范化标签列表：去空白、去重（大小写不敏感）、截断长度、限制数量。
 * 与前端 parse.ts 的 sanitizeTags 口径一致。
 */
export function normalizeTagList(tags) {
  if (!Array.isArray(tags)) {
    return [];
  }
  const seen = new Set();
  const result = [];
  for (const raw of tags) {
    const tag = String(raw ?? '').trim().slice(0, MAX_TAG_LENGTH);
    if (!tag) {
      continue;
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(tag);
    if (result.length >= MAX_TAGS_PER_BOOKMARK) {
      break;
    }
  }
  return result;
}

/** 确保兜底分类存在。 */
export function ensureUncategorized(db) {
  const row = db.prepare('SELECT id FROM categories WHERE id = ?').get(UNCATEGORIZED_ID);
  if (!row) {
    db.prepare('INSERT INTO categories (id, name, sort_order, parent_id) VALUES (?, ?, ?, NULL)').run(
      UNCATEGORIZED_ID,
      UNCATEGORIZED_NAME,
      9999,
    );
  }
}

/**
 * 校验分类 id 真实存在；不存在时降级到「未分类」，绝不留下悬空引用。
 *
 * 降级目标必须**先存在**，否则外键约束会直接拒绝这条写入——
 * 「未分类」不是可有可无的兜底，它是外键的落点。
 */
function resolveCategoryId(db, categoryId) {
  const id = String(categoryId ?? '').trim();
  if (id) {
    const row = db.prepare('SELECT id FROM categories WHERE id = ?').get(id);
    if (row) {
      return id;
    }
  }
  ensureUncategorized(db);
  return UNCATEGORIZED_ID;
}

/** 覆盖某条收藏的标签集合。 */
export function setBookmarkTags(db, bookmarkId, tags) {
  db.prepare('DELETE FROM bookmark_tags WHERE bookmark_id = ?').run(bookmarkId);
  for (const name of normalizeTagList(tags)) {
    db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name);
    const tag = db.prepare('SELECT id FROM tags WHERE name = ?').get(name);
    if (!tag) {
      continue;
    }
    db.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (?, ?)').run(
      bookmarkId,
      tag.id,
    );
  }
}

/**
 * 重排全库的 order，使其成为 0..n-1 的连续整数。
 *
 * ## 为什么是**全局**一条序列
 *
 * 手动顺序（拖拽排序、上移/下移）要能在任何过滤视图里都成立。
 * 探索页看到的是「某个一级分类 + 它的二级分类」：如果每个分类各有一条独立序列，
 * 这张列表就是几条互不相干的序列交错的结果——序号重叠，读不出「现在第几」。
 * 改成全局一条序列后，任何视图都是这条序列的一段。
 *
 * 与前端的 `reindexBookmarks`（src/utils/sort.ts）口径一致。
 */
export function reindexAll(db) {
  db.exec(`
    WITH ordered AS (
      SELECT id,
             ROW_NUMBER() OVER (ORDER BY sort_order, created_at, id) - 1 AS new_order
        FROM bookmarks
       WHERE deleted_at IS NULL
    )
    UPDATE bookmarks
       SET sort_order = (SELECT new_order FROM ordered WHERE ordered.id = bookmarks.id)
     WHERE deleted_at IS NULL
       AND id IN (SELECT id FROM ordered)
  `);
}

/**
 * 整份替换 store。
 *
 * 顺序有讲究：先删收藏（外键级联清掉 bookmark_tags），再删分类与标签——
 * 反过来会撞上 `bookmarks.category_id → categories.id` 的外键约束。
 */
export function replaceStore(db, store) {
  return transaction(db, () => {
    replaceStoreInner(db, store);
    return true;
  });
}

/**
 * 替换 store 的实际动作（不开事务）。
 *
 * 单独拆出来是为了让 `writeSnapshotState` 能在**同一个事务里**
 * 「替换 store + 补回孤儿标签」——node:sqlite 不支持嵌套事务，
 * 直接在事务里调 `replaceStore` 会因为内层 BEGIN 报错。
 */
function replaceStoreInner(db, store) {
  db.exec('DELETE FROM bookmarks');
  db.exec('DELETE FROM tags');
  // 先把子分类的父级引用清空，再删分类：直接删父分类会让仍指向它的子分类
  // 触发外键约束失败（「FOREIGN KEY constraint failed」）。
  db.exec('UPDATE categories SET parent_id = NULL');
  db.exec('DELETE FROM categories');
  insertStore(db, store);
}

/**
 * 写回一份快照状态。
 *
 * 与 `replaceStore` 的区别：多把**孤儿标签**补回去。
 * 标签正常情况下都挂在收藏上（`insertStore` 会按收藏的 tags 重建标签表），
 * 但一个标签被删光收藏后会变成孤儿——它在界面上看不见，
 * 却会出现在 `/api/tags` 的计数里。快照要还原的是「那一刻的库」，
 * 所以这种看不见的差别也要还原。
 */
export function writeSnapshotState(db, state) {
  return transaction(db, () => {
    replaceStoreInner(db, {
      version: STORE_VERSION,
      categories: state.categories ?? [],
      bookmarks: state.bookmarks ?? [],
    });
    const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
    for (const name of state.tags ?? []) {
      insertTag.run(name);
    }
    return true;
  });
}

/** 把一份 store 写进库（不删旧数据）。 */
export function insertStore(db, store) {
  ensureUncategorized(db);
  const categories = Array.isArray(store.categories) ? store.categories : [];
  // 先插一级分类再插二级：子分类的外键指向父分类，顺序反了会直接违反约束。
  const roots = categories.filter((category) => !category.parentId);
  const children = categories.filter((category) => category.parentId);
  for (const category of [...roots, ...children]) {
    db.prepare(
      'INSERT OR REPLACE INTO categories (id, name, sort_order, parent_id) VALUES (?, ?, ?, ?)',
    ).run(
      String(category.id),
      String(category.name ?? '').trim(),
      Number.isFinite(category.order) ? category.order : 0,
      category.parentId ?? null,
    );
  }
  for (const bookmark of Array.isArray(store.bookmarks) ? store.bookmarks : []) {
    insertBookmarkRow(db, bookmark);
  }
  // 手动顺序是全局一条序列：导入进来的 order 是旧结构（每个分类各一条），
  // 这里统一重排成 0..n-1，否则序号会跨分类重复，拖拽排序就算不出正确位置。
  reindexAll(db);
}

/**
 * 写入一条收藏（不校验字段，交由调用方）。
 *
 * `categoryId` 单独传，是因为这个函数有**两个来源**：
 * - `insertStore`：客户端传来的 store，字段是驼峰 `categoryId`；
 * - `importFromDatabase`：从快照备份里拷出来的行，字段是蛇形 `category_id`。
 * 早先这里只认驼峰，于是**快照回滚**之后，所有收藏都掉进了「未分类」——
 * 分类还在，收藏却不在它们该在的分类里，看着像数据丢了。
 * 现在由调用方明确指定，两条路径不会再混。
 */
function insertBookmarkRow(db, bookmark, { withTags = true, categoryId } = {}) {
  const url = normalizeUrl(bookmark.url ?? '');
  const now = Date.now();
  const createdAt = Number.isFinite(bookmark.createdAt) ? bookmark.createdAt : now;
  db.prepare(
    `INSERT INTO bookmarks
       (id, name, url, url_norm, description, notes, category_id, favorite, sort_order,
        visits, last_visited_at, created_at, updated_at, deleted_at, inbox, link_status, link_checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    String(bookmark.id),
    String(bookmark.name ?? ''),
    url,
    url,
    String(bookmark.description ?? ''),
    String(bookmark.notes ?? ''),
    resolveCategoryId(db, categoryId ?? bookmark.categoryId),
    bookmark.favorite ? 1 : 0,
    Number.isFinite(bookmark.order) ? bookmark.order : 0,
    Number.isFinite(bookmark.visits) ? bookmark.visits : 0,
    Number.isFinite(bookmark.lastVisitedAt) ? bookmark.lastVisitedAt : 0,
    createdAt,
    Number.isFinite(bookmark.updatedAt) ? bookmark.updatedAt : now,
    bookmark.deletedAt ?? null,
    bookmark.inbox ? 1 : 0,
    bookmark.linkStatus ?? null,
    bookmark.linkCheckedAt ?? null,
  );
  if (withTags) {
    setBookmarkTags(db, String(bookmark.id), bookmark.tags);
  }
}

/**
 * 从另一个 SQLite 库（快照备份）把数据复制进来。
 *
 * 标签 id 不能照抄：目标库的 tags.id 是自增列，直接写死 id 会让
 * sqlite_sequence 与实际内容脱节，下一次插入就可能撞号。
 * 因此按**名称**重新插入标签，再把旧 id 映射到新 id。
 */
export function importFromDatabase(db, source) {
  const categories = source
    .prepare('SELECT id, name, sort_order, parent_id FROM categories')
    .all();
  const bookmarks = source.prepare('SELECT * FROM bookmarks').all();
  const tags = source.prepare('SELECT id, name FROM tags').all();
  const bookmarkTags = source.prepare('SELECT bookmark_id, tag_id FROM bookmark_tags').all();

  return transaction(db, () => {
    db.exec('DELETE FROM bookmarks');
    db.exec('DELETE FROM tags');
    db.exec('UPDATE categories SET parent_id = NULL');
    db.exec('DELETE FROM categories');

    const insertCategory = db.prepare(
      'INSERT INTO categories (id, name, sort_order, parent_id) VALUES (?, ?, ?, ?)',
    );
    for (const category of categories) {
      insertCategory.run(category.id, category.name, category.sort_order, category.parent_id ?? null);
    }

    const tagIdMap = new Map();
    const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
    const selectTag = db.prepare('SELECT id FROM tags WHERE name = ?');
    for (const tag of tags) {
      insertTag.run(tag.name);
      const row = selectTag.get(tag.name);
      if (row) {
        tagIdMap.set(tag.id, row.id);
      }
    }

    for (const bookmark of bookmarks) {
      insertBookmarkRow(db, bookmark, {
        withTags: false,
        categoryId: bookmark.category_id,
      });
    }

    const insertBookmarkTag = db.prepare(
      'INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (?, ?)',
    );
    for (const link of bookmarkTags) {
      const tagId = tagIdMap.get(link.tag_id);
      if (tagId !== undefined) {
        insertBookmarkTag.run(link.bookmark_id, tagId);
      }
    }

    reindexAll(db);
    return true;
  });
}

/**
 * 新增收藏。
 *
 * 服务端负责 id、时间戳与顺序：前端只提交用户填的内容。
 * 这样「顺序」这件事只有一处说了算，不会出现前端排好的序被后端覆盖。
 */
export function addBookmark(db, input) {
  const name = String(input.name ?? '').trim();
  if (!name) {
    throw badRequest('站名不能为空。');
  }
  const url = normalizeUrl(input.url ?? '');
  if (!isValidNormalizedUrl(url)) {
    throw badRequest('网址不合法，只支持 http/https。');
  }
  if (url.length > MAX_URL_LENGTH) {
    throw badRequest(`网址过长（超过 ${MAX_URL_LENGTH} 字符）。`);
  }
  const categoryId = resolveCategoryId(db, input.categoryId);
  const now = Date.now();
  const id = createId('bm');
  // 手动顺序是全局一条序列：新增的排在最后。
  const order = db.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE deleted_at IS NULL').get().n ?? 0;

  db.prepare(
    `INSERT INTO bookmarks
       (id, name, url, url_norm, description, notes, category_id, favorite, sort_order,
        visits, last_visited_at, created_at, updated_at, deleted_at, inbox, link_status, link_checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?, NULL, ?, NULL, NULL)`,
  ).run(
    id,
    name,
    url,
    url,
    String(input.description ?? ''),
    String(input.notes ?? ''),
    categoryId,
    order,
    now,
    now,
    input.inbox ? 1 : 0,
  );
  setBookmarkTags(db, id, input.tags);
  return getBookmark(db, id);
}

/** 编辑收藏。 */
export function updateBookmark(db, id, input) {
  const current = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  if (!current) {
    throw notFound('这条收藏已经不存在了。');
  }
  const name = input.name === undefined ? current.name : String(input.name).trim();
  if (!name) {
    throw badRequest('站名不能为空。');
  }
  const rawUrl = input.url === undefined ? current.url : normalizeUrl(input.url);
  if (!isValidNormalizedUrl(rawUrl)) {
    throw badRequest('网址不合法，只支持 http/https。');
  }
  if (rawUrl.length > MAX_URL_LENGTH) {
    throw badRequest(`网址过长（超过 ${MAX_URL_LENGTH} 字符）。`);
  }
  const categoryId =
    input.categoryId === undefined
      ? current.category_id
      : resolveCategoryId(db, input.categoryId);
  db.prepare(
    `UPDATE bookmarks
        SET name = ?, url = ?, url_norm = ?, description = ?, notes = ?, category_id = ?,
            updated_at = ?, inbox = ?
      WHERE id = ?`,
  ).run(
    name,
    rawUrl,
    rawUrl,
    input.description === undefined ? current.description : String(input.description),
    input.notes === undefined ? current.notes : String(input.notes),
    categoryId,
    Date.now(),
    input.inbox === undefined ? current.inbox : input.inbox ? 1 : 0,
    id,
  );
  if (input.tags !== undefined) {
    setBookmarkTags(db, id, input.tags);
  }
  return getBookmark(db, id);
}

/** 软删除：进回收站。 */
export function softDeleteBookmark(db, id) {
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  if (!row) {
    throw notFound('这条收藏已经不存在了。');
  }
  db.prepare('UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
    Date.now(),
    Date.now(),
    id,
  );
  reindexAll(db);
  return true;
}

/** 从回收站还原。 */
export function restoreBookmark(db, id) {
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  if (!row) {
    throw notFound('这条收藏已经不存在了。');
  }
  db.prepare('UPDATE bookmarks SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(
    Date.now(),
    id,
  );
  reindexAll(db);
  return getBookmark(db, id);
}

/** 彻底删除。 */
export function purgeBookmark(db, id) {
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  if (!row) {
    throw notFound('这条收藏已经不存在了。');
  }
  db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id);
  reindexAll(db);
  return true;
}

/** 记录一次访问：次数 +1、更新时间戳，并写一条访问明细（阶段 4 的统计来源）。 */
export function recordVisit(db, id) {
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  if (!row) {
    throw notFound('这条收藏已经不存在了。');
  }
  const now = Date.now();
  db.prepare('UPDATE bookmarks SET visits = visits + 1, last_visited_at = ? WHERE id = ?').run(
    now,
    id,
  );
  db.prepare('INSERT INTO visit_log (bookmark_id, visited_at) VALUES (?, ?)').run(id, now);
  const updated = db.prepare('SELECT visits, last_visited_at FROM bookmarks WHERE id = ?').get(id);
  return { visits: updated.visits, lastVisitedAt: updated.last_visited_at };
}

/**
 * 切换常用标记。
 *
 * 常用状态**不影响**手动顺序：顺序是全局一条序列，与分类、常用都无关。
 */
export function toggleFavorite(db, id) {
  const row = db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
  if (!row) {
    throw notFound('这条收藏已经不存在了。');
  }
  const next = row.favorite === 1 ? 0 : 1;
  db.prepare('UPDATE bookmarks SET favorite = ?, updated_at = ? WHERE id = ?').run(
    next,
    Date.now(),
    id,
  );
  return getBookmark(db, id);
}

/**
 * 批量重排：一次事务写入新顺序。
 *
 * 拖拽排序用：拖完只发一次请求，而不是每跨过一个卡片就写一次库。
 *
 * 客户端算好的 pairs 只覆盖**受影响的那一段**（见前端 utils/dragSort.ts），
 * 其余条目的序号一字不动，因此这里不需要重排全库——只把写入的几条按新序号落库。
 */
export function reorderBookmarks(db, pairs) {
  return transaction(db, () => {
    const update = db.prepare('UPDATE bookmarks SET sort_order = ? WHERE id = ?');
    for (const pair of pairs) {
      update.run(Number(pair.order) || 0, String(pair.id));
    }
    return true;
  });
}

/**
 * 批量操作：移动分类 / 删除 / 设常用 / 打标签 / 还原。
 */
export function bulkAction(db, ids, action, payload = {}) {
  const list = Array.isArray(ids) ? ids.map((id) => String(id)) : [];
  if (list.length === 0) {
    return 0;
  }
  const placeholders = list.map(() => '?').join(',');
  return transaction(db, () => {
    let affected = 0;
    switch (action) {
      case 'move': {
        const categoryId = resolveCategoryId(db, payload.categoryId);
        const rows = db
          .prepare(`SELECT id, category_id, favorite FROM bookmarks WHERE id IN (${placeholders})`)
          .all(...list);
        // 源分组必须在改分类**之前**记下来：改完就再也看不出这些条目原本属于哪一组。
        const update = db.prepare(
          'UPDATE bookmarks SET category_id = ?, updated_at = ? WHERE id = ?',
        );
        const now = Date.now();
        for (const row of rows) {
          update.run(categoryId, now, row.id);
          affected += 1;
        }
        break;
      }
      case 'delete': {
        const now = Date.now();
        const rows = db
          .prepare(`SELECT id, category_id, favorite FROM bookmarks WHERE id IN (${placeholders})`)
          .all(...list);
        const update = db.prepare(
          'UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE id = ?',
        );
        for (const row of rows) {
          update.run(now, now, row.id);
          affected += 1;
        }
        // 删除会让序号出现空洞，全库重排一次把它们压实。
        reindexAll(db);
        break;
      }
      case 'restore': {
        const now = Date.now();
        const rows = db
          .prepare(`SELECT id, category_id, favorite FROM bookmarks WHERE id IN (${placeholders})`)
          .all(...list);
        const update = db.prepare(
          'UPDATE bookmarks SET deleted_at = NULL, updated_at = ? WHERE id = ?',
        );
        for (const row of rows) {
          update.run(now, row.id);
          affected += 1;
        }
        reindexAll(db);
        break;
      }
      case 'favorite': {
        const favorite = payload.favorite ? 1 : 0;
        const rows = db
          .prepare(`SELECT id, category_id, favorite FROM bookmarks WHERE id IN (${placeholders})`)
          .all(...list);
        const update = db.prepare(
          'UPDATE bookmarks SET favorite = ?, updated_at = ? WHERE id = ?',
        );
        const now = Date.now();
        for (const row of rows) {
          update.run(favorite, now, row.id);
          affected += 1;
        }
        break;
      }
      case 'tag': {
        const tags = normalizeTagList(payload.tags);
        const rows = db
          .prepare(`SELECT id FROM bookmarks WHERE id IN (${placeholders})`)
          .all(...list);
        for (const row of rows) {
          const current = getBookmark(db, row.id);
          const merged = normalizeTagList([...(current?.tags ?? []), ...tags]);
          setBookmarkTags(db, row.id, merged);
          affected += 1;
        }
        break;
      }
      case 'inbox': {
        const inbox = payload.inbox ? 1 : 0;
        const update = db.prepare('UPDATE bookmarks SET inbox = ?, updated_at = ? WHERE id = ?');
        const now = Date.now();
        for (const id of list) {
          update.run(inbox, now, id);
          affected += 1;
        }
        break;
      }
      case 'archive': {
        // 归档：移动到指定分类（不给就用原分类）并清掉收集箱标记。
        const categoryId = payload.categoryId
          ? resolveCategoryId(db, payload.categoryId)
          : null;
        const rows = db
          .prepare(`SELECT id, category_id FROM bookmarks WHERE id IN (${placeholders})`)
          .all(...list);
        const update = db.prepare(
          'UPDATE bookmarks SET category_id = ?, inbox = 0, updated_at = ? WHERE id = ?',
        );
        const now = Date.now();
        for (const row of rows) {
          update.run(categoryId ?? row.category_id, now, row.id);
          affected += 1;
        }
        break;
      }
      default:
        throw badRequest(`未知的批量操作：${action}`);
    }
    return affected;
  });
}

/* ───────────────────────── 分类 ───────────────────────── */

/** 分类名比较：大小写不敏感，避免「AI 工具」与「ai 工具」并存。 */
export function isSameName(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

/** 新增分类。 */
export function addCategory(db, name, parentId = null) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) {
    throw badRequest('分类名不能为空。');
  }
  const parent =
    parentId && db.prepare('SELECT id FROM categories WHERE id = ?').get(parentId)
      ? parentId
      : null;
  const exists = db
    .prepare('SELECT id, name FROM categories WHERE parent_id IS ? AND name = ?')
    .all(parent, trimmed);
  if (exists.some((row) => isSameName(row.name, trimmed))) {
    throw new StoreError(409, 'duplicate-category', '同一层级下已经有同名分类。');
  }
  const maxOrder =
    db
      .prepare(
        'SELECT MAX(sort_order) AS m FROM categories WHERE parent_id IS ?',
      )
      .get(parent).m ?? -1;
  const id = createId('cat');
  db.prepare('INSERT INTO categories (id, name, sort_order, parent_id) VALUES (?, ?, ?, ?)').run(
    id,
    trimmed,
    maxOrder + 1,
    parent,
  );
  return { id, name: trimmed, order: maxOrder + 1, parentId: parent };
}

/** 重命名分类。 */
export function renameCategory(db, id, name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) {
    throw badRequest('分类名不能为空。');
  }
  if (id === UNCATEGORIZED_ID) {
    throw badRequest('「未分类」不可重命名。');
  }
  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!row) {
    throw notFound('这个分类已经不存在了。');
  }
  const siblings = db
    .prepare('SELECT id, name FROM categories WHERE parent_id IS ? AND id != ?')
    .all(row.parent_id ?? null, id);
  if (siblings.some((item) => isSameName(item.name, trimmed))) {
    throw new StoreError(409, 'duplicate-category', '同一层级下已经有同名分类。');
  }
  db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(trimmed, id);
  return { id, name: trimmed, order: row.sort_order, parentId: row.parent_id ?? null };
}

/**
 * 删除分类：其下收藏移入「未分类」，其下二级分类一并删除。
 *
 * 一级分类被删时必须连同二级分类一起删，否则子分类会变成指向不存在父级的孤儿。
 */
export function deleteCategory(db, id) {
  if (id === UNCATEGORIZED_ID) {
    throw badRequest('「未分类」不可删除。');
  }
  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!row) {
    throw notFound('这个分类已经不存在了。');
  }
  const children = db
    .prepare('SELECT id FROM categories WHERE parent_id = ?')
    .all(id)
    .map((item) => item.id);
  const doomed = new Set([id, ...children]);
  ensureUncategorized(db);
  const placeholders = [...doomed].map(() => '?').join(',');
  const moved =
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookmarks WHERE deleted_at IS NULL AND category_id IN (${placeholders})`,
      )
      .get(...doomed).n ?? 0;
  db.prepare(
    `UPDATE bookmarks SET category_id = ?, updated_at = ? WHERE deleted_at IS NULL AND category_id IN (${placeholders})`,
  ).run(UNCATEGORIZED_ID, Date.now(), ...doomed);
  db.prepare(`DELETE FROM categories WHERE id IN (${placeholders})`).run(...doomed);
  reindexAll(db);
  return { movedBookmarks: moved };
}

/* ───────────────────────── 访问统计 ───────────────────────── */

/**
 * 访问统计：近 N 天的趋势、分类分布、Top 收藏。
 *
 * 数据来源是 visit_log（每次访问写一条明细），而不是 bookmarks.visits 的累加值：
 * 后者只能给出总数，给不出「哪天访问得多」。
 */
export function loadStats(db, days = 30) {
  const since = Date.now() - days * 24 * 60 * 60 * 1000;

  const dailyRows = db
    .prepare(
      `SELECT date(visited_at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS count
         FROM visit_log WHERE visited_at >= ? GROUP BY day ORDER BY day`,
    )
    .all(since);
  const dailyMap = new Map(dailyRows.map((row) => [row.day, row.count]));

  // 补齐没有访问的日子：趋势图要连续，缺口不能靠读者自己脑补。
  const daily = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(Date.now() - offset * 24 * 60 * 60 * 1000)
      .toLocaleDateString('sv-SE')
      .replace(/-/g, '-');
    daily.push({ date: day, count: dailyMap.get(day) ?? 0 });
  }

  const byCategory = db
    .prepare(
      `SELECT COALESCE(c.name, '未分类') AS name, COUNT(*) AS count
         FROM visit_log v
         JOIN bookmarks b ON b.id = v.bookmark_id
         LEFT JOIN categories c ON c.id = b.category_id
        WHERE v.visited_at >= ?
        GROUP BY b.category_id
        ORDER BY count DESC`,
    )
    .all(since)
    .map((row) => ({ name: row.name, count: row.count }));

  const top = db
    .prepare(
      `SELECT b.name AS name, b.url AS url, COUNT(*) AS count
         FROM visit_log v
         JOIN bookmarks b ON b.id = v.bookmark_id
        WHERE v.visited_at >= ?
        GROUP BY v.bookmark_id
        ORDER BY count DESC, b.name ASC
        LIMIT 10`,
    )
    .all(since)
    .map((row) => ({ name: row.name, url: row.url, count: row.count }));

  const total = db
    .prepare('SELECT COUNT(*) AS n FROM visit_log WHERE visited_at >= ?')
    .get(since).n ?? 0;

  return { days, total, daily, byCategory, top };
}

/* ───────────────────────── 搜索 ───────────────────────── */

/**
 * 把用户输入转成 FTS5 的短语查询。
 *
 * 用双引号包住整体：引号里的内容是字面量，`*`、`-`、`OR` 这些 FTS 语法符号
 * 不会被当成语法解析，用户搜 `a-b` 也不会因为语法错误而整条查询失败。
 * 引号内部的双引号按 FTS5 规则要写两个。
 */
export function toFtsQuery(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return null;
  }
  return `"${trimmed.replace(/"/g, '""')}"`;
}

/**
 * 组合筛选 + 全文检索。
 *
 * 检索口径与改造前的前端过滤保持一致：站名、描述、备注、网址、标签、分类名
 * 都能命中。差别只在实现方式——这里走 FTS5 索引 + SQL 关联，而不是全量 JS 过滤。
 */
export function searchBookmarks(db, params = {}) {
  const q = String(params.q ?? '').trim();
  const limit = Math.min(Math.max(Number(params.limit) || 50, 1), 500);
  const offset = Math.max(Number(params.offset) || 0, 0);
  const conditions = [];
  const values = [];

  const trash = params.trash === '1' || params.trash === true;
  conditions.push(trash ? 'b.deleted_at IS NOT NULL' : 'b.deleted_at IS NULL');

  if (params.inbox === '1') {
    conditions.push('b.inbox = 1');
  } else {
    // 收集箱里的条目**不出现在正常列表**里。
    // 它们是「还没决定放哪个分类」的暂存项，归档之后才回到正常列表。
    conditions.push('b.inbox = 0');
  }
  if (params.favorite === '1') {
    conditions.push('b.favorite = 1');
  }
  if (params.category) {
    // 分类可以传一串 id（逗号分隔）：探索页选中一级分类时要连它的二级分类一起看。
    const ids = String(params.category)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (ids.length === 1) {
      conditions.push('b.category_id = ?');
      values.push(ids[0]);
    } else if (ids.length > 1) {
      conditions.push(`b.category_id IN (${ids.map(() => '?').join(',')})`);
      values.push(...ids);
    }
  }
  if (params.status) {
    const status = Number(params.status);
    if (Number.isFinite(status)) {
      conditions.push('b.link_status = ?');
      values.push(status);
    }
  }
  if (params.tag) {
    conditions.push(
      'EXISTS (SELECT 1 FROM bookmark_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.bookmark_id = b.id AND t.name = ?)',
    );
    values.push(String(params.tag));
  }

  if (q) {
    const like = `%${q.toLowerCase()}%`;
    // trigram 分词器要三个字符以上才建索引，短于三个字符的查询改用 LIKE 兜底。
    const useFts = [...q].length >= 3;
    const textConditions = ['b.name LIKE ?', 'b.description LIKE ?', 'b.notes LIKE ?', 'b.url LIKE ?'];
    const textValues = [like, like, like, like];
    if (useFts) {
      conditions.push(
        // 用 rowid 比对而不是 b.id：FTS5 外部内容表的索引键是主表的 rowid，
        // 而 b.id 是文本主键，两者根本不是一回事。
        `(b.rowid IN (SELECT rowid FROM bookmarks_fts WHERE bookmarks_fts MATCH ?)
          OR EXISTS (SELECT 1 FROM bookmark_tags bt2 JOIN tags t2 ON t2.id = bt2.tag_id
                      WHERE bt2.bookmark_id = b.id AND t2.name LIKE ?)
          OR EXISTS (SELECT 1 FROM categories c WHERE c.id = b.category_id AND c.name LIKE ?))`,
      );
      values.push(toFtsQuery(q), like, like);
    } else {
      conditions.push(
        `(${textConditions.join(' OR ')}
          OR EXISTS (SELECT 1 FROM bookmark_tags bt2 JOIN tags t2 ON t2.id = bt2.tag_id
                      WHERE bt2.bookmark_id = b.id AND t2.name LIKE ?)
          OR EXISTS (SELECT 1 FROM categories c WHERE c.id = b.category_id AND c.name LIKE ?))`,
      );
      values.push(...textValues, like, like);
    }
  }

  const where = conditions.join(' AND ');
  const total =
    db.prepare(`SELECT COUNT(*) AS n FROM bookmarks b WHERE ${where}`).get(...values).n ?? 0;

  const order =
    params.sort === 'visits-asc'
      ? 'b.visits ASC, b.sort_order ASC, b.created_at ASC'
      : params.sort === 'created-desc'
        ? 'b.created_at DESC'
        : params.sort === 'order-asc'
          ? 'b.sort_order ASC, b.created_at ASC'
          : 'b.visits DESC, b.sort_order ASC, b.created_at ASC';

  const rows = db
    .prepare(
      `SELECT b.* FROM bookmarks b WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
    )
    .all(...values, limit, offset);

  const tagRows =
    rows.length === 0
      ? []
      : db
          .prepare(
            `SELECT bt.bookmark_id AS bookmark_id, t.name AS name
               FROM bookmark_tags bt JOIN tags t ON t.id = bt.tag_id
              WHERE bt.bookmark_id IN (${rows.map(() => '?').join(',')}) ORDER BY t.name`,
          )
          .all(...rows.map((row) => row.id));
  const tagsByBookmark = new Map();
  for (const row of tagRows) {
    const list = tagsByBookmark.get(row.bookmark_id) ?? [];
    list.push(row.name);
    tagsByBookmark.set(row.bookmark_id, list);
  }

  return {
    items: rows.map((row) => rowToBookmark(row, tagsByBookmark.get(row.id) ?? [])),
    total,
  };
}
