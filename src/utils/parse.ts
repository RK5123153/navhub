import {
  MAX_BOOKMARKS,
  MAX_CATEGORY_DEPTH,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_BOOKMARK,
  MAX_URL_LENGTH,
  STORE_VERSION,
  UNCATEGORIZED_ID,
  UNCATEGORIZED_NAME,
} from '../constants';
import type { Bookmark, BookmarkStore, Category } from '../types';
import { createId } from './id';
import { reindexBookmarks } from './sort';
import { isValidNormalizedUrl, normalizeUrl } from './url';

/** 导入校验失败时抛出，UI 直接展示 message。 */
export class ParseError extends Error {}

export interface ParseOptions {
  /**
   * 导入时启用数量/长度上限校验。
   * 读取本地已存数据时必须关闭：否则用户既有的大数据会在下次打开时被误判为非法。
   */
  enforceLimits?: boolean;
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
 * 但整体结构不对（缺 categories / bookmarks 数组）时直接报错，避免把脏数据写进本地。
 *
 * v1 → v2 迁移也在这里完成：tags / lastVisitedAt 缺失时补空值，v2 → v3 补 parentId，
 * 因此老用户升级后数据原样可用，不需要任何手工处理。
 */
export function parseStoreJson(text: string, options: ParseOptions = {}): BookmarkStore {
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

  if (options.enforceLimits && raw.bookmarks.length > MAX_BOOKMARKS) {
    throw new ParseError(
      `导入数据包含 ${raw.bookmarks.length} 个收藏，超过上限 ${MAX_BOOKMARKS}，请拆分后导入。`,
    );
  }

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
      return;
    }
    const name = asString(item.name).trim();
    const rawUrl = asString(item.url);
    if (options.enforceLimits && rawUrl.length > MAX_URL_LENGTH) {
      throw new ParseError(
        `第 ${index + 1} 条收藏的网址长度超过 ${MAX_URL_LENGTH} 字符，导入已取消。`,
      );
    }
    const url = normalizeUrl(rawUrl);
    if (!name || !isValidNormalizedUrl(url)) {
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
    });
  });

  if (raw.bookmarks.length > 0 && bookmarks.length === 0) {
    throw new ParseError('bookmarks 里的条目都缺少合法的 name / url，导入已取消。');
  }

  return {
    version: STORE_VERSION,
    categories,
    bookmarks: reindexBookmarks(bookmarks),
  };
}

/**
 * 生成一个尚未被占用的分类名：优先 preferred，其次 fallback，最后追加序号。
 *
 * 根级同名文件夹的 preferred 与 fallback 相同（都是文件夹名本身），
 * 只在两者之间二选一无法消歧，必须靠序号兜底才能保证名称两两不同。
 */
function uniqueCategoryName(preferred: string, fallback: string, taken: Set<string>): string {
  if (!taken.has(preferred)) {
    return preferred;
  }
  if (!taken.has(fallback)) {
    return fallback;
  }
  let index = 2;
  while (taken.has(`${fallback} (${index})`)) {
    index += 1;
  }
  return `${fallback} (${index})`;
}

/**
 * 找到某个 DL 的「归属文件夹名」：向前遍历兄弟节点，取最近的、且其最近 DL 祖先
 * 恰好等于该 DL 父级的 <h3>。
 *
 * 不能简单地「取最近的前一个 h3」：子文件夹的 DL 里若有直属链接，
 * 向前找会一直回溯到父级甚至更外层的 h3，造成跨层级污染。
 */
function findOwnerFolderName(dl: Element): string | null {
  let node: Element | null = dl.previousElementSibling;
  while (node) {
    if (node.tagName === 'H3') {
      return node.textContent?.trim() ?? null;
    }
    // <DT><H3>…</H3></DT> 与 <DL> 是兄弟的常见形态：需要下钻到 DT 内部找 h3。
    const nested = node.tagName === 'DT' ? node.querySelector(':scope > h3') : null;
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
function resolveFolderPath(anchor: Element): string[] {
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
 * 解析浏览器导出的 bookmarks.html（Chrome / Edge / Firefox 通用格式）。
 *
 * 用「最近祖先 DL + 其归属 H3」定位每条链接的文件夹，跨层级不会污染。
 * 浏览器书签天然是嵌套的，正好映射成两级分类：
 * 路径第一段作为一级分类，第二段作为它的二级分类；更深的层级并入第二段，
 * 保证界面只有两级（与数据模型一致）。
 */
export function parseBookmarksHtml(text: string, options: ParseOptions = {}): BookmarkStore {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const anchors = Array.from(doc.body.querySelectorAll('a[href]'));

  const categories: Category[] = [];
  const categoryIdByPath = new Map<string, string>();
  // 预占「未分类」：它会在末尾被追加，文件夹恰好叫这个名字时不能与它重名。
  const takenNames = new Set<string>([UNCATEGORIZED_NAME]);
  const bookmarks: Bookmark[] = [];

  const createCategory = (name: string, key: string, parentId: string | null): string => {
    const id = createId('cat');
    categoryIdByPath.set(key, id);
    takenNames.add(name);
    categories.push({ id, name, order: categories.length, parentId });
    return id;
  };

  /** 路径 → 分类 id。第一段建一级分类，第二段建二级分类，更深的层级并入第二段。 */
  const resolveCategoryId = (path: string[]): string => {
    if (path.length === 0) {
      return UNCATEGORIZED_ID;
    }
    // 只取前两段：超过两级的书签文件夹并入第二段，避免造出界面渲染不了的层级。
    const clipped = path.slice(0, MAX_CATEGORY_DEPTH);
    const key = clipped.join(' / ');
    const existing = categoryIdByPath.get(key);
    if (existing) {
      return existing;
    }

    if (clipped.length === 1) {
      const name = uniqueCategoryName(clipped[0], key, takenNames);
      return createCategory(name, key, null);
    }

    // 先确保父分类存在（父分类可能因为「先子后父」的文档顺序尚未创建）。
    const parentKey = clipped[0];
    let parentId = categoryIdByPath.get(parentKey);
    if (!parentId) {
      const parentName = uniqueCategoryName(clipped[0], parentKey, takenNames);
      parentId = createCategory(parentName, parentKey, null);
    }
    const leafName = uniqueCategoryName(clipped[1], key, takenNames);
    return createCategory(leafName, key, parentId);
  };

  for (const anchor of anchors) {
    const href = anchor.getAttribute('href') ?? '';
    if (!/^https?:\/\//i.test(href)) {
      continue;
    }
    if (options.enforceLimits && href.length > MAX_URL_LENGTH) {
      throw new ParseError(`书签「${anchor.textContent?.trim() ?? ''}」的网址过长，导入已取消。`);
    }
    if (options.enforceLimits && bookmarks.length >= MAX_BOOKMARKS) {
      throw new ParseError(`书签数量超过上限 ${MAX_BOOKMARKS}，请拆分后导入。`);
    }

    const path = resolveFolderPath(anchor);
    const categoryId = resolveCategoryId(path);
    const name = anchor.textContent?.trim() ?? '';
    const url = normalizeUrl(href);
    if (!name || !isValidNormalizedUrl(url)) {
      continue;
    }

    bookmarks.push({
      id: createId('bm'),
      name,
      url,
      description: '',
      categoryId,
      favorite: false,
      order: bookmarks.length,
      visits: 0,
      lastVisitedAt: 0,
      createdAt: Date.now() + bookmarks.length,
      // 书签 HTML 里没有标签信息：留空，由用户后续按需补充。
      tags: [],
    });
  }

  if (!categories.some((category) => category.id === UNCATEGORIZED_ID)) {
    categories.push({
      id: UNCATEGORIZED_ID,
      name: UNCATEGORIZED_NAME,
      order: categories.length,
      parentId: null,
    });
  }

  if (anchors.length > 0 && bookmarks.length === 0) {
    throw new ParseError('这个 HTML 里没有找到可导入的 http(s) 链接，请确认是浏览器导出的书签文件。');
  }

  return {
    version: STORE_VERSION,
    categories,
    bookmarks: reindexBookmarks(bookmarks),
  };
}
