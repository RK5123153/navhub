import { STORE_VERSION, UNCATEGORIZED_ID, UNCATEGORIZED_NAME } from '../constants';
import type { Bookmark, BookmarkStore, Category } from '../types';
import { createId } from './id';
import { reindexBookmarks } from './sort';
import { normalizeUrl } from './url';

/**
 * 无损合并两份 store。
 *
 * ## 为什么需要它
 *
 * 备份恢复走的是「原样替换」，但用户在预览里仍然可以选择「合并到当前数据」。
 * 如果合并复用了为浏览器书签 HTML 设计的 `materializeImport`，就会重演
 * 「恢复备份后备注 / 标签 / 常用 / 访问数全丢」的数据丢失——那条路径假定
 * 导入源没有这些元数据。
 *
 * 因此备份的合并必须是**无损**的：进来的每条收藏保留它自己的全部字段，
 * 只有真正与已有数据重复（规范化 URL 相同）时才跳过。
 *
 * ## 判重口径
 *
 * 与导入流水线一致：判重键是 `normalizeUrl` 的完整结果，不看 id、不按域名。
 * 两个不同页面只是同域名不算重复；同一个网址带不带尾斜杠算重复。
 */
export function mergeStores(current: BookmarkStore, incoming: BookmarkStore): BookmarkStore {
  const categories: Category[] = current.categories.map((category) => ({ ...category }));
  const categoryIds = new Set(categories.map((category) => category.id));

  // 兜底分类必须存在：合并后任何指向未知分类的收藏都要能落到这里。
  if (!categoryIds.has(UNCATEGORIZED_ID)) {
    categories.push({
      id: UNCATEGORIZED_ID,
      name: UNCATEGORIZED_NAME,
      order: categories.length,
      parentId: null,
    });
    categoryIds.add(UNCATEGORIZED_ID);
  }

  // 同层级内续编号：incoming 的 order 是它自己那棵树里的序号，直接沿用会与
  // 当前数据撞号，导致「上下移动」失效。
  const maxOrderByParent = new Map<string | null, number>();
  for (const category of categories) {
    const key = category.parentId;
    maxOrderByParent.set(key, Math.max(maxOrderByParent.get(key) ?? -1, category.order));
  }

  // 分类按 incoming 的原顺序追加，保持它自己的 id / name / parentId。
  //
  // parentId 已由 parseStoreJson 修正过（只指向真实存在的一级分类）。它引用的父分类
  // 要么已经存在于 current、要么也在 incoming 里并且会被一起追加，因此合并后引用依然有效。
  // 极少数情况下父分类已被用户删掉，这里降级为一级分类，绝不制造悬空引用。
  for (const category of incoming.categories) {
    if (categoryIds.has(category.id)) {
      continue;
    }
    const parentId =
      category.parentId && categoryIds.has(category.parentId) ? category.parentId : null;
    const key = parentId;
    const nextOrder = (maxOrderByParent.get(key) ?? -1) + 1;
    maxOrderByParent.set(key, nextOrder);
    categoryIds.add(category.id);
    categories.push({ ...category, parentId, order: nextOrder });
  }

  const bookmarks: Bookmark[] = current.bookmarks.map((bookmark) => ({ ...bookmark }));
  const seenUrls = new Set(bookmarks.map((bookmark) => normalizeUrl(bookmark.url)));
  const usedIds = new Set(bookmarks.map((bookmark) => bookmark.id));

  for (const bookmark of incoming.bookmarks) {
    const url = normalizeUrl(bookmark.url);
    if (seenUrls.has(url)) {
      continue;
    }
    seenUrls.add(url);

    // id 撞车时重新生成：两份数据可能各自独立地用过同一个 id。
    let id = bookmark.id;
    if (!id || usedIds.has(id)) {
      id = createId('bm');
    }
    usedIds.add(id);

    bookmarks.push({
      ...bookmark,
      id,
      url,
      categoryId: categoryIds.has(bookmark.categoryId) ? bookmark.categoryId : UNCATEGORIZED_ID,
    });
  }

  return {
    version: STORE_VERSION,
    categories,
    bookmarks: reindexBookmarks(bookmarks),
  };
}
