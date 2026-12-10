import {
  MAX_CATEGORY_DEPTH,
  STORE_VERSION,
  UNCATEGORIZED_ID,
  UNCATEGORIZED_NAME,
} from '../constants';
import type {
  Bookmark,
  BookmarkStore,
  Category,
  ImportMode,
  ImportReport,
  ScanResult,
  ScannedFolder,
  SkipReason,
} from '../types';
import { createId } from './id';
import { reindexBookmarks } from './sort';
import { normalizeUrl } from './url';

export interface MaterializeOptions {
  /** 覆盖或合并。 */
  mode: ImportMode;
  /** 当前已有的 store（合并模式需要它做判重与分类复用）。 */
  current: BookmarkStore;
  /** 用户勾选要导入的文件夹 id；null 表示全部导入。 */
  selectedFolderIds: Set<string> | null;
  /** 最多导入多少条（超出部分记为 over-limit）。null 表示不限制。 */
  limit: number | null;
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

function emptySkipped(): Record<SkipReason, number> {
  return ALL_SKIP_REASONS.reduce(
    (acc, reason) => ({ ...acc, [reason]: 0 }),
    {} as Record<SkipReason, number>,
  );
}

/**
 * 生成一个尚未被占用的分类名。
 *
 * 合并模式下用户的分类树里可能已经有同名分类，但那是用户自己建的、
 * 可能装了别的东西——直接复用会把新书签混进旧分类，用户会困惑。
 * 因此这里**总是新建**，重名时加序号后缀。
 *
 * `taken` 里存的是**小写**键（调用方统一 `toLowerCase()`），所以查表也必须用小写键：
 * 早期实现用原始大小写查表，结果只有全小写的文件夹名才去得掉重，
 * 「AI 工具」与「ai 工具」照样并存——正是这段注释承诺要避免的情况。
 * 返回值保留原始大小写，用户看到的仍是他在书签里写的那个名字。
 */
function uniqueCategoryName(preferred: string, taken: Set<string>): string {
  const key = preferred.trim().toLowerCase();
  if (!taken.has(key)) {
    return preferred;
  }
  let index = 2;
  while (taken.has(`${key} (${index})`)) {
    index += 1;
  }
  return `${preferred} (${index})`;
}

/** 路径键。用 JSON 序列化而不是 `join(' / ')`：后者会让顶层文件夹「A / B」与嵌套 [A, B] 撞键。 */
function pathKey(path: string[]): string {
  return JSON.stringify(path);
}

/**
 * 把扫描结果物化成 store，并产出可验算的报告。
 *
 * 报告恒满足 `discovered === imported + skippedTotal`：
 * 每条扫描到的链接要么被导入，要么恰好落一个跳过桶。
 * 这个恒等式是导入功能的可信度基础——用户看到「发现 3000 条，成功 2800，跳过 200」
 * 时能自己核对，而不是怀疑有东西被悄悄吞了。
 */
export function materializeImport(
  scan: ScanResult,
  options: MaterializeOptions,
): { store: BookmarkStore; report: ImportReport } {
  const { mode, current, selectedFolderIds, limit } = options;
  const skipped = emptySkipped();

  // 覆盖模式从空开始；合并模式继承当前数据。
  const categories: Category[] = mode === 'replace' ? [] : [...current.categories];
  const bookmarks: Bookmark[] = mode === 'replace' ? [] : [...current.bookmarks];

  // 已有分类名（大小写不敏感），避免建出「AI 工具」与「ai 工具」并存。
  const takenNames = new Set<string>(categories.map((c) => c.name.trim().toLowerCase()));
  takenNames.add(UNCATEGORIZED_NAME.toLowerCase());

  // 合并模式判重：已有数据的规范化 URL。
  //
  // 必须与扫描侧（link.url 来自 normalizeUrl）用同一个口径，否则两边规范化结果
  // 差一个尾斜杠就会漏判，导致同一个网址被重复导入。
  // 已有数据通常是规范化过的，但这里是判重的唯一关口——
  // 依赖「上游一定规范化过」是隐式契约，任何一条写入路径漏掉就会静默产生重复。
  const existingUrls = new Set<string>(bookmarks.map((b) => normalizeUrl(b.url)));
  const existingCategoryIds = new Set(categories.map((c) => c.id));

  // 扫描期文件夹 id → 真实分类 id。
  const realIdByScanId = new Map<string, string>();
  /**
   * 裁剪后的路径 → 真实分类 id。
   *
   * 必须有这一层：`[A, B]` 与 `[A, B, C]` 裁剪后都是 `[A, B]`，但它们是两个不同的
   * 扫描文件夹。只按 `folder.id` 缓存的话会建出两个同名同父的分类，用户看到两份「B」。
   */
  const realIdByClippedPath = new Map<string, string>();
  /** 路径 → 扫描文件夹：resolveCategoryId 要按路径找父节点，不能每次线性扫。 */
  const folderByPath = new Map(scan.folders.map((folder) => [pathKey(folder.path), folder]));
  let createdCategories = 0;

  // 覆盖模式下也要给「未分类」建出来；合并模式它已存在。
  if (!existingCategoryIds.has(UNCATEGORIZED_ID)) {
    categories.push({
      id: UNCATEGORIZED_ID,
      name: UNCATEGORIZED_NAME,
      order: categories.length,
      parentId: null,
    });
    existingCategoryIds.add(UNCATEGORIZED_ID);
  }

  /** 取（或建）某个扫描文件夹对应的真实分类 id。 */
  const resolveCategoryId = (folder: ScannedFolder): string => {
    const cached = realIdByScanId.get(folder.id);
    if (cached) {
      return cached;
    }
    // 只取前两级：更深的层级并入第二段，与数据模型（两级分类）一致。
    const clipped = folder.path.slice(0, MAX_CATEGORY_DEPTH);
    const clippedKey = pathKey(clipped);
    const cachedByPath = realIdByClippedPath.get(clippedKey);
    if (cachedByPath) {
      // 裁剪后与已建分类同路径：复用它，不再建第二个同名分类。
      realIdByScanId.set(folder.id, cachedByPath);
      return cachedByPath;
    }
    // 父分类必须先存在。父文件夹可能因为「用户没勾选」而没被递归到，
    // 因此这里按路径直接建，不依赖文件夹树的父子关系。
    let parentId: string | null = null;
    if (clipped.length > 1) {
      const parentScan = folderByPath.get(pathKey(clipped.slice(0, -1)));
      if (parentScan) {
        parentId = resolveCategoryId(parentScan);
      }
    }
    const name = uniqueCategoryName(clipped[clipped.length - 1], takenNames);
    takenNames.add(name.trim().toLowerCase());
    const id = createId('cat');
    categories.push({ id, name, order: categories.length, parentId });
    createdCategories += 1;
    realIdByScanId.set(folder.id, id);
    realIdByClippedPath.set(clippedKey, id);
    return id;
  };

  const folderById = new Map(scan.folders.map((folder) => [folder.id, folder]));
  const importedFolderIds = new Set<string>();
  const skippedFolders = new Set<string>();
  let uncategorized = 0;
  const createdAtBase = Date.now();

  for (const link of scan.links) {
    // 扫描阶段已经判定要跳过的，直接记账。
    if (link.skip !== null) {
      skipped[link.skip] += 1;
      continue;
    }

    // 用户没勾选这个文件夹。
    if (selectedFolderIds && link.folderId && !selectedFolderIds.has(link.folderId)) {
      skipped['folder-unselected'] += 1;
      continue;
    }

    // 合并模式：与已有数据重复。
    if (mode === 'merge' && existingUrls.has(link.url)) {
      skipped['duplicate-existing'] += 1;
      continue;
    }

    // 超出条数上限。跳过而不是截断——截断会让用户拿到半截数据却不知道少了什么。
    //
    // 改造后没有「硬上限」了：数据存在数据库里，不再受浏览器配额约束。
    // limit 只在用户主动选择「只导入前 N 条」时才非空。
    if (limit !== null && bookmarks.length >= limit) {
      skipped['over-limit'] += 1;
      if (link.folderId) {
        const folder = folderById.get(link.folderId);
        if (folder) {
          skippedFolders.add(folder.path.join(' / '));
        }
      }
      continue;
    }

    let categoryId = UNCATEGORIZED_ID;
    if (link.folderId) {
      const folder = folderById.get(link.folderId);
      if (folder) {
        categoryId = resolveCategoryId(folder);
        importedFolderIds.add(folder.id);
      }
    } else {
      uncategorized += 1;
    }

    bookmarks.push({
      id: createId('bm'),
      name: link.name,
      url: link.url,
      // 书签 HTML 里没有描述与标签：留空，由用户后续按需补充。
      // 绝不凭空生成内容——那会污染用户数据，且用户无法理解为什么多了这些字。
      description: '',
      categoryId,
      favorite: false,
      order: bookmarks.length,
      visits: 0,
      lastVisitedAt: 0,
      createdAt: createdAtBase + bookmarks.length,
      tags: [],
      notes: '',
      inbox: false,
      deletedAt: null,
      linkStatus: null,
      linkCheckedAt: null,
    });
    existingUrls.add(link.url);
  }

  const skippedTotal = ALL_SKIP_REASONS.reduce((sum, reason) => sum + skipped[reason], 0);
  // 合并模式下 imported 是「新增条数」，覆盖模式下就是全部条数。
  const importedCount =
    mode === 'replace' ? bookmarks.length : bookmarks.length - current.bookmarks.length;

  return {
    store: {
      version: STORE_VERSION,
      categories,
      bookmarks: reindexBookmarks(bookmarks),
    },
    report: {
      discovered: scan.discovered,
      imported: importedCount,
      skipped,
      skippedTotal,
      createdCategories,
      uncategorized,
      unrecognizedRoots: scan.unrecognizedRoots,
      importedFolders: importedFolderIds.size,
      skippedFolders: [...skippedFolders],
    },
  };
}
