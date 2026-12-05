import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CORRUPT_STORAGE_KEY,
  MAX_BOOKMARKS,
  MAX_TAGS_PER_BOOKMARK,
  PERSIST_ERROR_MESSAGE,
  STORE_STORAGE_KEY,
  UNCATEGORIZED_ID,
  VISIT_FLUSH_DEBOUNCE_MS,
} from '../constants';
import { createSeedStore } from '../data/seed';
import type { Bookmark, BookmarkInput, BookmarkStore, Category } from '../types';
import { createId } from '../utils/id';
import { parseStoreJson } from '../utils/parse';
import { getGroupKey, reindexBookmarks } from '../utils/sort';
import { writeRaw } from '../utils/storage';
import { normalizeUrl } from '../utils/url';

/** 启动阶段需要告知用户的事件（数据损坏回退 / 存储不可用）。 */
export interface BootNotice {
  message: string;
  tone: 'error' | 'info';
  /** 每次启动递增，保证同一文案也能重复触发 UI 提示。 */
  seq: number;
}

interface BootResult {
  store: BookmarkStore;
  notice: BootNotice | null;
}

/** 写入 localStorage；失败（配额超限 / 隐私模式）返回 false，由调用方决定如何提示。 */
function writeStore(next: BookmarkStore): boolean {
  return writeRaw(STORE_STORAGE_KEY, JSON.stringify(next));
}

let bootSeq = 0;

function makeNotice(message: string, tone: BootNotice['tone']): BootNotice {
  bootSeq += 1;
  return { message, tone, seq: bootSeq };
}

/**
 * 读出原始串里的 version 字段，用于判断是否需要把补齐结果写回磁盘。
 * 解析失败一律当作「需要写回」：parseStoreJson 能成功说明结构可用，
 * 此时写回是安全的；解析失败会走外层 catch，不会走到这里。
 */
function readStoredVersion(raw: string): number {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const version = (parsed as { version: unknown }).version;
      return typeof version === 'number' ? version : 0;
    }
    return 0;
  } catch {
    return 0;
  }
}

/**
 * 读取初始数据。
 * - 无数据：写入种子数据，开箱即有内容
 * - 有数据但已损坏：先把原始字符串备份到 CORRUPT_STORAGE_KEY 再回退种子，绝不静默覆盖
 * - 存储不可用：仍返回种子数据，但明确告知用户修改不会被保存
 */
function computeInitialStore(): BootResult {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORE_STORAGE_KEY);
  } catch {
    return {
      store: createSeedStore(),
      notice: makeNotice('浏览器禁用了本地存储，本次修改不会被保存。', 'error'),
    };
  }

  if (raw === null) {
    const seed = createSeedStore();
    if (writeStore(seed)) {
      return { store: seed, notice: null };
    }
    return {
      store: seed,
      notice: makeNotice('写入本地存储失败（可能已超出容量），本次修改不会被保存。', 'error'),
    };
  }

  try {
    // 本地数据不做上限校验：用户既有的大数据不应在下次打开时被误判为非法。
    const store = parseStoreJson(raw);
    // 版本落后说明磁盘上仍是旧结构：parseStoreJson 已在内存里补齐新字段，
    // 但不写回的话，用户导出备份或下次读盘时新字段仍是缺失的。
    // 写回失败（配额满）也不影响本次使用，内存数据已经是对的。
    if (store.version > readStoredVersion(raw)) {
      writeStore(store);
    }
    return { store, notice: null };
  } catch {
    try {
      window.localStorage.setItem(CORRUPT_STORAGE_KEY, raw);
    } catch {
      // 备份失败（多为配额已满）：此时不覆盖主键，避免连原始数据都丢掉。
      return {
        store: parseStoreJson('{"version":1,"categories":[],"bookmarks":[]}'),
        notice: makeNotice(
          '本地数据已损坏且无法备份（浏览器存储已满），本次以空数据启动。请先清理浏览器存储，以免后续操作覆盖原始数据。',
          'error',
        ),
      };
    }
    const seed = createSeedStore();
    writeStore(seed);
    return {
      store: seed,
      notice: makeNotice(
        `本地数据已损坏，已回退到示例数据；原始数据已备份到 ${CORRUPT_STORAGE_KEY}。`,
        'error',
      ),
    };
  }
}

let bootCache: BootResult | null = null;

/**
 * 启动读盘入口：每个页面生命周期只真正执行一次。
 *
 * 必须缓存：React StrictMode 会把 lazy initializer 调用两次，而第一次调用已经
 * 把种子数据写回了 localStorage。若不缓存，第二次调用读到的就是种子数据，
 * "本地数据已损坏"的提示会被静默吞掉，用户永远不知道发生了什么。
 */
function readInitialStore(): BootResult {
  if (!bootCache) {
    bootCache = computeInitialStore();
  }
  return bootCache;
}

function sortCategories(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => a.order - b.order);
}
/** 分类名比较统一大小写不敏感，避免「AI 工具」与「ai 工具」并存。 */
function isSameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * 表单提交的标签做最终清洗：去空白、去重（大小写不敏感）、限制数量。
 * 与 parse.ts 的 sanitizeTags 逻辑一致，但这里作用于已通过 UI 校验的输入，
 * 只做兜底，不做长度截断（截断会静默丢弃用户输入）。
 */
function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag) {
      continue;
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(tag);
    if (result.length >= MAX_TAGS_PER_BOOKMARK) {
      break;
    }
  }
  return result;
}

/**
 * 收藏与分类的全部状态 + 持久化。
 *
 * 所有写操作都走 commit：先同步写 localStorage，成功才更新内存状态。
 * 这样"所见即所存"，不会出现提示成功但刷新后数据消失的情况；
 * 写失败时返回 false，由调用方决定提示与是否关闭弹窗。
 */
export function useBookmarks() {
  const [boot] = useState(readInitialStore);
  const [store, setStore] = useState<BookmarkStore>(boot.store);
  const [persistError, setPersistError] = useState<BootNotice | null>(boot.notice);
  const storeRef = useRef<BookmarkStore>(boot.store);

  /**
   * 访问计数的待落盘增量。
   *
   * 每次点击都全量序列化写盘在 5000 条库下要 15-35ms（JSON.stringify 约 4ms +
   * setItem 1MB 写入约 10-30ms），低端机更糟。访问计数是「丢了也无所谓」的数据，
   * 因此只在内存里累加，延迟合并落盘。
   */
  const pendingVisitsRef = useRef<Map<string, number>>(new Map());
  const flushTimerRef = useRef<number | null>(null);

  const commit = useCallback((next: BookmarkStore): boolean => {
    if (!writeStore(next)) {
      setPersistError(makeNotice(PERSIST_ERROR_MESSAGE, 'error'));
      return false;
    }
    storeRef.current = next;
    setStore(next);
    return true;
  }, []);

  /**
   * 把累积的访问计数落盘。
   *
   * 失败时静默丢弃：访问统计丢了不影响任何功能，为此弹错误会打扰用户。
   * 但**必须**丢弃 pending，否则内存里会一直攒着已经丢失的增量，
   * 下次 flush 时把旧数据写进去。
   */
  const flushVisits = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const pending = pendingVisitsRef.current;
    if (pending.size === 0) {
      return;
    }
    pendingVisitsRef.current = new Map();
    const now = Date.now();
    const next: BookmarkStore = {
      ...storeRef.current,
      bookmarks: storeRef.current.bookmarks.map((bookmark) => {
        const delta = pending.get(bookmark.id);
        if (delta === undefined) {
          return bookmark;
        }
        return { ...bookmark, visits: bookmark.visits + delta, lastVisitedAt: now };
      }),
    };
    if (writeStore(next)) {
      storeRef.current = next;
      setStore(next);
    }
  }, []);

  /** 安排一次延迟落盘。重复调用只保留最后一个定时器。 */
  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current !== null) {
      return;
    }
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      flushVisits();
    }, VISIT_FLUSH_DEBOUNCE_MS);
  }, [flushVisits]);

  // 页面隐藏 / 关闭前必须把计数落盘，否则用户刚点的几个书签刷新后就丢了。
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushVisits();
      }
    };
    const handlePageHide = () => flushVisits();
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      flushVisits();
    };
  }, [flushVisits]);

  const categories = useMemo(() => sortCategories(store.categories), [store.categories]);
  const bookmarks = store.bookmarks;

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((category) => map.set(category.id, category.name));
    return map;
  }, [categories]);

  /** 一级分类列表：筛选栏只展示这一层，二级分类在选中后单独展示。 */
  const rootCategories = useMemo(
    () => categories.filter((category) => category.parentId === null),
    [categories],
  );

  /** 二级分类：按父分类 id 分组，已按 order 排序。 */
  const childrenByParentId = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const category of categories) {
      if (category.parentId === null) {
        continue;
      }
      const list = map.get(category.parentId) ?? [];
      list.push(category);
      map.set(category.parentId, list);
    }
    return map;
  }, [categories]);

  /**
   * 分类 → 收藏数（含其下二级分类的收藏）。
   *
   * 一级分类的数字必须汇总子分类：否则选中「AI 工具」却显示 0 个收藏，
   * 用户会以为这个分类是空的。
   */
  const countByCategoryId = useMemo(() => {
    const direct = new Map<string, number>();
    for (const bookmark of bookmarks) {
      direct.set(bookmark.categoryId, (direct.get(bookmark.categoryId) ?? 0) + 1);
    }
    const total = new Map<string, number>(direct);
    for (const category of categories) {
      if (category.parentId === null) {
        continue;
      }
      const childCount = direct.get(category.id) ?? 0;
      if (childCount > 0) {
        total.set(category.parentId, (total.get(category.parentId) ?? 0) + childCount);
      }
    }
    return total;
  }, [bookmarks, categories]);

  const favoriteCount = useMemo(
    () => bookmarks.filter((bookmark) => bookmark.favorite).length,
    [bookmarks],
  );

  /**
   * 标签 → 收藏数。用于标签页。
   * 同一个收藏的重复标签已在 normalizeTags 里去重，这里直接计数即可。
   */
  const countByTag = useMemo(() => {
    const map = new Map<string, number>();
    for (const bookmark of bookmarks) {
      for (const tag of bookmark.tags) {
        map.set(tag, (map.get(tag) ?? 0) + 1);
      }
    }
    return map;
  }, [bookmarks]);

  /** 全部标签，按收藏数降序、同数按名称排序，保证渲染顺序稳定。 */
  const tags = useMemo(
    () =>
      [...countByTag.keys()].sort(
        (a, b) => (countByTag.get(b) ?? 0) - (countByTag.get(a) ?? 0) || a.localeCompare(b),
      ),
    [countByTag],
  );

  /** 累计访问次数：首页统计区展示。 */
  const totalVisits = useMemo(
    () => bookmarks.reduce((sum, bookmark) => sum + bookmark.visits, 0),
    [bookmarks],
  );

  /** 每条收藏在其分组内是否还能上移 / 下移。 */
  const moveBounds = useMemo(() => {
    const groups = new Map<string, Bookmark[]>();
    bookmarks.forEach((bookmark) => {
      const key = getGroupKey(bookmark);
      const group = groups.get(key) ?? [];
      group.push(bookmark);
      groups.set(key, group);
    });

    const bounds = new Map<string, { canMoveUp: boolean; canMoveDown: boolean }>();
    for (const group of groups.values()) {
      const sorted = [...group].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
      sorted.forEach((bookmark, index) => {
        bounds.set(bookmark.id, {
          canMoveUp: index > 0,
          canMoveDown: index < sorted.length - 1,
        });
      });
    }
    return bounds;
  }, [bookmarks]);

  /**
   * 新增收藏。
   *
   * 超过软上限 MAX_BOOKMARKS 时拒绝并给出提示——但**只拦界面上手点的**，
   * 导入走的是 MAX_BOOKMARKS_HARD 与容量校验，因此已经导入 6000 条的用户
   * 不会因为手点一条就被永久锁死。
   *
   * 旧实现完全不校验条数，而导入时强制卡上限，导致「攒到 2001 条 → 导出成功 →
   * 换电脑导入直接被拒」的往返断裂。这是必须修的 bug。
   */
  const addBookmark = useCallback(
    (input: BookmarkInput): boolean => {
      const prev = storeRef.current;
      if (prev.bookmarks.length >= MAX_BOOKMARKS) {
        setPersistError(
          makeNotice(
            `收藏数量已达建议上限 ${MAX_BOOKMARKS} 条。请先整理或删除一些收藏再添加。`,
            'error',
          ),
        );
        return false;
      }
      const siblings = prev.bookmarks.filter(
        (bookmark) => bookmark.categoryId === input.categoryId && bookmark.favorite === false,
      );
      const nextOrder = siblings.reduce((max, item) => Math.max(max, item.order), -1) + 1;
      const next: Bookmark = {
        id: createId('bm'),
        name: input.name.trim(),
        url: normalizeUrl(input.url),
        description: input.description.trim(),
        categoryId: input.categoryId,
        favorite: false,
        order: nextOrder,
        visits: 0,
        lastVisitedAt: 0,
        createdAt: Date.now(),
        tags: normalizeTags(input.tags),
      };
      return commit({ ...prev, bookmarks: reindexBookmarks([...prev.bookmarks, next]) });
    },
    [commit],
  );

  const updateBookmark = useCallback(
    (id: string, input: BookmarkInput): boolean => {
      const prev = storeRef.current;
      return commit({
        ...prev,
        bookmarks: reindexBookmarks(
          prev.bookmarks.map((bookmark) =>
            bookmark.id === id
              ? {
                  ...bookmark,
                  name: input.name.trim(),
                  url: normalizeUrl(input.url),
                  description: input.description.trim(),
                  categoryId: input.categoryId,
                  tags: normalizeTags(input.tags),
                }
              : bookmark,
          ),
        ),
      });
    },
    [commit],
  );

  const deleteBookmark = useCallback(
    (id: string): boolean => {
      const prev = storeRef.current;
      return commit({
        ...prev,
        bookmarks: reindexBookmarks(prev.bookmarks.filter((bookmark) => bookmark.id !== id)),
      });
    },
    [commit],
  );

  const toggleFavorite = useCallback(
    (id: string): boolean => {
      const prev = storeRef.current;
      return commit({
        ...prev,
        bookmarks: reindexBookmarks(
          prev.bookmarks.map((bookmark) =>
            bookmark.id === id ? { ...bookmark, favorite: !bookmark.favorite } : bookmark,
          ),
        ),
      });
    },
    [commit],
  );

  /** 在同一分类、同一常用分组内上移（delta=-1）或下移（delta=1）。 */
  const moveBookmark = useCallback(
    (id: string, delta: -1 | 1): boolean => {
      const prev = storeRef.current;
      const target = prev.bookmarks.find((bookmark) => bookmark.id === id);
      if (!target) {
        return true;
      }
      const group = prev.bookmarks
        .filter((bookmark) => getGroupKey(bookmark) === getGroupKey(target))
        .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);

      const index = group.findIndex((bookmark) => bookmark.id === id);
      const swapIndex = index + delta;
      if (index < 0 || swapIndex < 0 || swapIndex >= group.length) {
        return true;
      }

      const reordered = [...group];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(swapIndex, 0, moved);
      const orderById = new Map(reordered.map((bookmark, i) => [bookmark.id, i]));

      return commit({
        ...prev,
        bookmarks: prev.bookmarks.map((bookmark) =>
          orderById.has(bookmark.id)
            ? { ...bookmark, order: orderById.get(bookmark.id) ?? bookmark.order }
            : bookmark,
        ),
      });
    },
    [commit],
  );

  /**
   * 记录一次访问：次数 +1 并更新时间戳。
   *
   * 只在内存里累加，延迟合并落盘（见 flushVisits）。这样 5000 条库下每次点击
   * 不再触发 1MB 的序列化与写盘，界面不会卡顿。
   */
  const recordVisit = useCallback(
    (id: string): void => {
      const pending = pendingVisitsRef.current;
      pending.set(id, (pending.get(id) ?? 0) + 1);
      scheduleFlush();
    },
    [scheduleFlush],
  );

  /**
   * 批量移动到指定分类。
   *
   * 导入上千条书签后只能逐条整理等于无法维护，因此这是大库用户的刚需。
   */
  const bulkMove = useCallback(
    (ids: string[], categoryId: string): boolean => {
      if (ids.length === 0) {
        return true;
      }
      const prev = storeRef.current;
      if (!prev.categories.some((category) => category.id === categoryId)) {
        return false;
      }
      const target = new Set(ids);
      // 先落盘待处理的访问计数，避免这次移动把它们覆盖掉。
      flushVisits();
      const current = storeRef.current;
      return commit({
        ...current,
        bookmarks: reindexBookmarks(
          current.bookmarks.map((bookmark) =>
            target.has(bookmark.id) ? { ...bookmark, categoryId } : bookmark,
          ),
        ),
      });
    },
    [commit, flushVisits],
  );

  /** 批量删除。 */
  const bulkDelete = useCallback(
    (ids: string[]): boolean => {
      if (ids.length === 0) {
        return true;
      }
      flushVisits();
      const current = storeRef.current;
      const target = new Set(ids);
      return commit({
        ...current,
        bookmarks: reindexBookmarks(
          current.bookmarks.filter((bookmark) => !target.has(bookmark.id)),
        ),
      });
    },
    [commit, flushVisits],
  );

  /** 批量设置常用标记。 */
  const bulkSetFavorite = useCallback(
    (ids: string[], favorite: boolean): boolean => {
      if (ids.length === 0) {
        return true;
      }
      flushVisits();
      const current = storeRef.current;
      const target = new Set(ids);
      return commit({
        ...current,
        bookmarks: reindexBookmarks(
          current.bookmarks.map((bookmark) =>
            target.has(bookmark.id) ? { ...bookmark, favorite } : bookmark,
          ),
        ),
      });
    },
    [commit, flushVisits],
  );

  /**
   * 新增分类。parentId 传入则为二级分类，否则为一级分类。
   * 重名检查只在同一父分类下比较：允许「AI 工具 / 写作」与「效率 / 写作」并存。
   */
  const addCategory = useCallback(
    (name: string, parentId: string | null = null): boolean => {
      const trimmed = name.trim();
      if (!trimmed) {
        return false;
      }
      const prev = storeRef.current;
      // 父分类必须真实存在且是一级分类，否则降级为一级分类（不制造孤儿或三级）。
      const resolvedParent =
        parentId && prev.categories.some((c) => c.id === parentId && c.parentId === null)
          ? parentId
          : null;
      if (
        prev.categories.some(
          (category) =>
            category.parentId === resolvedParent && isSameName(category.name, trimmed),
        )
      ) {
        return false;
      }
      // order 只在同层级内连续：二级分类从 0 开始排，不与一级分类抢序号。
      const siblings = prev.categories.filter((category) => category.parentId === resolvedParent);
      const maxOrder = siblings.reduce((max, item) => Math.max(max, item.order), -1);
      return commit({
        ...prev,
        categories: [
          ...prev.categories,
          { id: createId('cat'), name: trimmed, order: maxOrder + 1, parentId: resolvedParent },
        ],
      });
    },
    [commit],
  );

  const renameCategory = useCallback(
    (id: string, name: string): boolean => {
      const trimmed = name.trim();
      if (!trimmed || id === UNCATEGORIZED_ID) {
        return false;
      }
      const prev = storeRef.current;
      const target = prev.categories.find((category) => category.id === id);
      if (!target) {
        return false;
      }
      // 同层级内不允许重名；不同父分类下可以同名。
      if (
        prev.categories.some(
          (category) =>
            category.id !== id &&
            category.parentId === target.parentId &&
            isSameName(category.name, trimmed),
        )
      ) {
        return false;
      }
      return commit({
        ...prev,
        categories: prev.categories.map((category) =>
          category.id === id ? { ...category, name: trimmed } : category,
        ),
      });
    },
    [commit],
  );

  /**
   * 删除分类，其下收藏移入「未分类」。兜底分类本身不可删除。
   *
   * 删除一级分类时必须连同它的二级分类一起删除：否则子分类会变成指向
   * 不存在父级的孤儿，筛选栏会渲染出永远点不进去的条目。
   * order 重排按层级分别进行，保持同级内连续。
   */
  const deleteCategory = useCallback(
    (id: string): boolean => {
      if (id === UNCATEGORIZED_ID) {
        return false;
      }
      const prev = storeRef.current;
      const doomed = new Set<string>([id]);
      for (const category of prev.categories) {
        if (category.parentId === id) {
          doomed.add(category.id);
        }
      }

      // 同层级内重排 order，保持连续。
      const orderById = new Map<string, number>();
      const counters = new Map<string | null, number>();
      for (const category of prev.categories) {
        if (doomed.has(category.id)) {
          continue;
        }
        const key = category.parentId;
        const next = counters.get(key) ?? 0;
        orderById.set(category.id, next);
        counters.set(key, next + 1);
      }

      return commit({
        ...prev,
        categories: prev.categories
          .filter((category) => !doomed.has(category.id))
          .map((category) => ({ ...category, order: orderById.get(category.id) ?? category.order })),
        bookmarks: reindexBookmarks(
          prev.bookmarks.map((bookmark) =>
            doomed.has(bookmark.categoryId)
              ? { ...bookmark, categoryId: UNCATEGORIZED_ID }
              : bookmark,
          ),
        ),
      });
    },
    [commit],
  );

  const replaceStore = useCallback(
    (next: BookmarkStore): boolean => {
      flushVisits();
      return commit(next);
    },
    [commit, flushVisits],
  );

  const resetToSeed = useCallback((): boolean => {
    flushVisits();
    return commit(createSeedStore());
  }, [commit, flushVisits]);

  return {
    store,
    categories,
    rootCategories,
    childrenByParentId,
    bookmarks,
    categoryNameById,
    countByCategoryId,
    countByTag,
    tags,
    totalVisits,
    favoriteCount,
    moveBounds,
    /** 最近一次写入失败（或启动异常）信息，UI 据此提示用户。 */
    persistError,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    toggleFavorite,
    moveBookmark,
    recordVisit,
    bulkMove,
    bulkDelete,
    bulkSetFavorite,
    addCategory,
    renameCategory,
    deleteCategory,
    replaceStore,
    resetToSeed,
  };
}
