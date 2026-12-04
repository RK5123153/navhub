import type { Bookmark } from '../types';

/**
 * 分类内的展示顺序：常用项优先，其次按手动顺序，最后按创建时间兜底（保证稳定排序）。
 */
export function sortBookmarks(list: Bookmark[]): Bookmark[] {
  return [...list].sort((a, b) => {
    if (a.favorite !== b.favorite) {
      return a.favorite ? -1 : 1;
    }
    if (a.order !== b.order) {
      return a.order - b.order;
    }
    return a.createdAt - b.createdAt;
  });
}

/** 分组键：同一分类 + 同一常用状态。上下移动只在分组内部生效。 */
export function getGroupKey(bookmark: Bookmark): string {
  return `${bookmark.categoryId}::${bookmark.favorite ? 'fav' : 'norm'}`;
}

/**
 * 重新编号 order，使每个分组内的 order 为 0..n-1 的连续整数。
 * 导入外部数据或删除条目后调用，避免出现重复 order 导致上下移动失效。
 */
export function reindexBookmarks(bookmarks: Bookmark[]): Bookmark[] {
  const groups = new Map<string, Bookmark[]>();
  for (const bookmark of bookmarks) {
    const key = getGroupKey(bookmark);
    const group = groups.get(key) ?? [];
    group.push(bookmark);
    groups.set(key, group);
  }

  const orderById = new Map<string, number>();
  for (const group of groups.values()) {
    const sorted = [...group].sort(
      (a, b) => a.order - b.order || a.createdAt - b.createdAt,
    );
    sorted.forEach((bookmark, index) => orderById.set(bookmark.id, index));
  }

  return bookmarks.map((bookmark) => ({
    ...bookmark,
    order: orderById.get(bookmark.id) ?? bookmark.order,
  }));
}
