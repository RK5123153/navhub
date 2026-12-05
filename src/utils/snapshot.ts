import {
  MAX_SNAPSHOT_COUNT,
  SNAPSHOT_BUDGET_RATIO,
  SNAPSHOT_INDEX_KEY,
  SNAPSHOT_KEY_PREFIX,
  STORAGE_QUOTA_CHARS,
} from '../constants';
import type { BookmarkStore, SnapshotMeta, SnapshotReason } from '../types';
import { compress, decompress, isCompressionSupported } from './compress';
import { createId } from './id';
import { measureTotalChars, readRaw, removeRaw, writeRaw } from './storage';

/**
 * 撤销点（快照）。
 *
 * ## 快照能防什么、不能防什么
 *
 * **能防**：误操作。误导入覆盖、误批量删除、误恢复预置数据——这些是
 * 「用户自己点错了」，快照可以一键回滚。
 *
 * **不能防**：存储被清空。快照和主数据在**同一个 localStorage**，清缓存、
 * Safari ITP 7 天清理、换设备时它们同生共死。因此快照**不是**数据安全的
 * 终极兜底——真正能救数据的只有「导出到本地文件系统」。
 *
 * ## 为什么只保留 3 份、不做每日自动
 *
 * 既然快照只防误操作，而误操作集中在三个破坏性动作（导入覆盖 / 批量删除 /
 * 恢复预置），那么「每次破坏性操作前存一份、保留最近 3 份」就完整覆盖了
 * 需求。每日自动快照会持续占用配额（5000 条库单份约 4-6%），且在 ITP 面前
 * 完全无效——它增加的是复杂度，不是安全。
 *
 * ## 淘汰规则
 *
 * 超出份数或预算时**优先**淘汰手动快照；只有当全部都是破坏性操作前的快照时，
 * 才淘汰其中最旧的一份。「优先保留」不等于「永不淘汰」——否则新快照永远存不进去。
 */

/** 破坏性操作触发的快照优先保留；手动快照最先淘汰。 */
const PROTECTED_REASONS: SnapshotReason[] = [
  'before-import',
  'before-bulk-delete',
  'before-reset',
];

const ALL_REASONS: SnapshotReason[] = [...PROTECTED_REASONS, 'manual'];

function isProtected(reason: SnapshotReason): boolean {
  return PROTECTED_REASONS.includes(reason);
}

/**
 * 索引项结构校验。
 *
 * 早期只校验 `key` 与 `createdAt`，结果 `chars` 缺失或不是数字时
 * `snapshotChars()` 与 createSnapshot 里的 `used` 都会变成 NaN，
 * 预算判断从此失效（NaN 参与比较永远为 false，等于预算约束被静默关掉）。
 */
function isValidSnapshotMeta(item: unknown): item is SnapshotMeta {
  if (typeof item !== 'object' || item === null) {
    return false;
  }
  const meta = item as Partial<SnapshotMeta>;
  return (
    typeof meta.key === 'string' &&
    meta.key.length > 0 &&
    typeof meta.createdAt === 'number' &&
    Number.isFinite(meta.createdAt) &&
    typeof meta.chars === 'number' &&
    Number.isFinite(meta.chars) &&
    meta.chars >= 0 &&
    typeof meta.bookmarkCount === 'number' &&
    Number.isFinite(meta.bookmarkCount) &&
    typeof meta.categoryCount === 'number' &&
    Number.isFinite(meta.categoryCount)
  );
}

/**
 * 解析索引原始串。返回 null 表示**索引存在但读不出来**（损坏）。
 *
 * 任何一条索引项不合法都整体判为损坏，**不能**只把坏的那几条 filter 掉：
 * 被 filter 掉的条目对应的负载会立刻变成「索引里没有」的孤儿，
 * `cleanupOrphanSnapshots` 下次启动就把它们删了——用户只是某一条索引项字段被写坏，
 * 却静默丢了一份撤销点。宁可整份索引读不出来（放弃清理、保留全部负载），
 * 也不能误删任何一份。
 */
function parseSnapshotIndex(raw: string | null): SnapshotMeta[] | null {
  if (raw === null) {
    // 索引键不存在 = 还没有任何快照，这是正常状态。
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return null;
    }
    if (!parsed.every(isValidSnapshotMeta)) {
      return null;
    }
    return parsed.map((meta) => ({
      ...meta,
      // 未知原因按「手动」处理：它会最先被淘汰，是最安全的降级方向。
      reason: ALL_REASONS.includes(meta.reason) ? meta.reason : ('manual' as SnapshotReason),
    }));
  } catch {
    return null;
  }
}

/**
 * 读取快照索引；索引**损坏**时返回 null（区别于「还没有快照」的 []）。
 *
 * 调用方必须区分这两种情况：`cleanupOrphanSnapshots` 遇到 null 时必须**放弃清理**。
 * 早期实现把损坏也当成空列表，结果所有快照负载都被判成孤儿并删除——
 * 用来救数据的最后一道防线自己被清空，而且用户完全无感。
 */
export function readSnapshotIndexOrNull(): SnapshotMeta[] | null {
  const list = parseSnapshotIndex(readRaw(SNAPSHOT_INDEX_KEY));
  if (list === null) {
    return null;
  }
  // 自愈：索引里引用了已不存在的负载键（淘汰后索引写盘失败等）时把它们剔除。
  // 不剔除的话 used 会永久高估导致后续快照被过度淘汰，
  // 用户还会看到一个「点回滚必定报错」的幽灵条目。
  return list.filter((meta) => readRaw(meta.key) !== null);
}

/** 读取快照索引；损坏时返回空列表（供只读展示用，不做删除决策）。 */
export function readSnapshotIndex(): SnapshotMeta[] {
  return readSnapshotIndexOrNull() ?? [];
}

function writeSnapshotIndex(list: SnapshotMeta[]): boolean {
  return writeRaw(SNAPSHOT_INDEX_KEY, JSON.stringify(list));
}

/** 快照是否可用（浏览器不支持原生压缩时直接放弃，不存未压缩内容撑爆配额）。 */
export function isSnapshotSupported(): boolean {
  return isCompressionSupported();
}

/**
 * 清理孤儿快照：索引里没有、但键还留着的。
 *
 * 索引写失败时会产生这种情况（负载已写、索引未写）。不对账的话这些键会
 * 永久占用配额，且用户永远看不到、也删不掉它们。
 *
 * **索引损坏时必须放弃清理**：`readSnapshotIndexOrNull()` 返回 null 说明索引
 * 读不出来，此时「索引里没有」这个判断不成立，把所有负载当孤儿删掉会直接
 * 清空用户的全部撤销点。宁可留着孤儿，也不能误删。
 */
export function cleanupOrphanSnapshots(): void {
  const index = readSnapshotIndexOrNull();
  if (index === null) {
    return;
  }
  try {
    const indexed = new Set(index.map((meta) => meta.key));
    const doomed: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(SNAPSHOT_KEY_PREFIX) && !indexed.has(key)) {
        doomed.push(key);
      }
    }
    doomed.forEach(removeRaw);
    // 顺手把自愈后的索引落盘，避免悬空条目每次读都要重新过滤一遍。
    if (index.length > 0) {
      writeSnapshotIndex(index);
    }
  } catch {
    // 存储不可用时无事可做。
  }
}

/**
 * 创建一份快照。
 *
 * 返回 null 表示没存成：浏览器不支持压缩、或配额不足。
 * 调用方**不应**因此阻塞用户的操作（导入/删除）——快照是加分项，不是前置条件。
 * 但必须如实告知用户「这次操作没有备份点」。
 */
export async function createSnapshot(
  store: BookmarkStore,
  reason: SnapshotReason,
): Promise<SnapshotMeta | null> {
  if (!isSnapshotSupported()) {
    return null;
  }

  const data = await compress(JSON.stringify(store));
  const chars = data.length;

  // 预算判断：快照总占用不能超过配额的 SNAPSHOT_BUDGET_RATIO。
  // 先淘汰最旧的受保护程度最低的快照腾地方，而不是直接失败。
  const budget = STORAGE_QUOTA_CHARS * SNAPSHOT_BUDGET_RATIO;
  const existing = readSnapshotIndexOrNull();
  if (existing === null) {
    // 索引读不出来：**绝不能**当作「还没有快照」继续写。
    // 那会把索引覆盖成只含新快照的一份，现有全部负载瞬间变成孤儿，
    // 下次 cleanupOrphanSnapshots 就把它们当孤儿删光——用户一次误操作后
    // 连撤销点都没了。宁可这次不存撤销点（调用方会如实告知用户）。
    return null;
  }
  let index = existing;
  let used = index.reduce((sum, meta) => sum + meta.chars, 0);
  let evicted = false;

  while (used + chars > budget || index.length >= MAX_SNAPSHOT_COUNT) {
    // 优先淘汰手动的；全是受保护快照时淘汰最旧的。
    const candidates = index.filter((meta) => !isProtected(meta.reason));
    const victim =
      candidates.length > 0
        ? candidates.reduce((oldest, item) => (item.createdAt < oldest.createdAt ? item : oldest))
        : index.length > 0
          ? index.reduce((oldest, item) => (item.createdAt < oldest.createdAt ? item : oldest))
          : null;
    if (!victim) {
      // 一份都淘汰不掉（单份就超预算）：放弃创建，不能挤占主数据空间。
      return null;
    }
    removeRaw(victim.key);
    index = index.filter((meta) => meta.key !== victim.key);
    used -= victim.chars;
    evicted = true;
  }

  // **淘汰后必须立刻把索引落盘**，再写新负载。
  //
  // 否则一旦下面的 writeRaw(key, data) 失败（配额被主数据吃满时很常见），
  // 就会出现「负载已删、索引仍引用」的悬空条目：用户看到一条点回滚必报错的
  // 幽灵快照，used 也永久高估导致后续快照被过度淘汰。
  if (evicted && !writeSnapshotIndex(index)) {
    // 索引落盘失败：负载已经删了、索引没跟上。此时继续创建新快照只会让
    // 不一致扩大，直接放弃本次创建（悬空条目由 readSnapshotIndexOrNull 自愈）。
    return null;
  }

  const key = `${SNAPSHOT_KEY_PREFIX}${Date.now().toString(36)}_${createId('s').slice(2)}`;
  if (!writeRaw(key, data)) {
    return null;
  }

  const meta: SnapshotMeta = {
    key,
    createdAt: Date.now(),
    reason,
    bookmarkCount: store.bookmarks.length,
    categoryCount: store.categories.length,
    chars,
  };
  const nextIndex = [meta, ...index].sort((a, b) => b.createdAt - a.createdAt);
  if (!writeSnapshotIndex(nextIndex)) {
    // 索引写失败：这份快照用户永远看不到，必须回滚删除，否则变成永久孤儿。
    removeRaw(key);
    return null;
  }
  return meta;
}

/** 读取一份快照的内容；失败返回 null。 */
export async function readSnapshot(meta: SnapshotMeta): Promise<BookmarkStore | null> {
  const raw = readRaw(meta.key);
  if (!raw) {
    return null;
  }
  try {
    const text = await decompress(raw);
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    return parsed as BookmarkStore;
  } catch {
    return null;
  }
}

/** 删除一份快照。索引读不出来时直接放弃，避免覆盖索引把其余负载变成孤儿。 */
export function deleteSnapshot(key: string): void {
  removeRaw(key);
  const index = readSnapshotIndexOrNull();
  if (index === null) {
    return;
  }
  writeSnapshotIndex(index.filter((meta) => meta.key !== key));
}

/** 快照占用字符数。 */
export function snapshotChars(): number {
  return readSnapshotIndex().reduce((sum, meta) => sum + meta.chars, 0);
}

/** 当前存储总占用（含快照）。 */
export function totalChars(): number {
  return measureTotalChars();
}

/** 快照触发原因 → 用户看得懂的文案。 */
export function reasonLabel(reason: SnapshotReason): string {
  switch (reason) {
    case 'before-import':
      return '导入前自动备份';
    case 'before-bulk-delete':
      return '批量删除前自动备份';
    case 'before-reset':
      return '恢复预置前自动备份';
    case 'manual':
      return '手动创建';
    default:
      // 索引里出现未知原因时不能让标题渲染成空白。
      return '撤销点';
  }
}
