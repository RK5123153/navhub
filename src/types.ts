/** 单条收藏。 */
export interface Bookmark {
  id: string;
  name: string;
  /** 已规范化（含协议）的完整网址。 */
  url: string;
  description: string;
  categoryId: string;
  /** 常用标记：卡片右上角的收藏按钮。 */
  favorite: boolean;
  /** 同一分类（且同一常用分组）内的顺序，越小越靠前。 */
  order: number;
  /** 访问次数：默认排序依据。 */
  visits: number;
  /** 最近一次访问时间戳。0 表示从未访问。 */
  lastVisitedAt: number;
  createdAt: number;
  /**
   * 跨分类的标签。
   * 卡片上不再展示（卡片只保留图标、名称、描述、收藏按钮），但数据保留，
   * 搜索仍会匹配标签，避免用户已有的标签信息丢失。
   */
  tags: string[];
  /**
   * 备注 / 摘录。
   * 与描述不同：描述是「这是什么」，备注是「我为什么收藏它、里面有什么」。
   * 进全文检索索引。
   */
  notes: string;
  /** 是否在「稍后阅读收集箱」里（还没决定放哪个分类）。 */
  inbox: boolean;
  /** 回收站：删除时间戳；null 表示没进回收站。 */
  deletedAt: number | null;
  /** 失效检测结果：HTTP 状态码；null 表示还没检测过。 */
  linkStatus: number | null;
  /** 上次检测时间。 */
  linkCheckedAt: number | null;
}

/**
 * 分类：支持两级。
 * 一级分类 parentId 为 null；二级分类 parentId 指向一级分类 id。
 */
export interface Category {
  id: string;
  name: string;
  order: number;
  /** 父分类 id；null 表示一级分类。 */
  parentId: string | null;
}

/** 持久化到 localStorage 的完整数据结构。 */
export interface BookmarkStore {
  version: number;
  categories: Category[];
  bookmarks: Bookmark[];
}

/** 新增 / 编辑收藏时表单提交的数据（不含派生字段）。 */
export interface BookmarkInput {
  name: string;
  url: string;
  description: string;
  /** 备注 / 摘录：与描述不同，是「我为什么收藏它」。 */
  notes?: string;
  categoryId: string;
  tags: string[];
  /** 是否放进「稍后阅读收集箱」。 */
  inbox?: boolean;
}

/** Toast 提示。 */
export interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info';
}

/**
 * 排序方式。
 *
 * - `visits-desc` / `visits-asc`：按访问次数，默认方向可切换。
 * - `order-asc`：按手动顺序（sort_order）。**只有这个模式下拖拽排序与上移/下移才有意义**——
 *   另外两种模式下位置由访问次数决定，手动顺序只作为并列时的兜底，
 *   拖了也看不出来。
 */
export type SortMode = 'visits-desc' | 'visits-asc' | 'order-asc';

/** 页面路由。「我的收藏」已改为探索页侧栏的「已收藏」筛选项，不再是独立路由。 */
export type RouteName = 'home' | 'explore' | 'rank' | 'tags' | 'settings';

/* ───────────────────────── 导入：扫描与报告 ───────────────────────── */

/**
 * 单条书签被跳过的原因。
 *
 * 每条扫描到的链接**恰好**落一个桶，因此报告恒满足
 * `discovered === imported + skippedTotal`——用户可以自己验算，不会出现
 * 「文件里有 3000 条，你只导了 2800 条，另外 200 条去哪了」的疑问。
 */
export type SkipReason =
  /** 不是 http(s) 协议（javascript: / file: / mailto: 等）。 */
  | 'unsupported-protocol'
  /** 标题为空。 */
  | 'empty-title'
  /** 规范化后不是合法网址。 */
  | 'invalid-url'
  /** 网址超过 MAX_URL_LENGTH。绝不截断——截断后指向的是另一个页面。 */
  | 'url-too-long'
  /** 文件内部重复：同一个规范化 URL 出现多次，只保留第一条。 */
  | 'duplicate-in-file'
  /** 与当前已有数据重复（仅合并模式统计）。 */
  | 'duplicate-existing'
  /** 超出导入条数上限。 */
  | 'over-limit'
  /** 用户在文件夹选择里取消勾选了这个文件夹。 */
  | 'folder-unselected';

/** 扫描阶段产出的单条候选链接。 */
export interface ScannedLink {
  /** 规范化后的完整 URL（判重键）。 */
  url: string;
  /** 原始 href（用于报告里展示给用户看）。 */
  rawHref: string;
  name: string;
  /** 所属文件夹的扫描 id；null 表示不在任何文件夹里。 */
  folderId: string | null;
  /** 文件夹路径（根 → 叶），已剥离浏览器根容器。空数组表示无文件夹。 */
  folderPath: string[];
  /** null 表示可导入；否则为跳过原因。 */
  skip: SkipReason | null;
}

/** 扫描阶段产出的文件夹节点。 */
export interface ScannedFolder {
  /** 扫描期临时 id（物化时才会换成真正的分类 id）。 */
  id: string;
  name: string;
  /** 完整路径（含浏览器根容器），用于在选择界面展示层级。 */
  path: string[];
  parentId: string | null;
  /** 该文件夹下的链接数（不含子文件夹）。 */
  directCount: number;
  /** 该文件夹及其所有子孙文件夹的链接总数。 */
  totalCount: number;
}

/** 扫描结果：文件夹树 + 候选链接 + 统计。 */
export interface ScanResult {
  folders: ScannedFolder[];
  links: ScannedLink[];
  /** 文件里发现的全部 <a href> 数量（含将要跳过的）。 */
  discovered: number;
  /** 未能识别为浏览器根容器、按普通文件夹处理的名字。 */
  unrecognizedRoots: string[];
}

/** 导入结果报告：每一项都参与 `discovered === imported + skippedTotal` 的验算。 */
export interface ImportReport {
  /** 文件里发现的链接总数。 */
  discovered: number;
  /** 实际写入的条数。 */
  imported: number;
  /** 各类跳过原因的数量。 */
  skipped: Record<SkipReason, number>;
  /** 跳过总数（= skipped 各值之和）。 */
  skippedTotal: number;
  /** 新建的分类数。 */
  createdCategories: number;
  /** 归入「未分类」的条数（剥离根容器后路径为空的链接）。 */
  uncategorized: number;
  /** 未能识别的根容器名（未报错，按普通文件夹处理）。 */
  unrecognizedRoots: string[];
  /** 实际导入的文件夹数。 */
  importedFolders: number;
  /** 因超出上限而被整体跳过的文件夹名（仅在「导入前 N 条」策略下出现）。 */
  skippedFolders: string[];
}

/** 导入模式。 */
export type ImportMode =
  /** 覆盖：丢弃当前全部数据。首次导入（当前只有示例数据）时的默认项。 */
  | 'replace'
  /** 合并：保留当前数据，只加入不重复的。判重键为规范化完整 URL。 */
  | 'merge';

/** 超出上限时的处理策略。 */
export type OverLimitStrategy =
  /** 只导入前 N 条，并明确列出跳过了哪些文件夹。 */
  | 'truncate'
  /** 用户选择要导入的文件夹。 */
  | 'select-folders';

/* ───────────────────────── 备份与快照 ───────────────────────── */

/** 备份文件格式：覆盖 localStorage 里全部用户数据资产。 */
export interface NavHubBackup {
  /** 固定标识，用于识别这是本应用的备份文件。 */
  format: 'navhub-backup';
  formatVersion: 1;
  exportedAt: number;
  app: {
    storeVersion: number;
  };
  store: BookmarkStore;
  /** 主题偏好。缺失时导入不改动当前主题。 */
  theme?: 'light' | 'dark';
  /** 已掌握单词。缺失时导入不改动当前进度。 */
  words?: string[];
  /** 是否已看过首次引导。缺失时导入不改动当前状态。 */
  onboardingSeen?: boolean;
}

/**
 * 快照触发原因。
 *
 * 手动与自动是**两条独立的链**（额度分开算，见 server/snapshots.mjs）：
 * 手动链满了才淘汰手动的，自动链满了才淘汰自动的。
 */
export type SnapshotReason =
  /** 导入覆盖前自动存的。 */
  | 'before-import'
  /** 批量删除前自动存的。 */
  | 'before-bulk-delete'
  /** 恢复预置数据前自动存的（旧快照遗留，新流程不再产生）。 */
  | 'before-reset'
  /** 用户手动创建。 */
  | 'manual';

/**
 * 快照元信息。
 *
 * 快照改成增量存储后，磁盘上是「一份共享基座（全量）+ 每份快照一份增量」，
 * 这里只存索引信息。
 */
export interface SnapshotMeta {
  /** 快照 id。 */
  id: string;
  createdAt: number;
  reason: SnapshotReason;
  bookmarkCount: number;
  categoryCount: number;
  /** 快照文件大小（字节）。增量快照通常只有几 KB。 */
  bytes: number;
  /** 存储形态：`delta` 是增量，`full-db` 是旧版的 .db 全量副本。 */
  kind?: 'base' | 'delta' | 'full-db';
  /** 归属的链：`manual` 是用户手动存的，`auto` 是破坏性操作前自动存的。 */
  chain?: 'manual' | 'auto' | 'base';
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
      // 出现未知原因时不能让标题渲染成空白。
      return '快照';
  }
}

