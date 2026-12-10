import {
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_BOOKMARK,
  MAX_URL_LENGTH,
  STORE_VERSION,
  UNCATEGORIZED_ID,
  UNCATEGORIZED_NAME,
} from '../constants';
import type { Bookmark, BookmarkStore, Category } from '../types';
import { materializeImport } from './importMaterialize';
import { scanBookmarksHtml } from './importScan';
import { createId } from './id';
import { reindexBookmarks } from './sort';
import { isValidNormalizedUrl, normalizeUrl } from './url';

/** 导入校验失败时抛出，UI 直接展示 message。 */
export class ParseError extends Error {}

export interface ParseOptions {
  /**
   * 导入时启用标签数量/长度上限校验。
   *
   * 注意：条数与 URL 长度**不再**在这里校验。条数由导入流水线按容量与硬上限处理，
   * 超长 URL 改为跳过单条（绝不截断、绝不整批失败）。
   * 读取本地已存数据时必须关闭：否则用户既有的大数据会在下次打开时被误判为非法。
   */
  enforceLimits?: boolean;
}

/**
 * 解析过程中被丢弃的条目统计。
 *
 * 备份恢复路径需要它来产出**可验算**的报告：`discovered === imported + skippedTotal`
 * 要求每个原始条目要么进了 store、要么恰好落一个丢弃桶。`parseStoreJson` 只返回
 * store，丢弃原因就丢了，所以这里把统计一并带出来。
 */
export interface StoreParseStats {
  /** 原始 bookmarks 数组的长度（= 报告里的 discovered）。 */
  discovered: number;
  /** 被丢弃的条目数，按原因分桶。 */
  dropped: {
    /** 元素不是对象（null / 字符串 / 数字等）。 */
    'not-a-record': number;
    /** 原始 URL 超过 MAX_URL_LENGTH。 */
    'url-too-long': number;
    /** 标题为空。 */
    'empty-title': number;
    /** 规范化后不是合法的 http(s) 网址。 */
    'invalid-url': number;
  };
}

function emptyStats(): StoreParseStats {
  return {
    discovered: 0,
    dropped: { 'not-a-record': 0, 'url-too-long': 0, 'empty-title': 0, 'invalid-url': 0 },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * 清洗标签数组：去空白、去重（大小写不敏感）、截断长度、限制数量。
 * 去重按小写比较：避免「AI」与「ai」变成两个几乎相同的标签。
 */
function sanitizeTags(value: unknown, enforceLimits: boolean): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of value) {
    const tag = asString(item).trim();
    if (!tag) {
      continue;
    }
    const clipped = enforceLimits ? tag.slice(0, MAX_TAG_LENGTH) : tag;
    const key = clipped.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    tags.push(clipped);
    if (enforceLimits && tags.length >= MAX_TAGS_PER_BOOKMARK) {
      break;
    }
  }
  return tags;
}

/**
 * 修正分类的 parentId：悬空引用、自指、环、超深一律降级为一级分类。
 *
 * 多级分类最容易出的问题就是脏数据造出环（A 的父是 B，B 的父是 A），
 * 渲染时会无限递归。这里在数据入口就把树压平到两级以内，
 * 保证下游可以放心地把 parentId 当成合法的一级分类 id。
 */
function normalizeParentId(
  parentId: string,
  selfId: string,
  parentById: Map<string, string | null>,
): string | null {
  if (!parentId || parentId === selfId) {
    return null;
  }
  // 父分类必须真实存在，且它自己必须是一级分类（界面只有两级）。
  const grandParent = parentById.get(parentId);
  if (grandParent === undefined || grandParent !== null) {
    return null;
  }
  return parentId;
}

/**
 * 解析并校验一份 store（JSON 文本）。
 *
 * 宽容策略：字段缺失时用默认值补齐；指向未知分类的收藏归入「未分类」；
 * 单条数据有问题只丢弃那一条，绝不整批失败。
 * 只有**整份文件不可用**（不是 JSON、顶层不是对象、缺两个数组）时才报错。
 *
 * 为什么单条必须宽容：本应用导出的备份可能包含超长 URL（用户手点的收藏没有
 * 长度校验），如果导入时因为一条超长 URL 就拒绝整份文件，就违反了
 * 「任何能导出的状态，导出后必须能原样导入成功」这个硬性不变量——
 * 用户会备份成功却恢复不了，比没有备份更糟。
 */
export function parseStoreJson(text: string, options: ParseOptions = {}): BookmarkStore {
  return parseStoreJsonWithStats(text, options).store;
}

/**
 * 与 `parseStoreJson` 完全相同的解析逻辑，额外返回丢弃统计。
 *
 * 拆分而不是加可选参数：现有调用方（启动读盘、损坏回退、导入预览）只关心 store，
 * 让它们被迫处理 stats 只会增加噪音。
 */
export function parseStoreJsonWithStats(
  text: string,
  options: ParseOptions = {},
): { store: BookmarkStore; stats: StoreParseStats } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ParseError('文件不是合法的 JSON，请检查是否选错了文件。');
  }

  if (!isRecord(raw)) {
    throw new ParseError('JSON 顶层必须是对象。');
  }
  if (!Array.isArray(raw.categories) || !Array.isArray(raw.bookmarks)) {
    throw new ParseError('缺少 categories 或 bookmarks 数组，这不是本应用导出的数据。');
  }

  const stats = emptyStats();
  stats.discovered = raw.bookmarks.length;

  const categories: Category[] = [];
  const seenCategoryIds = new Set<string>();
  // 先收集原始 parentId，再统一修正：悬空 / 自指 / 环 / 超深都靠它判断。
  const parentById = new Map<string, string | null>();
  raw.categories.forEach((item, index) => {
    if (!isRecord(item)) {
      return;
    }
    const id = asString(item.id).trim();
    const name = asString(item.name).trim();
    if (!id || !name || seenCategoryIds.has(id)) {
      return;
    }
    seenCategoryIds.add(id);
    const rawParent = asString(item.parentId).trim();
    parentById.set(id, rawParent || null);
    categories.push({ id, name, order: asNumber(item.order, index), parentId: null });
  });

  // v2 及更早的数据没有 parentId：全部按一级分类处理，层级从零开始重建。
  // 逐个修正并把结果写回 parentById：只接受「父级自身也是一级分类」的引用，
  // 因此环会被拆开、超过两级的链会被压平，下游可放心把 parentId 当成合法一级分类 id。
  for (const category of categories) {
    const rawParent = parentById.get(category.id) ?? null;
    const resolved = rawParent
      ? normalizeParentId(rawParent, category.id, parentById)
      : null;
    category.parentId = resolved;
    parentById.set(category.id, resolved);
  }

  if (!seenCategoryIds.has(UNCATEGORIZED_ID)) {
    categories.push({
      id: UNCATEGORIZED_ID,
      name: UNCATEGORIZED_NAME,
      order: categories.length,
      parentId: null,
    });
    seenCategoryIds.add(UNCATEGORIZED_ID);
  }

  const bookmarks: Bookmark[] = [];
  const seenBookmarkIds = new Set<string>();
  raw.bookmarks.forEach((item, index) => {
    if (!isRecord(item)) {
      stats.dropped['not-a-record'] += 1;
      return;
    }
    const name = asString(item.name).trim();
    const rawUrl = asString(item.url);
    // 超长 URL 直接丢弃这一条，绝不截断也绝不整批失败：
    // 截断后的 URL 指向的是另一个页面，是静默篡改用户数据；
    // 整批失败则违反往返不变量（能导出就必须能导入）。
    if (rawUrl.length > MAX_URL_LENGTH) {
      stats.dropped['url-too-long'] += 1;
      return;
    }
    const url = normalizeUrl(rawUrl);
    if (!name) {
      stats.dropped['empty-title'] += 1;
      return;
    }
    if (!isValidNormalizedUrl(url)) {
      stats.dropped['invalid-url'] += 1;
      return;
    }
    let id = asString(item.id).trim();
    if (!id || seenBookmarkIds.has(id)) {
      id = createId('bm');
    }
    seenBookmarkIds.add(id);

    const categoryId = asString(item.categoryId).trim();
    const createdAt = asNumber(item.createdAt, Date.now() + index);
    bookmarks.push({
      id,
      name,
      url,
      description: asString(item.description).trim(),
      categoryId: seenCategoryIds.has(categoryId) ? categoryId : UNCATEGORIZED_ID,
      favorite: item.favorite === true,
      order: asNumber(item.order, index),
      visits: Math.max(0, Math.trunc(asNumber(item.visits, 0))),
      // v1 数据没有这个字段：lastVisitedAt 用 0 表示「从未访问」，
      // 这样排序会把老数据排在后面，而不是把缺失当成 1970 年或当前时间。
      lastVisitedAt: Math.max(0, Math.trunc(asNumber(item.lastVisitedAt, 0))),
      createdAt,
      // v1 数据没有标签：补空数组。绝不给默认值——
      // 凭空给老收藏打标签会污染数据，用户也无法理解为什么多了这些标签。
      tags: sanitizeTags(item.tags, Boolean(options.enforceLimits)),
      // 阶段 3 起才有的字段：老数据一律补默认值，绝不凭空造内容。
      notes: asString(item.notes),
      inbox: item.inbox === true,
      deletedAt: item.deletedAt === null ? null : asNumber(item.deletedAt, 0) || null,
      linkStatus: item.linkStatus === null ? null : asNumber(item.linkStatus, 0) || null,
      linkCheckedAt: item.linkCheckedAt === null ? null : asNumber(item.linkCheckedAt, 0) || null,
    });
  });

  if (raw.bookmarks.length > 0 && bookmarks.length === 0) {
    throw new ParseError('bookmarks 里的条目都缺少合法的 name / url，导入已取消。');
  }

  return {
    store: {
      version: STORE_VERSION,
      categories,
      bookmarks: reindexBookmarks(bookmarks),
    },
    stats,
  };
}

/**
 * 读一个元素的属性，属性名大小写不敏感。
 *
 * HTML 解析器会按规范把属性名 ASCII 小写化，所以 `getAttribute('href')` 通常够用。
 * 但书签文件是各家浏览器自己拼的字符串，头部结构千奇百怪（裸 META、缺 head、
 * 多余的 DOCTYPE），一旦解析器没做小写化，属性选择器与 getAttribute 会同时失效，
 * 结果是「一个链接都没扫到」——用户看到的是「文件里没有链接」，而不是错误。
 * 这里按属性名逐个比较大小写不敏感，宁可多花一点开销，也不能静默扫不到数据。
 */
export function getAttr(element: Element, name: string): string | null {
  const direct = element.getAttribute(name);
  if (direct !== null) {
    return direct;
  }
  const lower = name.toLowerCase();
  for (const attr of Array.from(element.attributes)) {
    if (attr.name.toLowerCase() === lower) {
      return attr.value;
    }
  }
  return null;
}

/** 元素标签名是否等于给定名（大小写不敏感）。 */
function isTag(element: Element, name: string): boolean {
  return element.tagName.toLowerCase() === name.toLowerCase();
}

/**
 * 找到某个 DL 的「归属文件夹名」：向前遍历兄弟节点，取最近的、且其最近 DL 祖先
 * 恰好等于该 DL 父级的 <h3>。
 *
 * 不能简单地「取最近的前一个 h3」：子文件夹的 DL 里若有直属链接，
 * 向前找会一直回溯到父级甚至更外层的 h3，造成跨层级污染。
 */
export function findOwnerFolderName(dl: Element): string | null {
  let node: Element | null = dl.previousElementSibling;
  while (node) {
    if (isTag(node, 'h3')) {
      return node.textContent?.trim() ?? null;
    }
    // <DT><H3>…</H3></DT> 与 <DL> 是兄弟的常见形态：需要下钻到 DT 内部找 h3。
    const nested = isTag(node, 'dt') ? node.querySelector(':scope > h3') : null;
    if (nested) {
      return nested.textContent?.trim() ?? null;
    }
    node = node.previousElementSibling;
  }
  return null;
}

/**
 * 解析某条链接的完整文件夹路径（根 → 叶）。
 *
 * 用 closest('dl') 逐层向上收集归属文件夹，天然支持任意层嵌套，
 * 不需要显式处理 </DL> 回退 —— DOM 结构本身就是答案。
 */
export function resolveFolderPath(anchor: Element): string[] {
  const path: string[] = [];
  let dl = anchor.closest('dl');
  while (dl) {
    const name = findOwnerFolderName(dl);
    if (name) {
      path.unshift(name);
    }
    // 继续向上：父 DL 的父 DL。
    dl = dl.parentElement?.closest('dl') ?? null;
  }
  return path;
}

/**
 * 解析浏览器导出的 bookmarks.html（Chrome / Edge / Firefox / Safari 通用格式）。
 *
 * 这是 `scanBookmarksHtml` + `materializeImport` 的**薄包装**，保留给不需要
 * 预览与文件夹选择的简单场景（例如内部自检）。导入界面走两阶段流水线，
 * 因为只有扫描阶段保留了文件夹结构，用户才能在超过上限时选择只导入某几个文件夹。
 *
 * 失败模型已从「全有或全无」改为「尽力而为」：单条链接有问题只跳过它。
 * 旧实现里任意一条 URL 超长就会让整批 3000 条全部失败——真实书签约 15% 带
 * 跟踪参数，这意味着大多数用户的第一次导入都会直接失败。
 */
export function parseBookmarksHtml(text: string): BookmarkStore {
  const scan = scanBookmarksHtml(text);
  const importable = scan.links.filter((link) => link.skip === null);
  if (importable.length === 0) {
    throw new ParseError(
      scan.discovered === 0
        ? '这个文件里没有找到任何链接，请确认是浏览器导出的书签文件。'
        : '这个 HTML 里没有找到可导入的 http(s) 链接，请确认是浏览器导出的书签文件。',
    );
  }
  return materializeImport(scan, {
    mode: 'replace',
    current: { version: STORE_VERSION, categories: [], bookmarks: [] },
    selectedFolderIds: null,
    limit: null,
  }).store;
}
