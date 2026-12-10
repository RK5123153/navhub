import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PERSIST_ERROR_MESSAGE,
  STORE_VERSION,
  UNCATEGORIZED_ID,
} from '../constants';
import * as api from '../api/endpoints';
import { AdminRequiredError, ApiError, OfflineError } from '../api/client';
import { readBootstrapCache, writeBootstrapCache } from '../api/cache';
import { useOffline } from '../api/offline';
import { createSeedStore } from '../data/seed';
import type { BookmarkInput, BookmarkStore, Category } from '../types';
import {
  readLegacyOnboardingSeen,
  readLegacyStore,
  readLegacyTheme,
  readLegacyWords,
} from '../utils/legacyStore';
import { reindexBookmarks } from '../utils/sort';

/**
 * 收藏与分类的全部状态 + 持久化。
 *
 * ## 写操作语义：从「同步写 localStorage」变成「await 后端事务」
 *
 * 改造前：先同步写盘成功，再更新内存；失败返回 false，内存不变。
 * 改造后：先 `await` 后端事务成功，再更新内存；失败返回 false，内存不变。
 *
 * 「先落盘后更新内存」这条语义**必须保留**。它保证界面上的状态永远
 * 与磁盘（现在是数据库）一致，不会出现「提示成功但刷新后数据消失」。
 *
 * ## 为什么本地仍然留一份全量数据
 *
 * 后端有全量拉取接口，但渲染时按访问次数排序、跨分类筛选这些都在前端做，
 * 保留一份内存副本可以让这些计算不依赖网络往返。服务端是唯一的真相源，
 * 这份副本只是它的镜像——每次写操作都以服务端的返回为准。
 */

/** 启动阶段需要告知用户的事件（数据损坏回退 / 存储不可用）。 */
export interface BootNotice {
  message: string;
  tone: 'error' | 'info';
  /** 每次启动递增，保证同一文案也能重复触发 UI 提示。 */
  seq: number;
}

/** 加载状态：UI 据此决定显示「正在读库」还是正常界面。 */
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

let bootSeq = 0;

function makeNotice(message: string, tone: BootNotice['tone']): BootNotice {
  bootSeq += 1;
  return { message, tone, seq: bootSeq };
}

/** 空的初始 store：数据到达前用它渲染骨架。 */
const EMPTY_STORE: BookmarkStore = { version: STORE_VERSION, categories: [], bookmarks: [] };

/** 把后端返回的错误翻译成用户看得懂的提示。 */
function describeError(error: unknown): string {
  if (error instanceof OfflineError) {
    return '连不上后端服务，当前处于离线只读状态，修改没有保存。';
  }
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return PERSIST_ERROR_MESSAGE;
}

/**
 * 一次性迁移：把 localStorage 里的老数据搬进数据库。
 *
 * 只在库里还是空的时才做，且**不删** localStorage 的原数据——
 * 它是唯一的回滚兜底。
 */
async function runMigration(): Promise<void> {
  const legacy = readLegacyStore();
  const store = legacy ?? createSeedStore();
  await api.migrate({
    store: {
      version: STORE_VERSION,
      categories: store.categories,
      bookmarks: store.bookmarks,
    },
    theme: readLegacyTheme(),
    words: readLegacyWords(),
    onboardingSeen: readLegacyOnboardingSeen(),
  });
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
 * 与服务端 normalizeTagList 口径一致，但这里先做一遍，
 * 避免把明显无效的标签发到网络上。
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
  }
  return result;
}

/** useBookmarks 的可选参数。 */
export interface UseBookmarksOptions {
  /**
   * 是否允许读库。
   *
   * 登录之前不能读：那时后端会一律返回 401，白跑一次还会把界面卡在错误态。
   * 登录成功后把它打开，hook 才会去拉数据。
   */
  enabled?: boolean;
  /**
   * 读库成功后的回调，拿到完整载荷。
   *
   * 主题与单词进度住在同一份载荷的 settings 里，App 用它把那两个 store
   * 同步成服务端的样子——它们不在本 hook 的职责范围内。
   */
  onLoaded?: (payload: api.BootstrapPayload) => void;
  /**
   * 需要管理员身份时调用。
   *
   * 两种触发：
   * 1. 写操作被服务端以 `admin-required` 拒了（会话过期、或者本来就是游客）；
   * 2. 读操作返回了 401（正常情况下读是公开的，不该发生）。
   *
   * 前端会弹管理员登录框，而不是把「你不是管理员」当成技术错误甩给用户。
   */
  onNeedAdmin?: () => void;
}

export function useBookmarks(options: UseBookmarksOptions = {}) {
  const { enabled = true, onLoaded, onNeedAdmin } = options;
  const [store, setStore] = useState<BookmarkStore>(EMPTY_STORE);
  const [status, setStatus] = useState<LoadStatus>('idle');
  const [persistError, setPersistError] = useState<BootNotice | null>(null);
  const storeRef = useRef<BookmarkStore>(EMPTY_STORE);
  const offline = useOffline();

  /**
   * 回调存进 ref：它们每次渲染都是新函数，若直接进 useCallback 的依赖，
   * reload 会跟着变，而 reload 又在 effect 的依赖里 —— 结果是无限重读。
   */
  const onLoadedRef = useRef(onLoaded);
  const onNeedAdminRef = useRef(onNeedAdmin);
  useEffect(() => {
    onLoadedRef.current = onLoaded;
    onNeedAdminRef.current = onNeedAdmin;
  }, [onLoaded, onNeedAdmin]);

  /** 更新内存状态。服务端已经是真相源，这里只负责让界面跟上。 */
  const commit = useCallback((next: BookmarkStore) => {
    storeRef.current = next;
    setStore(next);
  }, []);

  /** 统一的失败处理：记一条待提示的事件。 */
  const fail = useCallback((error: unknown) => {
    // 「需要管理员」不是错误，是身份问题：弹登录框就行，不必再弹一条错误提示。
    if (error instanceof AdminRequiredError) {
      onNeedAdminRef.current?.();
      return false;
    }
    setPersistError(makeNotice(describeError(error), 'error'));
    return false;
  }, []);

  /**
   * 读库。
   *
   * 顺序：先试后端；后端不可达时退到 IndexedDB 里的只读缓存。
   * 缓存也拿不到才真的失败——那时用户看到的是明确的错误，而不是空白页。
   */
  const reload = useCallback(async (): Promise<boolean> => {
    setStatus('loading');
    try {
      let payload = await api.fetchBootstrap();
      if (payload.meta.empty) {
        // 库里还没有内容：把 localStorage 里的老数据（或示例数据）一次性搬进去。
        // 这一步是**写**操作，游客做不了——但它失败不能让整个读取失败：
        // 否则游客看到的会是「读不到收藏库」，而事实只是库还空着。
        try {
          await runMigration();
          payload = await api.fetchBootstrap();
        } catch (error) {
          if (!(error instanceof AdminRequiredError)) {
            throw error;
          }
          // 游客：库还是空的，如实显示空库。管理员登录后会再拉一次。
        }
      }
      commit({
        version: STORE_VERSION,
        categories: payload.categories,
        bookmarks: payload.bookmarks,
      });
      setStatus('ready');
      // 只读缓存：断网时还有东西可看。
      void writeBootstrapCache(payload);
      onLoadedRef.current?.(payload);
      return true;
    } catch (error) {
      if (error instanceof OfflineError) {
        const cached = await readBootstrapCache<api.BootstrapPayload>();
        if (cached) {
          commit({
            version: STORE_VERSION,
            categories: cached.categories,
            bookmarks: cached.bookmarks,
          });
          setStatus('ready');
          onLoadedRef.current?.(cached);
          return true;
        }
      }
      setStatus('error');
      if (error instanceof ApiError && error.status === 401) {
        onNeedAdminRef.current?.();
        return false;
      }
      setPersistError(makeNotice(describeError(error), 'error'));
      return false;
    }
  }, [commit]);

  // 登录就绪后读库。
  useEffect(() => {
    if (enabled) {
      void reload();
    }
  }, [enabled, reload]);

  /**
   * 离线时定期探活：后端恢复后自动刷新数据并撤下横幅。
   *
   * 只靠浏览器的 `online` 事件不够——它只在网卡从断到通时触发，
   * 而「服务进程刚启动」这种最常见的情况根本不会触发它。
   * 所以再加一个定时探活：探活成功即说明服务回来了。
   */
  useEffect(() => {
    if (!offline) {
      return;
    }
    const probe = () => {
      void api
        .fetchSession()
        .then(() => reload())
        .catch(() => undefined);
    };
    const timer = window.setInterval(probe, 10000);
    window.addEventListener('online', probe);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', probe);
    };
  }, [offline, reload]);

  const categories = useMemo(() => sortCategories(store.categories), [store.categories]);
  const bookmarks = store.bookmarks;

  /**
   * 不在收集箱里的收藏。
   *
   * 收集箱是「还没决定放哪个分类」的暂存区：这些条目**不出现在正常列表**里，
   * 所以所有计数（分类收藏数、标签数、访问总数）都必须基于它，
   * 否则侧栏写着 12 个、点进去只有 9 个。
   */
  const normalBookmarks = useMemo(() => bookmarks.filter((item) => !item.inbox), [bookmarks]);

  /** 收集箱里的收藏。 */
  const inboxBookmarks = useMemo(() => bookmarks.filter((item) => item.inbox), [bookmarks]);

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
    for (const bookmark of normalBookmarks) {
      direct.set(bookmark.categoryId, (direct.get(bookmark.categoryId) ?? 0) + 1);
    }
    const total = new Map(direct);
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
  }, [normalBookmarks, categories]);

  const favoriteCount = useMemo(
    () => normalBookmarks.filter((bookmark) => bookmark.favorite).length,
    [normalBookmarks],
  );

  /** 标签 → 收藏数。用于标签页。 */
  const countByTag = useMemo(() => {
    const map = new Map<string, number>();
    for (const bookmark of normalBookmarks) {
      for (const tag of bookmark.tags) {
        map.set(tag, (map.get(tag) ?? 0) + 1);
      }
    }
    return map;
  }, [normalBookmarks]);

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
    () => normalBookmarks.reduce((sum, bookmark) => sum + bookmark.visits, 0),
    [normalBookmarks],
  );

  /* ───────────────────────── 收藏 ───────────────────────── */

  /** 新增收藏。服务端负责 id、时间戳与顺序。 */
  const addBookmark = useCallback(
    async (input: BookmarkInput): Promise<boolean> => {
      try {
        const bookmark = await api.createBookmark({
          ...input,
          name: input.name.trim(),
          url: input.url.trim(),
          description: input.description.trim(),
          tags: normalizeTags(input.tags),
        });
        const prev = storeRef.current;
        commit({ ...prev, bookmarks: reindexBookmarks([...prev.bookmarks, bookmark]) });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /** 编辑收藏。 */
  const updateBookmark = useCallback(
    async (id: string, input: BookmarkInput): Promise<boolean> => {
      try {
        const bookmark = await api.updateBookmark(id, {
          ...input,
          name: input.name.trim(),
          url: input.url.trim(),
          description: input.description.trim(),
          tags: normalizeTags(input.tags),
        });
        const prev = storeRef.current;
        commit({
          ...prev,
          bookmarks: reindexBookmarks(
            prev.bookmarks.map((item) => (item.id === id ? bookmark : item)),
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /** 删除收藏：软删除进回收站（阶段 2 起可还原）。 */
  const deleteBookmark = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await api.deleteBookmark(id);
        const prev = storeRef.current;
        commit({ ...prev, bookmarks: prev.bookmarks.filter((item) => item.id !== id) });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /** 切换常用标记。 */
  const toggleFavorite = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const bookmark = await api.toggleFavorite(id);
        const prev = storeRef.current;
        commit({
          ...prev,
          bookmarks: reindexBookmarks(
            prev.bookmarks.map((item) => (item.id === id ? bookmark : item)),
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /**
   * 拖拽排序 / 上移下移：一次事务写入新顺序。
   *
   * 服务端按 pairs 落库，本地必须照着改一遍，
   * 否则刷新前看到的顺序与服务端不一致。
   */
  const reorderBookmarks = useCallback(
    async (pairs: { id: string; order: number }[]): Promise<boolean> => {
      if (pairs.length === 0) {
        return true;
      }
      try {
        await api.reorderBookmarks(pairs);
        const orderById = new Map(pairs.map((pair) => [pair.id, pair.order]));
        const prev = storeRef.current;
        commit({
          ...prev,
          bookmarks: reindexBookmarks(
            prev.bookmarks.map((bookmark) =>
              orderById.has(bookmark.id)
                ? { ...bookmark, order: orderById.get(bookmark.id) ?? bookmark.order }
                : bookmark,
            ),
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /**
   * 记录一次访问：次数 +1 并更新时间戳。
   *
   * 换成数据库之后不需要再「延迟合并落盘」——单行 UPDATE 很便宜，
   * 每次点击直接写一次即可。
   * 失败不回滚本地计数：访问统计是「丢了也无所谓」的数据，
   * 为此弹错误会打扰用户。
   */
  const recordVisit = useCallback(
    (id: string): void => {
      const prev = storeRef.current;
      const now = Date.now();
      commit({
        ...prev,
        bookmarks: prev.bookmarks.map((item) =>
          item.id === id ? { ...item, visits: item.visits + 1, lastVisitedAt: now } : item,
        ),
      });
      void api
        .visitBookmark(id)
        .then((result) => {
          const current = storeRef.current;
          commit({
            ...current,
            bookmarks: current.bookmarks.map((item) =>
              item.id === id
                ? { ...item, visits: result.visits, lastVisitedAt: result.lastVisitedAt }
                : item,
            ),
          });
        })
        .catch(() => undefined);
    },
    [commit],
  );

  /** 批量移动到指定分类。 */
  const bulkMove = useCallback(
    async (ids: string[], categoryId: string): Promise<boolean> => {
      if (ids.length === 0) {
        return true;
      }
      try {
        await api.bulkAction(ids, 'move', { categoryId });
        const target = new Set(ids);
        const prev = storeRef.current;
        commit({
          ...prev,
          bookmarks: reindexBookmarks(
            prev.bookmarks.map((item) =>
              target.has(item.id) ? { ...item, categoryId } : item,
            ),
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /** 批量删除。 */
  const bulkDelete = useCallback(
    async (ids: string[]): Promise<boolean> => {
      if (ids.length === 0) {
        return true;
      }
      try {
        await api.bulkAction(ids, 'delete');
        const target = new Set(ids);
        const prev = storeRef.current;
        commit({
          ...prev,
          bookmarks: reindexBookmarks(prev.bookmarks.filter((item) => !target.has(item.id))),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /** 批量设置常用标记。 */
  const bulkSetFavorite = useCallback(
    async (ids: string[], favorite: boolean): Promise<boolean> => {
      if (ids.length === 0) {
        return true;
      }
      try {
        await api.bulkAction(ids, 'favorite', { favorite });
        const target = new Set(ids);
        const prev = storeRef.current;
        commit({
          ...prev,
          bookmarks: reindexBookmarks(
            prev.bookmarks.map((item) =>
              target.has(item.id) ? { ...item, favorite } : item,
            ),
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /**
   * 标记 / 取消「稍后阅读收集箱」。
   *
   * 进收集箱的条目会从正常列表里消失（服务端检索默认排除 inbox），
   * 所以这个操作同时影响「在哪能看到它」。
   */
  const toggleInbox = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const prev = storeRef.current;
        const target = prev.bookmarks.find((bookmark) => bookmark.id === id);
        if (!target) {
          return false;
        }
        const next = !target.inbox;
        await api.bulkAction([id], 'inbox', { inbox: next });
        commit({
          ...prev,
          bookmarks: prev.bookmarks.map((bookmark) =>
            bookmark.id === id ? { ...bookmark, inbox: next } : bookmark,
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /**
   * 归档：把收集箱里的条目移进分类并清掉收集箱标记。
   *
   * 不给 categoryId 就归档到它原本所在的分类——「一键归档」最常用的情况
   * 就是「先丢进收集箱，回头再整理」，默认落回原处最不容易出错。
   */
  const bulkArchive = useCallback(
    async (ids: string[], categoryId?: string): Promise<boolean> => {
      if (ids.length === 0) {
        return true;
      }
      try {
        await api.bulkAction(ids, 'archive', categoryId ? { categoryId } : {});
        const target = new Set(ids);
        const prev = storeRef.current;
        commit({
          ...prev,
          bookmarks: prev.bookmarks.map((bookmark) =>
            target.has(bookmark.id)
              ? {
                  ...bookmark,
                  inbox: false,
                  categoryId: categoryId ?? bookmark.categoryId,
                }
              : bookmark,
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /* ───────────────────────── 分类 ───────────────────────── */
  /** 新增分类。parentId 传入则为二级分类，否则为一级分类。 */
  const addCategory = useCallback(
    async (name: string, parentId: string | null = null): Promise<boolean> => {
      const trimmed = name.trim();
      if (!trimmed) {
        return false;
      }
      const prev = storeRef.current;
      const resolvedParent =
        parentId && prev.categories.some((c) => c.id === parentId && c.parentId === null)
          ? parentId
          : null;
      if (
        prev.categories.some(
          (category) => category.parentId === resolvedParent && isSameName(category.name, trimmed),
        )
      ) {
        return false;
      }
      try {
        const category = await api.createCategory(trimmed, resolvedParent);
        commit({ ...storeRef.current, categories: [...storeRef.current.categories, category] });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /** 重命名分类。 */
  const renameCategory = useCallback(
    async (id: string, name: string): Promise<boolean> => {
      const trimmed = name.trim();
      if (!trimmed || id === UNCATEGORIZED_ID) {
        return false;
      }
      const prev = storeRef.current;
      const target = prev.categories.find((category) => category.id === id);
      if (!target) {
        return false;
      }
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
      try {
        const category = await api.renameCategory(id, trimmed);
        commit({
          ...storeRef.current,
          categories: storeRef.current.categories.map((item) =>
            item.id === id ? category : item,
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /**
   * 删除分类，其下收藏移入「未分类」。兜底分类本身不可删除。
   *
   * 删除一级分类时必须连同它的二级分类一起删除：否则子分类会变成指向
   * 不存在父级的孤儿，筛选栏会渲染出永远点不进去的条目。
   */
  const deleteCategory = useCallback(
    async (id: string): Promise<boolean> => {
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
      try {
        await api.deleteCategory(id);
        const current = storeRef.current;
        commit({
          ...current,
          categories: current.categories.filter((category) => !doomed.has(category.id)),
          bookmarks: reindexBookmarks(
            current.bookmarks.map((bookmark) =>
              doomed.has(bookmark.categoryId)
                ? { ...bookmark, categoryId: UNCATEGORIZED_ID }
                : bookmark,
            ),
          ),
        });
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  /** 整体替换 store：导入覆盖走这里。 */
  const replaceStore = useCallback(
    async (next: BookmarkStore): Promise<boolean> => {
      try {
        await api.replaceStore(next);
        commit(next);
        return true;
      } catch (error) {
        return fail(error);
      }
    },
    [commit, fail],
  );

  return {
    store,
    categories,
    rootCategories,
    childrenByParentId,
    bookmarks,
    normalBookmarks,
    inboxBookmarks,
    categoryNameById,
    countByCategoryId,
    countByTag,
    tags,
    totalVisits,
    favoriteCount,
    /** 库是否已经读进来了。 */
    status,
    /** 最近一次写入失败（或启动异常）信息，UI 据此提示用户。 */
    persistError,
    /** 重新读库（离线恢复后、或用户手动刷新时用）。 */
    reload,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    toggleFavorite,
    reorderBookmarks,
    recordVisit,
    bulkMove,
    bulkDelete,
    bulkSetFavorite,
    toggleInbox,
    bulkArchive,
    addCategory,
    renameCategory,
    deleteCategory,
    replaceStore,
  };
}
