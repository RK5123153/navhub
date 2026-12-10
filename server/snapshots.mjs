import { gunzipSync, gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_SNAPSHOT_COUNT,
  SNAPSHOT_AUTO_LIMIT,
  SNAPSHOT_MANUAL_LIMIT,
} from '../shared/constants.mjs';
import { transaction } from './db.mjs';
import {
  importFromDatabase,
  loadStore,
  loadTagCounts,
  writeSnapshotState,
} from './store.mjs';

/**
 * 快照（撤销点）：增量存储。
 *
 * ## 快照能防什么
 *
 * **能防**：误操作。误导入覆盖、误批量删除——这些是「用户自己点错了」，
 * 快照可以一键回滚。
 *
 * **不能防**：磁盘损坏、文件被误删。快照文件就在同一个 data/ 目录下，
 * 所以它不是数据安全的终极兜底——真正能救数据的仍然是「导出到文件系统」。
 *
 * ## 为什么是「共享基座 + 独立增量」而不是线性链
 *
 * 线性链（快照 1 = 全量，快照 2 = 相对 1 的差量，依次类推）有个死结：
 * 链是线性的，**只有最老的那一节能被直接丢掉**；中间那节删不得，
 * 因为后面的增量是相对它算的。
 *
 * 死结的代价是「自动备份优先被淘汰」在链式模型里根本做不到——
 * 而那正是「手动备份不被自动备份挤掉」要的前提。
 *
 * 所以改成：
 * - **一个共享基座**：某一时刻的全量状态，磁盘上一个文件，界面上不显示；
 * - **每个快照 = 相对基座的增量**：恢复快照 i = 基座 + 增量 i，
 *   **互相独立**，删哪一份都不影响其它份。
 *
 * 代价是增量相对基座算，时间久了会变大——所以有「重新锚定」：
 * 所有增量加起来比基座还大时，把基座换成最老那份保留快照的状态，
 * 并把其余增量重算一遍（见 reanchorBase）。
 *
 * ## 为什么不做压缩与预算淘汰
 *
 * 改造前快照存在 localStorage 里，必须压缩并按 5MB 配额做预算淘汰，
 * 于是有了一整套「压缩 / 编码 / 校验 / 预算」复杂度。现在快照是磁盘上的
 * gzip 文件，保留策略回到最简单的**份数上限**。
 */

/** 基座在 snapshots 表里的固定 id。基座不是用户可见的快照，只是锚。 */
const BASE_ID = 'snap_base';

/** 基座与增量的文件格式版本。 */
const STATE_FORMAT = 'navhub-state';
const DELTA_FORMAT = 'navhub-delta';
const FORMAT_VERSION = 1;

/* ───────────────────────── 状态与差量 ───────────────────────── */

/**
 * 采集一份完整状态。
 *
 * 放在事务里读：WAL 模式下读事务看到的是一个**一致快照**，
 * 不会读到「收藏改了、标签还没改」的中间状态。
 */
export function captureState(db) {
  return transaction(db, () => {
    const store = loadStore(db);
    return {
      categories: store.categories,
      bookmarks: store.bookmarks,
      // 标签表里可能存在没挂任何收藏的孤儿标签，一并记下来。
      tags: loadTagCounts(db).map((item) => item.name),
    };
  });
}

function sameTags(a = [], b = []) {
  if (a.length !== b.length) {
    return false;
  }
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((tag, index) => tag === right[index]);
}

function sameCategory(a, b) {
  return (
    a.name === b.name &&
    a.order === b.order &&
    (a.parentId ?? null) === (b.parentId ?? null)
  );
}

function sameBookmark(a, b) {
  return (
    a.name === b.name &&
    a.url === b.url &&
    a.description === b.description &&
    a.notes === b.notes &&
    a.categoryId === b.categoryId &&
    a.favorite === b.favorite &&
    a.order === b.order &&
    a.visits === b.visits &&
    a.lastVisitedAt === b.lastVisitedAt &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    (a.deletedAt ?? null) === (b.deletedAt ?? null) &&
    a.inbox === b.inbox &&
    (a.linkStatus ?? null) === (b.linkStatus ?? null) &&
    (a.linkCheckedAt ?? null) === (b.linkCheckedAt ?? null) &&
    sameTags(a.tags, b.tags)
  );
}

/** 按 id 比对两份列表，得出新增/修改/删除。 */
function diffById(prevList = [], nextList = [], isSame) {
  const prevById = new Map(prevList.map((item) => [item.id, item]));
  const nextById = new Map(nextList.map((item) => [item.id, item]));
  return {
    added: nextList.filter((item) => !prevById.has(item.id)),
    updated: nextList.filter((item) => {
      const prev = prevById.get(item.id);
      return prev !== undefined && !isSame(prev, item);
    }),
    removed: prevList.filter((item) => !nextById.has(item.id)).map((item) => item.id),
  };
}

/** 按名称比对标签集合。 */
function diffNames(prevList = [], nextList = []) {
  const prev = new Set(prevList);
  const next = new Set(nextList);
  return {
    added: nextList.filter((name) => !prev.has(name)),
    removed: prevList.filter((name) => !next.has(name)),
  };
}

/** 算出「从 prev 到 next」的增量。 */
export function diffStates(prev, next) {
  return {
    format: DELTA_FORMAT,
    formatVersion: FORMAT_VERSION,
    categories: diffById(prev?.categories, next?.categories, sameCategory),
    bookmarks: diffById(prev?.bookmarks, next?.bookmarks, sameBookmark),
    tags: diffNames(prev?.tags, next?.tags),
  };
}

/** 把增量套到状态上，得到新状态。 */
export function applyDelta(state, delta) {
  const applyRows = (list = [], part = {}) => {
    const byId = new Map(list.map((item) => [item.id, item]));
    for (const row of part.added ?? []) {
      byId.set(row.id, row);
    }
    for (const row of part.updated ?? []) {
      byId.set(row.id, row);
    }
    for (const id of part.removed ?? []) {
      byId.delete(id);
    }
    return [...byId.values()];
  };

  const tags = new Set(state?.tags ?? []);
  for (const name of delta?.tags?.added ?? []) {
    tags.add(name);
  }
  for (const name of delta?.tags?.removed ?? []) {
    tags.delete(name);
  }

  return {
    categories: applyRows(state?.categories, delta?.categories),
    bookmarks: applyRows(state?.bookmarks, delta?.bookmarks),
    tags: [...tags],
  };
}

/* ───────────────────────── 文件读写 ───────────────────────── */

function writeJsonGz(filePath, value) {
  writeFileSync(filePath, gzipSync(Buffer.from(JSON.stringify(value), 'utf8'), { level: 9 }));
}

function readJsonGz(filePath) {
  return JSON.parse(gunzipSync(readFileSync(filePath)).toString('utf8'));
}

function fileSize(filePath) {
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

/* ───────────────────────── 元信息 ───────────────────────── */

/**
 * 列出用户可见的快照（不含基座）。
 *
 * 旧的 `.db` 全量快照（kind='full-db'）也在列表里——它们还能恢复，
 * 只是走的是旧路径。
 */
export function listSnapshots(db) {
  return db
    .prepare(
      `SELECT id, created_at, reason, bookmark_count, category_count, file_path, bytes,
              kind, chain, base_id
         FROM snapshots
        WHERE kind != 'base'
        ORDER BY created_at DESC`,
    )
    .all()
    .map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      reason: row.reason,
      bookmarkCount: row.bookmark_count,
      categoryCount: row.category_count,
      bytes: row.bytes,
      kind: row.kind,
      chain: row.chain,
    }));
}

/** 读基座状态（没有基座返回 null）。 */
function readBase(db) {
  const row = db.prepare('SELECT id, file_path FROM snapshots WHERE kind = ?').get('base');
  if (!row || !existsSync(row.file_path)) {
    return null;
  }
  try {
    const payload = readJsonGz(row.file_path);
    return { id: row.id, filePath: row.file_path, state: payload.state };
  } catch {
    // 基座文件损坏：当成没有基座（下次存快照会重建）。
    return null;
  }
}

/** 写基座（新建或替换）。 */
function writeBase(ctx, db, state, createdAt = Date.now()) {
  mkdirSync(ctx.backupDir, { recursive: true });
  const filePath = join(ctx.backupDir, `${BASE_ID}.json.gz`);
  writeJsonGz(filePath, {
    format: STATE_FORMAT,
    formatVersion: FORMAT_VERSION,
    createdAt,
    state,
  });
  db.prepare(
    `INSERT INTO snapshots (id, created_at, reason, bookmark_count, category_count, file_path, bytes, kind, chain, base_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'base', 'base', NULL)
     ON CONFLICT(id) DO UPDATE SET file_path = excluded.file_path,
                                   bytes = excluded.bytes,
                                   created_at = excluded.created_at`,
  ).run(
    BASE_ID,
    createdAt,
    'base',
    state.bookmarks.length,
    state.categories.length,
    filePath,
    fileSize(filePath),
  );
  return { id: BASE_ID, filePath, state };
}

/** 删掉一个快照的元信息与文件。 */
function removeSnapshot(db, id) {
  const row = db.prepare('SELECT file_path FROM snapshots WHERE id = ?').get(id);
  db.prepare('DELETE FROM snapshots WHERE id = ?').run(id);
  if (row?.file_path) {
    try {
      rmSync(row.file_path, { force: true });
    } catch {
      // 文件已经不在了：元信息照样要删，否则列表里会留下点不动的幽灵条目。
    }
  }
}

/* ───────────────────────── 创建快照 ───────────────────────── */

/**
 * 创建一份快照。
 *
 * @param reason 'manual' 或自动触发的原因（before-import / before-bulk-delete）
 * @returns 新快照的元信息
 */
export function createSnapshot(ctx, db, reason) {
  mkdirSync(ctx.backupDir, { recursive: true });
  const chain = reason === 'manual' ? 'manual' : 'auto';
  const now = Date.now();
  const id = `snap_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const current = captureState(db);
  const base = readBase(db);
  // 没有基座就拿当前状态当基座：这份快照的增量就是空的，
  // 恢复它 = 恢复基座 = 恢复此刻的样子。
  const anchor = base ?? writeBase(ctx, db, current, now);

  const delta = diffStates(anchor.state, current);
  const filePath = join(ctx.backupDir, `${id}.json.gz`);
  writeJsonGz(filePath, {
    format: DELTA_FORMAT,
    formatVersion: FORMAT_VERSION,
    createdAt: now,
    reason,
    delta,
  });

  db.prepare(
    `INSERT INTO snapshots
       (id, created_at, reason, bookmark_count, category_count, file_path, bytes, kind, chain, base_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'delta', ?, ?)`,
  ).run(
    id,
    now,
    reason,
    current.bookmarks.length,
    current.categories.length,
    filePath,
    fileSize(filePath),
    chain,
    anchor.id,
  );

  pruneSnapshots(ctx, db);
  reanchorBase(ctx, db);

  return {
    id,
    createdAt: now,
    reason,
    bookmarkCount: current.bookmarks.length,
    categoryCount: current.categories.length,
    bytes: fileSize(filePath),
    kind: 'delta',
    chain,
  };
}

/**
 * 淘汰超出额度的快照。
 *
 * 手动与自动**分开计数**：手动链满了才动手动链，自动链满了才动自动链。
 * 这样自动备份（导入/批量删除前存的）不会把用户手动存的那份挤掉。
 */
function pruneSnapshots(ctx, db) {
  const limits = { manual: SNAPSHOT_MANUAL_LIMIT, auto: SNAPSHOT_AUTO_LIMIT };

  for (const [chain, limit] of Object.entries(limits)) {
    const rows = db
      .prepare(
        `SELECT id FROM snapshots WHERE kind = 'delta' AND chain = ?
          ORDER BY created_at DESC`,
      )
      .all(chain);
    for (const row of rows.slice(limit)) {
      removeSnapshot(db, row.id);
    }
  }

  // 总量上限（含旧格式的全量快照）：超了就从最老的开始删。
  const visible = db
    .prepare(`SELECT id FROM snapshots WHERE kind != 'base' ORDER BY created_at DESC`)
    .all();
  for (const row of visible.slice(MAX_SNAPSHOT_COUNT)) {
    removeSnapshot(db, row.id);
  }
  void ctx;
}

/**
 * 重新锚定基座。
 *
 * 增量都是相对基座算的，改得越多增量越大。当所有增量加起来比基座还大时，
 * 保留基座就不划算了——这时把基座换成「最老那份保留快照」的状态，
 * 并把其余增量重算为相对新基座。
 *
 * 顺序很重要：**先把所有需要的状态在内存里重建出来**，再动文件。
 * 基座一旦被覆盖，旧增量就没法再算了。
 */
function reanchorBase(ctx, db) {
  const base = readBase(db);
  if (!base) {
    return;
  }
  const rows = db
    .prepare(
      `SELECT id, created_at, file_path FROM snapshots
        WHERE kind = 'delta' ORDER BY created_at ASC`,
    )
    .all();
  if (rows.length === 0) {
    return;
  }

  const deltaBytes = rows.reduce((sum, row) => sum + fileSize(row.file_path), 0);
  const baseBytes = fileSize(base.filePath);
  if (deltaBytes <= baseBytes) {
    return;
  }

  // 先在内存里把每份快照的状态重建出来（此时基座还在）。
  const rebuilt = rows.map((row) => {
    const payload = readJsonGz(row.file_path);
    return { row, state: applyDelta(base.state, payload.delta) };
  });
  const anchorState = rebuilt[0].state;

  // 基座换成最老那份的状态。
  const newBase = writeBase(ctx, db, anchorState, Date.now());

  // 其余增量重算为相对新基座。
  for (const item of rebuilt) {
    const delta = diffStates(anchorState, item.state);
    writeJsonGz(item.row.file_path, {
      format: DELTA_FORMAT,
      formatVersion: FORMAT_VERSION,
      createdAt: item.row.created_at,
      reason: 'reanchored',
      delta,
    });
    db.prepare('UPDATE snapshots SET bytes = ?, base_id = ? WHERE id = ?').run(
      fileSize(item.row.file_path),
      newBase.id,
      item.row.id,
    );
  }
}

/* ───────────────────────── 删除与恢复 ───────────────────────── */

/** 删除一份快照。 */
export function deleteSnapshot(db, id) {
  const row = db.prepare('SELECT id, kind FROM snapshots WHERE id = ?').get(id);
  if (!row) {
    return false;
  }
  // 基座不是用户可见的快照，它只是所有增量的锚——删了会让现存增量失去依托。
  if (row.kind === 'base') {
    return false;
  }
  removeSnapshot(db, id);
  return true;
}

/**
 * 恢复一份快照。
 *
 * 增量路径：基座 + 该快照的增量 → 状态 → 一次事务写回主库。
 * 旧路径（.db 全量快照）：直接把数据拷回主库。
 *
 * 整个写回在一个事务里完成——要么整份恢复，要么原样不动。
 */
export function rollbackSnapshot(ctx, db, id) {
  const row = db.prepare('SELECT id, file_path, kind, base_id FROM snapshots WHERE id = ?').get(id);
  if (!row || !existsSync(row.file_path)) {
    return false;
  }

  if (row.kind === 'full-db') {
    const source = new DatabaseSync(row.file_path, { readOnly: true });
    try {
      importFromDatabase(db, source);
    } finally {
      source.close();
    }
    return true;
  }

  const base = readBase(db);
  if (!base) {
    return false;
  }
  const payload = readJsonGz(row.file_path);
  const state = applyDelta(base.state, payload.delta);
  writeSnapshotState(db, state);
  void ctx;
  return true;
}
