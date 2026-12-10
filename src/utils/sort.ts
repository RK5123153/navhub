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

/**
 * 重新编号 order，使全库的 order 为 0..n-1 的连续整数。
 *
 * ## 为什么是**全局**一条序列，而不是「每个分类各一条」
 *
 * 手动顺序（阶段 1 的拖拽排序与上移/下移）要能在**任何视图**里都成立：
 * 探索页看到的是「某个一级分类 + 它的二级分类」，如果每个分类各有一条独立序列，
 * 这张列表里的顺序就是几条互不相干的序列交错的結果——用户拖动一个卡片，
 * 看到的却是一堆序号重叠的条目，根本读不出「现在第几」。
 *
 * 改成全局一条序列后：任何过滤视图都是这条序列的一段，顺序永远读得懂。
 * 代价是不同分类的条目共享同一个序号空间——但它们各自的**相对**顺序不受影响，
 * 这正是需要的行为。
 *
 * 导入外部数据或删除条目后调用，避免出现重复 order 导致排序不稳定。
 */
export function reindexBookmarks(bookmarks: Bookmark[]): Bookmark[] {
  const sorted = [...bookmarks].sort(
    (a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  const orderById = new Map(sorted.map((bookmark, index) => [bookmark.id, index]));
  return bookmarks.map((bookmark) => ({
    ...bookmark,
    order: orderById.get(bookmark.id) ?? bookmark.order,
  }));
}
