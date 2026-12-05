import { MAX_URL_LENGTH } from '../constants';
import type { ScanResult, ScannedFolder, ScannedLink, SkipReason } from '../types';
import { getAttr, resolveFolderPath } from './parse';
import { isValidNormalizedUrl, normalizeUrl } from './url';

/**
 * 浏览器书签 HTML 的根容器名。
 *
 * 这些是浏览器自动生成的顶层文件夹，不是用户建的分类，直接建成一级分类
 * 会让用户的分类树顶层多出两个无意义的条目（「书签栏」「其他书签」）。
 * 因此扫描时把它们**透明剥离**：路径里的这一段不参与分类构建。
 *
 * 覆盖 Chrome / Edge / Firefox / Safari 四家的导出命名（含中英文）。
 * 识别失败**不报错**：宁可多建一个分类，也不能静默丢掉用户的文件夹结构。
 */
const BROWSER_ROOT_CONTAINERS = new Set([
  // Chrome / Edge（中文）
  '书签栏',
  '其他书签',
  '移动设备书签',
  // Chrome / Edge（英文）
  'Bookmarks bar',
  'Other bookmarks',
  'Mobile bookmarks',
  // Firefox（中文）
  '书签菜单',
  '未整理的书签',
  // Firefox（英文）
  'Bookmarks Menu',
  'Unsorted Bookmarks',
  // Firefox 旧版 / 其他
  'Bookmarks Toolbar',
  'Tags',
  // Safari
  'Favourites',
  'Favorites',
  'Reading List',
  '个人收藏',
  '阅读列表',
]);

/** 判断一个文件夹名是否是浏览器根容器。 */
export function isBrowserRootContainer(name: string): boolean {
  return BROWSER_ROOT_CONTAINERS.has(name.trim());
}

/**
 * 路径键。
 *
 * 用 JSON 序列化而不是 `join(' / ')`：后者会让顶层文件夹「A / B」与嵌套 [A, B]
 * 撞成同一个键，两个不同的文件夹被静默合并成一个分类。数据没丢，但用户的
 * 文件夹结构被改写了，而且他不会收到任何提示。
 */
function pathKey(path: string[]): string {
  return JSON.stringify(path);
}

/**
 * 扫描浏览器书签 HTML，产出「文件夹树 + 候选链接 + 跳过原因」。
 *
 * 为什么不直接产出 store：那样就没有「文件夹」概念了，用户无法在超过上限时
 * 选择只导入某几个文件夹。所以必须分两阶段——扫描保留结构，物化才落成 store。
 *
 * 失败模型是**尽力而为**：单条链接有问题只跳过它，绝不整批失败。
 * 每条链接恰好落一个桶（可导入 / 某个跳过原因），因此报告恒满足
 * `discovered === imported + skippedTotal`，用户可以自己验算。
 */
export function scanBookmarksHtml(text: string): ScanResult {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  // 按标签名取 <a>，再用 getAttr 读 href，而不是用 `a[href]` 属性选择器。
  //
  // 两个原因：
  // 1. 浏览器导出的书签 HTML 头部结构千奇百怪（裸 META、缺 head、多余的 DOCTYPE），
  //    不同解析实现在这种畸形结构下对 body / documentElement 的归属处理不一致，
  //    从 body 查会漏掉内容。
  // 2. 属性选择器与 getAttribute 都依赖「解析时属性名已小写化」。这个前提一旦不成立，
  //    两者会同时失效，结果是「一个链接都没扫到」——用户看到「文件里没有链接」，
  //    而他的 3000 条书签明明在文件里。这是最不能接受的失败方式。
  const anchors = Array.from(doc.getElementsByTagName('a')).filter(
    (anchor) => getAttr(anchor, 'href') !== null,
  );

  const folders: ScannedFolder[] = [];
  const folderIdByPath = new Map<string, string>();
  const folderById = new Map<string, ScannedFolder>();
  const unrecognizedRoots = new Set<string>();
  const links: ScannedLink[] = [];

  /**
   * 剥离浏览器根容器。
   *
   * 只剥离最外层一段：用户自己建的文件夹即使叫「书签栏」，只要它不在最外层就保留。
   */
  const stripRootContainer = (rawPath: string[]): string[] => {
    if (rawPath.length === 0) {
      return [];
    }
    if (isBrowserRootContainer(rawPath[0])) {
      return rawPath.slice(1);
    }
    // 第一段不是已知根容器：按普通文件夹处理，但记录下来告知用户。
    // 不报错——多建一个分类远好过静默丢数据。
    unrecognizedRoots.add(rawPath[0]);
    return rawPath;
  };

  /**
   * 取（或建）一个文件夹节点。path 必须已经剥离过根容器。
   *
   * 递归建父节点时**不能**再走 stripRootContainer：否则用户把子文件夹命名成
   * 「书签栏」时会被误删一层。
   */
  const ensureFolder = (path: string[]): string | null => {
    if (path.length === 0) {
      return null;
    }
    const key = pathKey(path);
    const existing = folderIdByPath.get(key);
    if (existing) {
      return existing;
    }
    // 先确保父节点存在（文档顺序可能是「先子后父」）。
    const parentId = path.length > 1 ? ensureFolder(path.slice(0, -1)) : null;
    const id = `scan_${folders.length}`;
    const folder: ScannedFolder = {
      id,
      name: path[path.length - 1],
      path,
      parentId,
      directCount: 0,
      totalCount: 0,
    };
    folders.push(folder);
    folderById.set(id, folder);
    folderIdByPath.set(key, id);
    return id;
  };

  // 文件内去重：同一个规范化 URL 只保留第一条。
  const seenUrls = new Set<string>();

  for (const anchor of anchors) {
    const rawHref = getAttr(anchor, 'href') ?? '';
    const name = anchor.textContent?.trim() ?? '';
    const url = normalizeUrl(rawHref);
    const folderPath = stripRootContainer(resolveFolderPath(anchor));

    // 跳过原因按优先级判定：协议 → 标题 → URL 合法性 → 长度 → 重复。
    // 顺序很重要：先用最便宜的条件排除，避免对非法 URL 做无谓的规范化工作。
    let skip: SkipReason | null = null;
    if (!/^https?:\/\//i.test(rawHref.trim())) {
      skip = 'unsupported-protocol';
    } else if (!name) {
      skip = 'empty-title';
    } else if (!isValidNormalizedUrl(url)) {
      skip = 'invalid-url';
    } else if (url.length > MAX_URL_LENGTH) {
      // 绝不截断：截断后的 URL 指向的是另一个页面，甚至可能是攻击者构造的短链前缀，
      // 那是静默篡改用户数据。跳过并如实报告才是正确做法。
      skip = 'url-too-long';
    } else if (seenUrls.has(url)) {
      skip = 'duplicate-in-file';
    }

    if (skip === null) {
      seenUrls.add(url);
    }

    // 跳过原因非「文件夹未选」的链接仍然要归属到文件夹：
    // 这样报告里能告诉用户「某文件夹里有 3 条被跳过」，而不是笼统一句「跳过了 3 条」。
    const folderId = ensureFolder(folderPath);
    if (skip === null && folderId) {
      const folder = folderById.get(folderId);
      if (folder) {
        folder.directCount += 1;
      }
    }

    links.push({ url, rawHref, name, folderId, folderPath, skip });
  }

  // 汇总每个文件夹的 totalCount（含子孙）。自底向上累加：深的先算。
  const byDepth = [...folders].sort((a, b) => b.path.length - a.path.length);
  const totalById = new Map<string, number>();
  for (const folder of byDepth) {
    const own = totalById.get(folder.id) ?? 0;
    const total = folder.directCount + own;
    totalById.set(folder.id, total);
    if (folder.parentId) {
      totalById.set(folder.parentId, (totalById.get(folder.parentId) ?? 0) + total);
    }
  }
  for (const folder of folders) {
    folder.totalCount = totalById.get(folder.id) ?? folder.directCount;
  }

  return {
    folders,
    links,
    discovered: anchors.length,
    unrecognizedRoots: [...unrecognizedRoots],
  };
}

/**
 * 扫描 JSON 备份文件，复用同一套报告结构。
 *
 * 备份文件里的条目都是本应用自己写出去的（已规范化、已去重），
 * 因此跳过原因只会是结构性问题（缺 name / url 非法）。
 */
export function scanBackupJson(text: string): ScanResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('文件不是合法的 JSON，请检查是否选错了文件。');
  }
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('JSON 顶层必须是对象。');
  }

  const root = raw as Record<string, unknown>;
  // 兼容两种形态：本应用导出的备份（store 嵌在 store 字段里）与裸 store。
  const storeSource =
    typeof root.store === 'object' && root.store !== null
      ? (root.store as Record<string, unknown>)
      : root;

  if (!Array.isArray(storeSource.categories) || !Array.isArray(storeSource.bookmarks)) {
    throw new Error('缺少 categories 或 bookmarks 数组，这不是本应用导出的数据。');
  }

  const categories = storeSource.categories as unknown[];
  const bookmarks = storeSource.bookmarks as unknown[];

  const folders: ScannedFolder[] = [];
  const folderIdByRealId = new Map<string, string>();
  const folderById = new Map<string, ScannedFolder>();
  categories.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) {
      return;
    }
    const record = item as Record<string, unknown>;
    const realId = typeof record.id === 'string' ? record.id : '';
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!realId || !name) {
      return;
    }
    const scanId = `scan_${index}`;
    folderIdByRealId.set(realId, scanId);
    const folder: ScannedFolder = {
      id: scanId,
      name,
      path: [name],
      parentId: null,
      directCount: 0,
      totalCount: 0,
    };
    folders.push(folder);
    folderById.set(scanId, folder);
  });

  const links: ScannedLink[] = [];
  const seenUrls = new Set<string>();
  bookmarks.forEach((item) => {
    // 非对象条目（null / 字符串 / 数字）**必须**也产出一条 link 并落一个跳过桶。
    //
    // 早期实现直接 `return`，而 discovered 用的是 bookmarks.length——这些条目
    // 被算进「发现」却一个桶都没落，报告恒等式 discovered === imported + skippedTotal
    // 直接不成立，UI 会弹出「计数不一致」。宁可把它们标成「网址不合法」，
    // 也不能让任何一条链接凭空消失。
    if (typeof item !== 'object' || item === null) {
      links.push({
        url: '',
        rawHref: '',
        name: '',
        folderId: null,
        folderPath: [],
        skip: 'invalid-url',
      });
      return;
    }
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const rawHref = typeof record.url === 'string' ? record.url : '';
    const url = normalizeUrl(rawHref);
    const realCategoryId = typeof record.categoryId === 'string' ? record.categoryId : '';
    const folderId = folderIdByRealId.get(realCategoryId) ?? null;
    const folderPath = folderId ? (folderById.get(folderId)?.path ?? []) : [];

    let skip: SkipReason | null = null;
    if (!name) {
      skip = 'empty-title';
    } else if (!isValidNormalizedUrl(url)) {
      skip = 'invalid-url';
    } else if (url.length > MAX_URL_LENGTH) {
      skip = 'url-too-long';
    } else if (seenUrls.has(url)) {
      skip = 'duplicate-in-file';
    }

    if (skip === null) {
      seenUrls.add(url);
      if (folderId) {
        const folder = folderById.get(folderId);
        if (folder) {
          folder.directCount += 1;
        }
      }
    }

    links.push({ url, rawHref, name, folderId, folderPath, skip });
  });

  for (const folder of folders) {
    folder.totalCount = folder.directCount;
  }

  return {
    folders,
    links,
    discovered: bookmarks.length,
    unrecognizedRoots: [],
  };
}
