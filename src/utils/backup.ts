import { STORE_VERSION } from '../constants';
import type { BookmarkStore, ImportReport, NavHubBackup, SkipReason } from '../types';
import { ParseError, type StoreParseStats } from './parse';

/**
 * 备份文件的读写。
 *
 * 备份必须覆盖 localStorage 里**全部**用户数据资产，而不只有 store：
 * 旧实现只序列化 store，导致主题偏好与单词学习进度不在备份范围内——
 * 用户以为备份了，换设备后长期积累的单词进度清零。
 * 这比「没有备份」更危险，因为它给了用户虚假的安全感。
 *
 * 「已看过引导」同样属于用户偏好：它决定用户换设备后会不会再被塞一遍新手引导，
 * 因此也纳入备份。
 */

/** 生成一份完整备份。 */
export function createBackup(
  store: BookmarkStore,
  theme: 'light' | 'dark',
  words: string[],
  onboardingSeen = false,
): NavHubBackup {
  return {
    format: 'navhub-backup',
    formatVersion: 1,
    exportedAt: Date.now(),
    app: { storeVersion: STORE_VERSION },
    store,
    theme,
    words,
    onboardingSeen,
  };
}

/** 序列化成下载用的文本（带缩进，方便用户自己查看与手工编辑）。 */
export function serializeBackup(backup: NavHubBackup): string {
  return JSON.stringify(backup, null, 2);
}

/** 备份文件名：带日期，方便用户在下载目录里按时间排序。 */
export function backupFileName(now = new Date()): string {
  return `navhub-backup-${now.toISOString().slice(0, 10)}.json`;
}

/**
 * 浏览器书签文件名。
 *
 * 用 `.html` 而不是 `.htm`：Chrome / Edge / Firefox 导出书签时都用这个后缀，
 * 浏览器「导入书签」的默认过滤器认它。
 */
export function bookmarksFileName(now = new Date()): string {
  return `navhub-bookmarks-${now.toISOString().slice(0, 10)}.html`;
}

export interface ParsedBackup {
  /**
   * 无损的 store：直接来自 `parseStoreJson`，**没有**经过扫描 / 物化。
   *
   * 恢复时必须原样使用它。旧实现把它丢掉、改走为书签 HTML 设计的物化流水线，
   * 导致备注 / 标签 / 常用 / 访问数 / 分类层级 / 书签 id 全部丢失——
   * 用户导出的「完整备份」恢复后只剩一堆空壳。
   */
  store: BookmarkStore;
  /** null 表示备份里没有这个字段，导入时不应改动当前值。 */
  theme: 'light' | 'dark' | null;
  /** null 表示备份里没有这个字段，导入时不应改动当前值。 */
  words: string[] | null;
  /** null 表示备份里没有这个字段，导入时不应改动当前值。 */
  onboardingSeen: boolean | null;
  /** 解析时丢弃了哪些条目，用于产出可验算的恢复报告。 */
  stats: StoreParseStats;
}

/**
 * 解析备份文件。
 *
 * `theme` / `words` / `onboardingSeen` 缺失时返回 null，调用方**必须**保持当前值不变：
 * 否则导入一份只含 store 的文件会把用户的主题与单词进度清空。
 */
export function parseBackup(
  text: string,
  parseStore: (raw: string) => { store: BookmarkStore; stats: StoreParseStats },
): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ParseError('文件不是合法的 JSON，请检查是否选错了文件。');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ParseError('JSON 顶层必须是对象。');
  }

  const record = raw as Record<string, unknown>;
  // 只认本应用自己的备份格式。不做「裸 store」的兼容分支：
  // 没有任何用户手握旧格式文件，多一条分支就多一处可能误判的地方。
  if (record.format !== 'navhub-backup') {
    throw new ParseError('这不是 NavHub 导出的备份文件（缺少 format 标识）。');
  }

  const storeSource = record.store;
  if (typeof storeSource !== 'object' || storeSource === null) {
    throw new ParseError('备份文件里缺少 store 字段。');
  }
  const { store, stats } = parseStore(JSON.stringify(storeSource));

  const theme = record.theme === 'dark' || record.theme === 'light' ? record.theme : null;

  let words: string[] | null = null;
  if (Array.isArray(record.words)) {
    words = record.words.filter((item): item is string => typeof item === 'string');
  }

  const onboardingSeen = typeof record.onboardingSeen === 'boolean' ? record.onboardingSeen : null;

  return { store, theme, words, onboardingSeen, stats };
}

/** 全部跳过原因，初始化计数用。 */
const ALL_SKIP_REASONS: SkipReason[] = [
  'unsupported-protocol',
  'empty-title',
  'invalid-url',
  'url-too-long',
  'duplicate-in-file',
  'duplicate-existing',
  'over-limit',
  'folder-unselected',
];

/**
 * 备份恢复路径的报告。
 *
 * **不能**复用 `scanBackupJson` + `materializeImport` 的报告：那条路径按
 * 「文件内重复」跳过条目，而恢复走的是无损 store——同一个网址出现两次时
 * `parseStoreJson` 两条都保留（备份必须能原样恢复），用它算报告会让
 * `discovered === imported + skippedTotal` 直接不成立。
 *
 * 这里的口径与 `parseStoreJsonWithStats` 严格对齐：每个原始条目要么进了 store，
 * 要么恰好落一个丢弃桶，因此恒等式由构造保证成立。
 */
export interface RestoreReportInput {
  /** 解析统计。 */
  stats: StoreParseStats;
  /** 实际新增的条数：替换模式 = parsed.store 的条数；合并模式 = 合并后新增的条数。 */
  imported: number;
  /** 最终落盘的 store，只用于填分类相关的展示字段。 */
  store: BookmarkStore;
  /** 本次新建的分类数（替换模式 = 全部；合并模式 = 合并时新增的）。 */
  createdCategories: number;
  /** 仅合并模式：与已有数据重复而被跳过的条数。 */
  duplicateExisting?: number;
}

export function buildRestoreReport({
  stats,
  imported,
  store,
  createdCategories,
  duplicateExisting = 0,
}: RestoreReportInput): ImportReport {
  const skipped = ALL_SKIP_REASONS.reduce(
    (acc, reason) => ({ ...acc, [reason]: 0 }),
    {} as Record<SkipReason, number>,
  );
  skipped['empty-title'] = stats.dropped['empty-title'];
  skipped['url-too-long'] = stats.dropped['url-too-long'];
  // 「不是对象」与「规范化后不是合法网址」在用户眼里是同一件事：这条用不了。
  skipped['invalid-url'] = stats.dropped['not-a-record'] + stats.dropped['invalid-url'];
  skipped['duplicate-existing'] = duplicateExisting;

  const skippedTotal = ALL_SKIP_REASONS.reduce((sum, reason) => sum + skipped[reason], 0);

  return {
    discovered: stats.discovered,
    imported,
    skipped,
    skippedTotal,
    createdCategories,
    uncategorized: 0,
    unrecognizedRoots: [],
    importedFolders: store.categories.length,
    skippedFolders: [],
  };
}

/** 触发浏览器下载。导出到文件系统是唯一能跨「清缓存 / ITP / 换设备」存活的路径。 */
export function downloadText(text: string, fileName: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
