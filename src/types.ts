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
