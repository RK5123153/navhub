import type { Bookmark, BookmarkInput, Category, SnapshotMeta, SnapshotReason } from '../types';
import { apiRequest } from './client';

/**
 * 后端接口的领域封装。
 *
 * 每个函数对应一个 HTTP 端点，返回值已经是**前端直接能用的形状**：
 * 组件与 store 不需要知道后端字段叫什么。
 */

/** 全量拉取的返回体。 */
export interface BootstrapPayload {
  categories: Category[];
  bookmarks: Bookmark[];
  settings: {
    theme: 'light' | 'dark';
    /** 已掌握的单词（词形数组）。 */
    words: string[];
    /** 单词复习进度：{ 单词: { stage, nextReviewAt } }。 */
    wordsReview: Record<string, { stage: number; nextReviewAt: number }>;
    onboardingSeen: boolean;
    /** 当前主题 id（阶段 6 的多风格主题）。 */
    themeId: string | null;
    /** 首页模块配置（阶段 4）。 */
    homeModules: unknown;
  };
  meta: {
    /** 库里是否还没有任何内容（决定要不要走一次性迁移）。 */
    empty: boolean;
    /** 是否已经从 localStorage 迁移过来。 */
    migrated: boolean;
    /** 库文件大小（字节）。 */
    dbBytes: number;
    schemaVersion: number;
    snapshotCount: number;
    lastSnapshotAt: number | null;
    /** 回收站里的条数。 */
    trashCount: number;
  };
}

/** 搜索结果。 */
export interface SearchResult {
  items: Bookmark[];
  total: number;
}

/* ───────────────────────── 身份 ───────────────────────── */

/**
 * 当前身份。
 *
 * 整个应用只有一个超级管理员账号，所以「有没有会话」就是「是不是管理员」：
 * `isAdmin === false` 表示当前是游客——**读照常放行**，只是不能写。
 */
export async function fetchSession(): Promise<{ isAdmin: boolean }> {
  return apiRequest('/api/auth/session');
}

/** 用管理员口令登录。 */
export async function login(password: string): Promise<void> {
  await apiRequest('/api/auth/login', { method: 'POST', body: { password } });
}

/** 退出管理员身份（销毁会话）。 */
export async function logout(): Promise<void> {
  await apiRequest('/api/auth/logout', { method: 'POST' });
}

/* ───────────────────────── 密钥登录 ───────────────────────── */

/** 一次性挑战。 */
export interface AuthChallenge {
  challengeId: string;
  /** 32 字节随机数（base64）。 */
  nonce: string;
}

/** 取一次签名挑战。 */
export async function fetchAuthChallenge(): Promise<AuthChallenge> {
  return apiRequest('/api/auth/challenge', { method: 'POST' });
}

/**
 * 用签名换会话。
 *
 * 不需要传 keyId：签名本身就指明是哪把钥匙，服务端逐把试过去。
 */
export async function verifyAuthSignature(input: {
  challengeId: string;
  signature: string;
}): Promise<{ isAdmin: boolean; keyId: string }> {
  return apiRequest('/api/auth/verify', { method: 'POST', body: input });
}

/**
 * 用恢复码换一把新密钥。
 *
 * 返回的私钥**只出现这一次**，请立刻存好。
 */
export async function recoverAdminKey(code: string): Promise<{
  keyId: string;
  privateKeyPem: string;
}> {
  return apiRequest('/api/auth/recover', { method: 'POST', body: { code } });
}

/** 已登记的管理员公钥。 */
export interface AdminKey {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  publicKeyPem: string;
}

export async function listAdminKeys(): Promise<AdminKey[]> {
  const result = await apiRequest<{ keys: AdminKey[] }>('/api/auth/keys');
  return result.keys;
}

/** 登记一把新公钥（另一台设备）。 */
export async function addAdminKey(publicKeyPem: string, label: string): Promise<AdminKey> {
  const result = await apiRequest<{ key: AdminKey }>('/api/auth/keys', {
    method: 'POST',
    body: { publicKeyPem, label },
  });
  return result.key;
}

/** 吊销一把公钥。 */
export async function revokeAdminKey(id: string): Promise<void> {
  await apiRequest(`/api/auth/keys/${id}`, { method: 'DELETE' });
}

/* ───────────────────────── 数据 ───────────────────────── */

export async function fetchBootstrap(): Promise<BootstrapPayload> {
  return apiRequest('/api/bootstrap');
}

/** 一次性迁移：把 localStorage 里的老数据搬进数据库。 */
export async function migrate(payload: {
  store: { version: number; categories: Category[]; bookmarks: Bookmark[] };
  theme: 'light' | 'dark';
  words: string[];
  onboardingSeen: boolean;
}): Promise<{ migrated: { bookmarks: number; categories: number } }> {
  return apiRequest('/api/migrate', { method: 'POST', body: payload });
}

/* ───────────────────────── 收藏 ───────────────────────── */

export async function createBookmark(input: BookmarkInput): Promise<Bookmark> {
  const result = await apiRequest<{ bookmark: Bookmark }>('/api/bookmarks', {
    method: 'POST',
    body: input,
  });
  return result.bookmark;
}

export async function updateBookmark(
  id: string,
  patch: Partial<BookmarkInput> & { notes?: string; inbox?: boolean },
): Promise<Bookmark> {
  const result = await apiRequest<{ bookmark: Bookmark }>(`/api/bookmarks/${id}`, {
    method: 'PATCH',
    body: patch,
  });
  return result.bookmark;
}

export async function deleteBookmark(id: string): Promise<void> {
  await apiRequest(`/api/bookmarks/${id}`, { method: 'DELETE' });
}

export async function restoreBookmark(id: string): Promise<Bookmark> {
  const result = await apiRequest<{ bookmark: Bookmark }>(`/api/bookmarks/${id}/restore`, {
    method: 'POST',
  });
  return result.bookmark;
}

export async function purgeBookmark(id: string): Promise<void> {
  await apiRequest(`/api/bookmarks/${id}/purge`, { method: 'DELETE' });
}

export async function visitBookmark(id: string): Promise<{ visits: number; lastVisitedAt: number }> {
  return apiRequest(`/api/bookmarks/${id}/visit`, { method: 'POST' });
}

export async function toggleFavorite(id: string): Promise<Bookmark> {
  const result = await apiRequest<{ bookmark: Bookmark }>(`/api/bookmarks/${id}/favorite`, {
    method: 'POST',
  });
  return result.bookmark;
}

export type BulkAction = 'move' | 'delete' | 'favorite' | 'tag' | 'restore' | 'inbox' | 'archive';

export async function bulkAction(
  ids: string[],
  action: BulkAction,
  payload: Record<string, unknown> = {},
): Promise<number> {
  const result = await apiRequest<{ affected: number }>('/api/bookmarks/bulk', {
    method: 'POST',
    body: { ids, action, payload },
  });
  return result.affected;
}

/** 拖拽排序：一次事务写入整组新顺序。 */
export async function reorderBookmarks(pairs: { id: string; order: number }[]): Promise<void> {
  await apiRequest('/api/bookmarks/reorder', { method: 'POST', body: { pairs } });
}

/**
 * 整体替换 store。
 *
 * 用于「书签 HTML 导入（覆盖模式）」：
 * 客户端已经算好了最终 store（合并规则与报告都由前端那套成熟逻辑负责），
 * 服务端只负责把最终结果写进数据库。
 */
export async function replaceStore(store: {
  version: number;
  categories: Category[];
  bookmarks: Bookmark[];
}): Promise<void> {
  await apiRequest('/api/store/replace', { method: 'POST', body: { store } });
}

/* ───────────────────────── 分类 ───────────────────────── */

export async function createCategory(name: string, parentId: string | null): Promise<Category> {
  const result = await apiRequest<{ category: Category }>('/api/categories', {
    method: 'POST',
    body: { name, parentId },
  });
  return result.category;
}

export async function renameCategory(id: string, name: string): Promise<Category> {
  const result = await apiRequest<{ category: Category }>(`/api/categories/${id}`, {
    method: 'PATCH',
    body: { name },
  });
  return result.category;
}

export async function deleteCategory(id: string): Promise<number> {
  const result = await apiRequest<{ movedBookmarks: number }>(`/api/categories/${id}`, {
    method: 'DELETE',
  });
  return result.movedBookmarks;
}

/* ───────────────────────── 搜索与标签 ───────────────────────── */

export interface SearchParams {
  q?: string;
  category?: string;
  tag?: string;
  favorite?: string;
  status?: string;
  inbox?: string;
  trash?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}

export async function search(params: SearchParams): Promise<SearchResult> {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      query.set(key, value);
    }
  });
  const suffix = query.toString();
  return apiRequest(`/api/search${suffix ? `?${suffix}` : ''}`);
}

export async function fetchTags(): Promise<{ name: string; count: number }[]> {
  const result = await apiRequest<{ tags: { name: string; count: number }[] }>('/api/tags');
  return result.tags;
}

/* ───────────────────────── 备份 ───────────────────────── */

/** 取一份完整备份（navhub-backup 格式的 JSON 文本）。 */
export async function fetchBackupJson(): Promise<string> {
  const response = await fetch('/api/backup/export', {
    credentials: 'same-origin',
    headers: { 'X-NavHub-Request': '1' },
  });
  if (!response.ok) {
    throw new Error(`导出备份失败（HTTP ${response.status}）。`);
  }
  return response.text();
}

/**
 * 取一份浏览器书签 HTML（Netscape 格式）。
 *
 * 与完整备份一样**对游客开放**：导出是只读操作，也是「把收藏复制一份到
 * 自己的浏览器」的路子，不该要求管理员身份。
 */
export async function fetchBookmarksHtml(): Promise<string> {
  const response = await fetch('/api/backup/export-html', {
    credentials: 'same-origin',
    headers: { 'X-NavHub-Request': '1' },
  });
  if (!response.ok) {
    throw new Error(`导出浏览器书签失败（HTTP ${response.status}）。`);
  }
  return response.text();
}

/**
 * 导入备份。
 *
 * `store` 是**已经合并好的最终结果**：解析与合并规则由前端的
 * `parse.ts` / `storeMerge.ts` 负责（它们要同时服务预览报告），
 * 服务端只负责把最终结果写进数据库。
 */
export async function importBackup(payload: {
  store: { version: number; categories: Category[]; bookmarks: Bookmark[] };
  report: unknown;
  theme?: 'light' | 'dark';
  words?: string[];
  onboardingSeen?: boolean;
}): Promise<unknown> {
  return apiRequest('/api/backup/import', { method: 'POST', body: payload });
}

/* ───────────────────────── 快照 ───────────────────────── */

export async function listSnapshots(): Promise<SnapshotMeta[]> {
  const result = await apiRequest<{ items: SnapshotMeta[] }>('/api/snapshots');
  return result.items;
}

export async function createSnapshot(reason: SnapshotReason): Promise<SnapshotMeta> {
  const result = await apiRequest<{ snapshot: SnapshotMeta }>('/api/snapshots', {
    method: 'POST',
    body: { reason },
  });
  return result.snapshot;
}

export async function rollbackSnapshot(id: string): Promise<void> {
  await apiRequest(`/api/snapshots/${id}/rollback`, { method: 'POST' });
}

export async function deleteSnapshot(id: string): Promise<void> {
  await apiRequest(`/api/snapshots/${id}`, { method: 'DELETE' });
}

/* ───────────────────────── 失效链接检测 ───────────────────────── */

export interface LinkCheckResult {
  id: string;
  name: string;
  url: string;
  /** HTTP 状态码；-1 超时、-2 连不上（见 shared/constants.mjs）。 */
  status: number;
  error: string | null;
  checkedAt: number;
}

/** 手动触发一批链接的存活检测。 */
export async function checkLinks(ids: string[]): Promise<LinkCheckResult[]> {
  const result = await apiRequest<{ results: LinkCheckResult[] }>('/api/links/check', {
    method: 'POST',
    body: { ids },
  });
  return result.results;
}

/* ───────────────────────── 设置 ───────────────────────── */

export interface UserSettings {
  theme: 'light' | 'dark';
  words: string[];
  /** 单词复习进度：{ 单词: { stage, nextReviewAt } }。 */
  wordsReview: Record<string, { stage: number; nextReviewAt: number }>;
  onboardingSeen: boolean;
  themeId: string | null;
  homeModules: unknown;
}

/** 访问统计：近 N 天的趋势、分类分布、Top 收藏。 */
export interface Stats {
  days: number;
  total: number;
  daily: { date: string; count: number }[];
  byCategory: { name: string; count: number }[];
  top: { name: string; url: string; count: number }[];
}

export async function fetchStats(days = 30): Promise<Stats> {
  return apiRequest(`/api/stats?days=${days}`);
}

export async function fetchSettings(): Promise<UserSettings> {
  const result = await apiRequest<{ settings: UserSettings }>('/api/settings');
  return result.settings;
}

export async function saveSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
  const result = await apiRequest<{ settings: UserSettings }>('/api/settings', {
    method: 'PUT',
    body: patch,
  });
  return result.settings;
}
