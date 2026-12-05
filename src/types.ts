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
  categoryId: string;
  tags: string[];
}

/** Toast 提示。 */
export interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info';
}

/**
 * 排序方式：只按访问次数，方向可切换。
 * desc：访问多的在前（默认）｜asc：访问少的在前
 */
export type SortMode = 'visits-desc' | 'visits-asc';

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
 * 快照触发原因：不同原因的保留优先级不同。
 *
 * 淘汰规则（见 snapshot.ts 的 createSnapshot）：超出份数或预算时**优先**淘汰
 * 手动快照；只有当全部都是破坏性操作前的快照时，才淘汰其中最旧的一份——
 * 「优先保留」不等于「永不淘汰」，否则新快照永远存不进去。
 */
export type SnapshotReason =
  /** 导入覆盖前。优先保留。 */
  | 'before-import'
  /** 批量删除前。优先保留。 */
  | 'before-bulk-delete'
  /** 恢复预置数据前。优先保留。 */
  | 'before-reset'
  /** 用户手动创建。最先被淘汰。 */
  | 'manual';

/** 快照索引项：只存元信息，内容在独立键里。 */
export interface SnapshotMeta {
  /** 快照内容所在的 localStorage 键。 */
  key: string;
  createdAt: number;
  reason: SnapshotReason;
  bookmarkCount: number;
  categoryCount: number;
  /** 压缩后的字符数（用于预算判断）。 */
  chars: number;
}

/** 快照内容：一份完整 store 的压缩文本 + 元信息。 */
export interface SnapshotPayload {
  meta: SnapshotMeta;
  /** compress() 的产物。 */
  data: string;
}

