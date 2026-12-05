import { createSeedStore } from '../data/seed';
import type { Bookmark, BookmarkStore, Category } from '../types';
import { normalizeUrl } from './url';

/**
 * 判断当前数据是否仍是内置示例。
 *
 * 用途：决定导入的默认模式。首次导入（当前只有示例）默认「替换」——
 * 把示例换成自己的书签是用户的本意；非首次默认「合并」——
 * 默认覆盖会静默丢掉用户已有数据。
 *
 * ## 判定口径：必须与种子**逐字段**一致
 *
 * 早期实现只看「id 前缀是 `seed_` 且 visits / lastVisitedAt 为 0」，于是：
 * - 用户只改了某条示例的备注 / 标签 / 常用标记 → 仍判为 pristine → 导入默认「替换」
 *   → 这些修改被静默丢掉（虽有撤销点兜底，但默认值本身要用户主动发现并改回来）；
 * - 用户新建了分类但还没加书签 → 同样被判为 pristine → 替换会丢掉这些分类。
 *
 * 因此这里比对三件事：分类集合（id / name / parentId / order）、书签集合
 * （id 与数量）、以及每条书签的内容字段（name / url / description / categoryId /
 * favorite / order / tags）。
 *
 * ## 误判方向仍然偏安全
 *
 * 宁可把「用户的数据」误判成示例（默认替换，但有撤销点兜底），
 * 也不能把「示例」误判成用户数据后默认合并——那会让用户第一次导入后
 * 看到一堆示例混在自己的书签里，且他不知道可以清掉。
 * 所以判定是「必须完全等于种子」，任何一处差异都判为非示例。
 *
 * ## 特意不比对 createdAt
 *
 * `createSeedStore()` 每次调用都用 `Date.now()` 生成 createdAt，
 * 比对它会让判定永远为 false。order 会比对：用户手动调整过顺序也是修改。
 */

/** 分类是否与种子完全一致（顺序敏感：增删改任何一项都算修改）。 */
function isSameCategoryList(actual: Category[], seed: Category[]): boolean {
  if (actual.length !== seed.length) {
    return false;
  }
  return actual.every((category, index) => {
    const expected = seed[index];
    return (
      category.id === expected.id &&
      category.name.trim() === expected.name.trim() &&
      category.parentId === expected.parentId &&
      category.order === expected.order
    );
  });
}

/** 标签数组是否与种子一致（顺序敏感）。 */
function isSameTags(actual: string[], expected: string[]): boolean {
  if (actual.length !== expected.length) {
    return false;
  }
  return actual.every((tag, index) => tag === expected[index]);
}

/** 单条书签是否与种子一致。 */
function isSameBookmark(actual: Bookmark, expected: Bookmark): boolean {
  return (
    actual.id === expected.id &&
    actual.name.trim() === expected.name.trim() &&
    // 读盘会再规范化一次（补协议、小写主机、去凭据），因此两边都比规范化后的结果。
    normalizeUrl(actual.url) === normalizeUrl(expected.url) &&
    actual.description.trim() === expected.description.trim() &&
    actual.categoryId === expected.categoryId &&
    actual.favorite === expected.favorite &&
    actual.order === expected.order &&
    // 点过任何一条都不再是「原封不动的示例」：访问计数是用户行为留下的痕迹。
    // 早期实现靠这一条判定，后来重写时漏掉了，等于把「用户点过的示例」重新
    // 当成 pristine，导入默认变成「替换」——这正是要避免的误判方向。
    actual.visits === 0 &&
    actual.lastVisitedAt === 0 &&
    isSameTags(actual.tags, expected.tags)
  );
}

export function isPristineSeedStore(store: BookmarkStore): boolean {
  // 空库（只剩兜底分类、没有任何收藏）没有任何用户数据可丢，按「可替换」处理，
  // 这样数据损坏回退到空库后首次引导仍然会显示，用户能找到导入入口。
  // 但如果用户还留着自己的分类就不能算 pristine——替换会把分类一起丢掉。
  if (store.bookmarks.length === 0) {
    return store.categories.length <= 1;
  }

  const seed = createSeedStore();

  // 先比分类：用户「只建了分类、还没加书签」也必须判为非示例，否则替换会丢掉分类。
  if (!isSameCategoryList(store.categories, seed.categories)) {
    return false;
  }

  // 再比书签：数量必须一致，且每条都能在种子里找到同 id 且内容相同的原条目。
  if (store.bookmarks.length !== seed.bookmarks.length) {
    return false;
  }
  const seedById = new Map(seed.bookmarks.map((bookmark) => [bookmark.id, bookmark]));
  return store.bookmarks.every((bookmark) => {
    const expected = seedById.get(bookmark.id);
    return expected !== undefined && isSameBookmark(bookmark, expected);
  });
}
