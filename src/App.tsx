import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FAVORITES_SECTION_ID, SEARCH_DEBOUNCE_MS, SECTION_PAGE_SIZE } from './constants';
import * as api from './api/endpoints';
import { useOffline } from './api/offline';
import { describeLinkStatus } from '../shared/constants.mjs';
import { BookmarkForm } from './components/BookmarkForm';
import { CategoryManager } from './components/CategoryManager';
import { CommandPalette } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ExplorePage } from './components/ExplorePage';
import {
  FirstRunGuide,
  hasSeenOnboarding,
  markOnboardingSeen,
  setOnboardingSeen,
} from './components/FirstRunGuide';
import { HomeHero } from './components/HomeHero';
import { HomeSections } from './components/HomeSections';
import {
  DEFAULT_HOME_MODULES,
  normalizeHomeModules,
  type HomeModuleConfig,
} from './components/homeModules';
import { ImportExport } from './components/ImportExport';
import { OfflineBanner } from './components/OfflineBanner';
import { RankPage } from './components/RankPage';
import { SettingsPage } from './components/SettingsPage';
import { ShortcutSheet } from './components/ShortcutSheet';
import { TagsPage } from './components/TagsPage';
import { Toast } from './components/Toast';
import { TopNav } from './components/TopNav';
import { useRoute } from './router/useRoute';
import { useAdmin } from './store/useAdmin';
import { useBookmarks } from './store/useBookmarks';
import { useMasteredWords } from './store/useMasteredWords';
import { useTheme } from './store/useTheme';
import type {
  Bookmark,
  BookmarkInput,
  BookmarkStore,
  RouteName,
  SnapshotMeta,
  SnapshotReason,
  SortMode,
  ToastItem,
} from './types';
import { createId } from './utils/id';
import { isPristineSeedStore } from './utils/seed';

const TOAST_TIMEOUT_MS = 3200;
const MAX_VISIBLE_TOASTS = 3;

export default function App() {
  /**
   * 身份：游客 / 管理员。
   *
   * 读是公开的，所以**没有**「未登录 → 整页登录框」这种状态：
   * 游客照样进应用，只是写操作会被闸门拦下并弹管理员登录框。
   */
  const { isAdmin, status: adminStatus, requireAdmin, openLogin } = useAdmin();
  const offline = useOffline();

  const { theme, toggleTheme, applyTheme, syncTheme } = useTheme();
  const { replaceMastered, syncMastered, persistError: wordsPersistError } = useMasteredWords();
  const { route, navigate, patch } = useRoute();

  /**
   * 读库成功后要把主题与单词进度同步成服务端的样子——
   * 它们住在同一份载荷的 settings 里，但由各自的 store 管。
   */
  const handleLoaded = useCallback(
    (payload: api.BootstrapPayload) => {
      syncTheme(payload.settings.theme);
      syncMastered(payload.settings.words ?? [], payload.settings.wordsReview ?? {});
      setMeta(payload.meta);
      setTrashCount(payload.meta.trashCount ?? 0);
      setHomeModules(normalizeHomeModules(payload.settings.homeModules));
    },
    [syncTheme, syncMastered],
  );

  const {
    store,
    categories,
    rootCategories,
    childrenByParentId,
    bookmarks,
    normalBookmarks,
    inboxBookmarks,
    countByCategoryId,
    countByTag,
    tags,
    totalVisits,
    favoriteCount,
    persistError,
    status,
    reload,
    reorderBookmarks,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    toggleFavorite,
    recordVisit,
    bulkMove,
    bulkDelete,
    bulkSetFavorite,
    bulkArchive,
    addCategory,
    renameCategory,
    deleteCategory,
    replaceStore,
  } = useBookmarks({
    // 读是公开的：确认完身份就去拉数据，游客也能读。
    enabled: adminStatus === 'ready',
    onLoaded: handleLoaded,
    // 会话在写操作的中途失效（服务重启、cookie 过期）：
    // 弹登录框让用户重新登录，而不是甩一个技术错误。
    onNeedAdmin: openLogin,
  });

  /**
   * 刚拿到管理员身份时重新读一次库。
   *
   * 为什么需要：空库时第一次访问通常是**游客**，而把示例数据搬进库里
   * 是写操作，游客做不了——游客看到的是空库。管理员登录之后必须再拉一次，
   * 才能看到搬进去的数据。
   */
  const wasAdminRef = useRef(isAdmin);
  useEffect(() => {
    const was = wasAdminRef.current;
    wasAdminRef.current = isAdmin;
    if (isAdmin && !was) {
      void reload();
    }
  }, [isAdmin, reload]);

  const [query, setQuery] = useState(route.query);
  const [debouncedQuery, setDebouncedQuery] = useState(route.query);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editing, setEditing] = useState<Bookmark | null>(null);
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);
  const [isImportExportOpen, setIsImportExportOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Bookmark | null>(null);
  const [pendingRollback, setPendingRollback] = useState<SnapshotMeta | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  /** 库的信息：文件大小等，由服务端给出。 */
  const [meta, setMeta] = useState<api.BootstrapPayload['meta'] | null>(null);
  /** 命令面板是否打开。 */
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  /** 首页模块配置（顺序 + 开关）。 */
  const [homeModules, setHomeModules] = useState<HomeModuleConfig[]>(DEFAULT_HOME_MODULES);
  /** 快捷键速查表是否打开。 */
  const [isShortcutOpen, setIsShortcutOpen] = useState(false);
  /**
   * 备份恢复带回了「已看过引导」时置为 true。
   */
  const [onboardingRestored, setOnboardingRestored] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const isAnyModalOpen =
    isFormOpen ||
    isCategoryManagerOpen ||
    isImportExportOpen ||
    isPaletteOpen ||
    isShortcutOpen ||
    pendingDelete !== null ||
    pendingRollback !== null;

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = createId('toast');
    setToasts((prev) => [...prev.slice(-(MAX_VISIBLE_TOASTS - 1)), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, TOAST_TIMEOUT_MS);
  }, []);

  /* ───────────────────────── 写操作闸门 ───────────────────────── */

  /**
   * 所有会改动数据的操作都从这里过。
   *
   * 游客点写按钮 → 弹管理员登录框 → 登录成功后**直接继续执行原操作**，
   * 不用再点一次。
   *
   * 返回值是操作本身的返回值；游客被拦下时返回 `undefined`
   * （调用方据此知道「没执行」）。
   */
  const guard = useCallback(
    async <T,>(action: () => T | Promise<T>): Promise<T | undefined> => {
      if (!(await requireAdmin())) {
        return undefined;
      }
      return await action();
    },
    [requireAdmin],
  );

  /**
   * store 提供的写操作，逐个包一层闸门。
   *
   * 为什么不把权限判断放进 store：store 是「数据层」，它不知道界面上
   * 有没有一个登录框可以弹。闸门属于「交互层」——游客点了要能**就地**
   * 登录并继续，而不是收到一句冷冰冰的 401。
   */
  const guardedBulkMove = useCallback(
    async (ids: string[], categoryId: string) =>
      (await guard(() => bulkMove(ids, categoryId))) ?? false,
    [guard, bulkMove],
  );

  const guardedBulkSetFavorite = useCallback(
    async (ids: string[], favorite: boolean) =>
      (await guard(() => bulkSetFavorite(ids, favorite))) ?? false,
    [guard, bulkSetFavorite],
  );

  const guardedReorderBookmarks = useCallback(
    async (pairs: { id: string; order: number }[]) =>
      (await guard(() => reorderBookmarks(pairs))) ?? false,
    [guard, reorderBookmarks],
  );

  const guardedAddCategory = useCallback(
    async (name: string) => (await guard(() => addCategory(name, null))) ?? false,
    [guard, addCategory],
  );

  const guardedRenameCategory = useCallback(
    async (id: string, name: string) => (await guard(() => renameCategory(id, name))) ?? false,
    [guard, renameCategory],
  );

  const guardedDeleteCategory = useCallback(
    async (id: string) => (await guard(() => deleteCategory(id))) ?? false,
    [guard, deleteCategory],
  );

  const guardedReplaceStore = useCallback(
    async (next: BookmarkStore) => (await guard(() => replaceStore(next))) ?? false,
    [guard, replaceStore],
  );

  /* ───────────────────────── 快照 ───────────────────────── */
  const refreshSnapshots = useCallback(async () => {
    try {
      setSnapshots(await api.listSnapshots());
    } catch {
      // 离线时拿不到列表：保持旧列表，不清空（清空会让用户以为快照没了）。
    }
  }, []);

  useEffect(() => {
    if (adminStatus === 'ready') {
      void refreshSnapshots();
    }
  }, [adminStatus, refreshSnapshots]);

  /**
   * 存一份快照。存不成不阻塞操作，但会如实告知用户。
   *
   * 这一层**不做权限判断**：它是更外层写操作的内部步骤，
   * 闸门加在这里会让「删收藏」在游客态下先存快照再被拦下。
   */
  const handleCreateSnapshot = useCallback(
    async (reason: SnapshotReason): Promise<SnapshotMeta | null> => {
      try {
        const snapshot = await api.createSnapshot(reason);
        await refreshSnapshots();
        return snapshot;
      } catch {
        return null;
      }
    },
    [refreshSnapshots],
  );

  /**
   * 给「导入导出」弹窗用的快照入口。
   *
   * 导入前的那份快照必须**先存成再导入**，所以闸门要加在快照这一步：
   * 游客点了导入 → 弹登录框 → 登录成功 → 快照存好 → 导入照常进行。
   * 反过来（只给导入本身加闸门）的话，快照会在游客态下静默失败，
   * 导入却没有回滚兜底。
   */
  const handleGuardedCreateSnapshot = useCallback(
    async (reason: SnapshotReason) =>
      (await guard(() => handleCreateSnapshot(reason))) ?? null,
    [guard, handleCreateSnapshot],
  );

  const handleCreateManualSnapshot = useCallback(async () => {
    await guard(async () => {
      const meta = await handleCreateSnapshot('manual');
      notify(
        meta ? '已保存快照' : '保存快照失败：连不上后端服务。',
        meta ? 'success' : 'error',
      );
    });
  }, [guard, handleCreateSnapshot, notify]);

  const handleDeleteSnapshot = useCallback(
    async (id: string) => {
      await guard(async () => {
        try {
          await api.deleteSnapshot(id);
          await refreshSnapshots();
          notify('已删除快照', 'info');
        } catch (error) {
          notify(error instanceof Error ? error.message : '删除快照失败', 'error');
        }
      });
    },
    [guard, refreshSnapshots, notify],
  );

  /** 回滚前自己也要先存一份：防止回滚错了反而丢掉当前状态。 */
  const handleConfirmRollback = useCallback(async () => {
    if (!pendingRollback) {
      return;
    }
    await guard(async () => {
      await handleCreateSnapshot('before-import');
      try {
        await api.rollbackSnapshot(pendingRollback.id);
        await reload();
        setPendingRollback(null);
        notify(
          `已回滚到 ${new Date(pendingRollback.createdAt).toLocaleString('zh-CN')} 的状态`,
          'success',
        );
      } catch (error) {
        notify(error instanceof Error ? error.message : '回滚失败', 'error');
      }
    });
  }, [guard, pendingRollback, handleCreateSnapshot, notify, reload]);

  /**
   * 从备份恢复：写回 store，并按备份里的字段恢复主题与单词进度。
   *
   * 备份覆盖全部数据资产，因此恢复也必须覆盖全部——只恢复 store 的话，
   * 用户导出的「完整备份」在恢复时只生效一半，会以为备份功能有缺陷。
   */
  const handleRestoreBackup = useCallback(
    async (
      next: BookmarkStore,
      theme: 'light' | 'dark' | null,
      words: string[] | null,
      onboardingSeen: boolean | null,
    ): Promise<boolean> => {
      const done = await guard(async () => {
        if (!(await replaceStore(next))) {
          return false;
        }
        // 备份里缺失的字段保持当前值不变：否则导入一份只含 store 的文件
        // 会把用户的主题与单词进度清空。
        if (theme !== null) {
          applyTheme(theme);
        }
        if (words !== null) {
          await replaceMastered(words);
        }
        // 「已看过引导」也是用户偏好：恢复它，否则换设备后会被重新塞一遍新手引导。
        if (onboardingSeen !== null) {
          setOnboardingSeen(onboardingSeen);
          setOnboardingRestored(onboardingSeen);
        }
        return true;
      });
      return done ?? false;
    },
    [guard, replaceStore, applyTheme, replaceMastered],
  );

  /** 首页模块的开关与顺序：存服务端，换设备也在。 */
  const handleHomeModulesChange = useCallback(
    async (next: HomeModuleConfig[]) => {
      await guard(async () => {
        const normalized = normalizeHomeModules(next);
        setHomeModules(normalized);
        try {
          await api.saveSettings({ homeModules: normalized });
        } catch (error) {
          notify(error instanceof Error ? error.message : '首页模块设置没能保存', 'error');
        }
      });
    },
    [guard, notify],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // 落盘失败 / 本地数据损坏等持久层事件统一在这里提示，覆盖所有写操作路径。
  // 用 seq 去重：StrictMode 下 effect 会跑两次，否则同一条错误会弹两个 toast。
  const notifiedSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (persistError && notifiedSeqRef.current !== persistError.seq) {
      notifiedSeqRef.current = persistError.seq;
      notify(persistError.message, persistError.tone);
    }
  }, [persistError, notify]);

  // 单词进度的落盘失败同样必须提示：它是长期积累的资产，不是「丢了也无所谓」的统计。
  const notifiedWordsSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (wordsPersistError && notifiedWordsSeqRef.current !== wordsPersistError.seq) {
      notifiedWordsSeqRef.current = wordsPersistError.seq;
      notify(wordsPersistError.message, wordsPersistError.tone);
    }
  }, [wordsPersistError, notify]);

  /**
   * 侧栏「已收藏」筛选项是否生效。
   */
  const isFavoritesActive = route.category === FAVORITES_SECTION_ID;

  /**
   * 当前生效的一级分类 id。
   */
  const activeRootId = useMemo(() => {
    if (isFavoritesActive) {
      return '';
    }
    if (route.category && rootCategories.some((category) => category.id === route.category)) {
      return route.category;
    }
    return rootCategories[0]?.id ?? '';
  }, [route.category, rootCategories, isFavoritesActive]);

  /** 当前生效的二级分类 id：必须属于当前一级分类，否则视为未选。 */
  const activeSubId = useMemo(() => {
    if (!route.sub || isFavoritesActive) {
      return '';
    }
    const siblings = childrenByParentId.get(activeRootId) ?? [];
    return siblings.some((category) => category.id === route.sub) ? route.sub : '';
  }, [route.sub, activeRootId, childrenByParentId, isFavoritesActive]);

  // 路由里的 q 变化时同步到本地输入框（例如从首页回车跳转到探索页）。
  useEffect(() => {
    if (route.query !== query && route.name === 'explore') {
      setQuery(route.query);
    }
    // 只在路由 query 变化时同步，避免打断用户正在输入的内容。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.query, route.name]);

  // 搜索防抖：输入框立刻回显，过滤延后执行，避免每敲一个字符都全量重算。
  useEffect(() => {
    if (query === '') {
      setDebouncedQuery('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 全局快捷键：/ 或 Ctrl/Cmd+K 打开命令面板；? 打开速查表；Esc 清空搜索。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isAnyModalOpen) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const isEditable =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsPaletteOpen(true);
        return;
      }
      if (event.key === '/' && !isEditable) {
        event.preventDefault();
        setIsPaletteOpen(true);
        return;
      }
      if (event.key === '?' && !isEditable) {
        event.preventDefault();
        setIsShortcutOpen(true);
        return;
      }
      if (event.key === 'Escape' && query) {
        setQuery('');
        if (route.name === 'explore') {
          patch({ query: '' });
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAnyModalOpen, query, route.name, patch]);

  const normalizedQuery = debouncedQuery.trim().toLowerCase();

  /* ───────────────────────── 探索页：服务端检索 ───────────────────────── */

  /**
   * 探索页的结果来自**服务端**（FTS5 + 组合筛选 + 分页），
   * 不再是前端拿全量数据自己过滤。
   *
   * 这么做有两个理由：
   * ① 全文检索要走 FTS5 索引（含备注、标签、分类名），前端过滤做不到；
   * ② 结果集可以分页——几千条收藏不必每次都塞进 DOM。
   */
  const [exploreResult, setExploreResult] = useState<{ items: Bookmark[]; total: number }>({
    items: [],
    total: 0,
  });
  const [exploreOffset, setExploreOffset] = useState(0);
  /** 按标签筛选：与关键词叠加，不是二选一。 */
  const [tagFilter, setTagFilter] = useState('');
  /** 是否正在看「稍后阅读收集箱」。 */
  const [inboxFilter, setInboxFilter] = useState(false);
  /** 是否正在看回收站。 */
  const [trashFilter, setTrashFilter] = useState(false);
  /** 回收站里的条数：随删除 / 还原增减。 */
  const [trashCount, setTrashCount] = useState(0);
  /** 链接检测进行中。 */
  const [isChecking, setIsChecking] = useState(false);
  /**
   * 疑似失效的收藏 id。
   *
   * 直接从库里读（而不是只记本次检测的结果），这样刷新页面之后
   * 「移除疑似失效」的入口依然在——用户不必每次都重跑一遍检测。
   */
  const brokenIds = useMemo(
    () =>
      bookmarks
        .filter((bookmark) => describeLinkStatus(bookmark.linkStatus).tone === 'broken')
        .map((bookmark) => bookmark.id),
    [bookmarks],
  );
  /**
   * 检索结果的刷新令牌。
   *
   * 探索页渲染的是**服务端返回的结果**，所以拖拽排序写完库之后，
   * 必须让检索重新跑一次，界面上的顺序才会跟上。
   * 光更新 store 里的内存副本是没用的——那一屏根本不是从 store 渲染的。
   */
  const [searchRefresh, setSearchRefresh] = useState(0);

  /** 把当前界面上的筛选条件翻译成服务端查询参数。 */
  const buildExploreParams = useCallback((): api.SearchParams => {
    const params: api.SearchParams = { q: normalizedQuery, sort: route.sort };
    if (trashFilter) {
      // 回收站是独立视图：只列已删除的条目。
      params.trash = '1';
    } else if (inboxFilter) {
      // 收集箱是独立视图：分类与常用筛选在这里不生效。
      params.inbox = '1';
    } else if (isFavoritesActive) {
      params.favorite = '1';
    } else if (activeSubId) {
      params.category = activeSubId;
    } else if (activeRootId) {
      // 一级分类视图包含它下面的二级分类：id 列表一次传过去。
      const ids = [
        activeRootId,
        ...(childrenByParentId.get(activeRootId) ?? []).map((category) => category.id),
      ];
      params.category = ids.join(',');
    }
    if (tagFilter) {
      params.tag = tagFilter;
    }
    return params;
  }, [
    normalizedQuery,
    route.sort,
    trashFilter,
    inboxFilter,
    isFavoritesActive,
    activeSubId,
    activeRootId,
    childrenByParentId,
    tagFilter,
  ]);

  // 筛选条件变了就重新取第一页。
  useEffect(() => {
    if (adminStatus !== 'ready' || route.name !== 'explore') {
      return;
    }
    let cancelled = false;
    void api
      .search({ ...buildExploreParams(), limit: SECTION_PAGE_SIZE, offset: 0 })
      .then((result) => {
        if (cancelled) {
          return;
        }
        setExploreResult(result);
        setExploreOffset(result.items.length);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          notify(error instanceof Error ? error.message : '检索失败', 'error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [adminStatus, route.name, buildExploreParams, notify, searchRefresh]);

  /** 「加载更多」：再取一页接在后面。 */
  const handleLoadMore = useCallback(async () => {
    try {
      const result = await api.search({
        ...buildExploreParams(),
        limit: SECTION_PAGE_SIZE,
        offset: exploreOffset,
      });
      setExploreResult((prev) => ({
        items: [...prev.items, ...result.items],
        total: result.total,
      }));
      setExploreOffset((prev) => prev + result.items.length);
    } catch (error) {
      notify(error instanceof Error ? error.message : '加载更多失败', 'error');
    }
  }, [buildExploreParams, exploreOffset, notify]);

  const exploredBookmarks = exploreResult.items;

  /** 归档一条收集箱里的收藏：移进分类并清掉收集箱标记。 */
  const handleArchive = useCallback(
    async (id: string) => {
      await guard(async () => {
        if (await bulkArchive([id])) {
          notify('已归档到分类', 'success');
          setSearchRefresh((n) => n + 1);
        }
      });
    },
    [guard, bulkArchive, notify],
  );

  /** 批量归档。 */
  const handleBulkArchive = useCallback(
    async (ids: string[], categoryId?: string) => {
      await guard(async () => {
        if (await bulkArchive(ids, categoryId)) {
          notify(`已归档 ${ids.length} 个收藏`, 'success');
          setSearchRefresh((n) => n + 1);
        }
      });
    },
    [guard, bulkArchive, notify],
  );

  /**
   * 批量移除疑似失效的收藏。
   *
   * 先存一份快照：这些链接可能只是**暂时**打不开（内网、限流、证书过期），
   * 删错了要能找回来。
   */
  const handleRemoveBroken = useCallback(async () => {
    if (brokenIds.length === 0) {
      return;
    }
    await guard(async () => {
      await handleCreateSnapshot('before-bulk-delete');
      if (await bulkDelete(brokenIds)) {
        notify(`已移除 ${brokenIds.length} 个疑似失效的收藏`, 'info');
        setTrashCount((n) => n + brokenIds.length);
        setSearchRefresh((n) => n + 1);
      }
    });
  }, [guard, brokenIds, handleCreateSnapshot, bulkDelete, notify]);

  /** 从回收站还原。 */
  const handleRestore = useCallback(
    async (id: string) => {
      await guard(async () => {
        try {
          await api.restoreBookmark(id);
          setTrashCount((n) => Math.max(0, n - 1));
          notify('已还原', 'success');
          setSearchRefresh((n) => n + 1);
        } catch (error) {
          notify(error instanceof Error ? error.message : '还原失败', 'error');
        }
      });
    },
    [guard, notify],
  );

  /** 彻底删除：不可还原。 */
  const handlePurge = useCallback(
    async (id: string) => {
      await guard(async () => {
        try {
          await api.purgeBookmark(id);
          setTrashCount((n) => Math.max(0, n - 1));
          notify('已彻底删除', 'info');
          setSearchRefresh((n) => n + 1);
        } catch (error) {
          notify(error instanceof Error ? error.message : '删除失败', 'error');
        }
      });
    },
    [guard, notify],
  );

  /**
   * 手动检测当前分类里的链接。
   *
   * 探测由**服务端**发起：浏览器直连目标站点会被 CORS 挡住（拿不到状态码），
   * 而且会把用户的访问足迹暴露给每个被检测的站点。
   */
  const handleCheckLinks = useCallback(async () => {
    await guard(async () => {
      setIsChecking(true);
      try {
        const categoryIds = new Set<string>([
          activeRootId,
          ...(childrenByParentId.get(activeRootId) ?? []).map((category) => category.id),
        ]);
        const ids = bookmarks
          .filter((bookmark) => {
            if (bookmark.inbox) {
              return false;
            }
            if (isFavoritesActive) {
              return bookmark.favorite;
            }
            if (activeSubId) {
              return bookmark.categoryId === activeSubId;
            }
            return activeRootId ? categoryIds.has(bookmark.categoryId) : true;
          })
          .map((bookmark) => bookmark.id);
        if (ids.length === 0) {
          notify('当前分类里没有可检测的链接。', 'info');
          return;
        }
        const results = await api.checkLinks(ids);
        const broken = results.filter((item) => describeLinkStatus(item.status).tone === 'broken');
        notify(
          broken.length === 0
            ? `检测完成：${results.length} 个链接都正常。`
            : `检测完成：${results.length} 个里有 ${broken.length} 个疑似失效。`,
          broken.length === 0 ? 'success' : 'info',
        );
        setSearchRefresh((n) => n + 1);
      } catch (error) {
        notify(error instanceof Error ? error.message : '检测失败', 'error');
      } finally {
        setIsChecking(false);
      }
    });
  }, [
    guard,
    bookmarks,
    activeRootId,
    activeSubId,
    childrenByParentId,
    isFavoritesActive,
    notify,
  ]);

  const handleNavigate = useCallback(
    (name: RouteName) => {
      navigate({ name, query: name === 'explore' ? query : '' });
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [navigate, query],
  );

  const handleQueryChange = useCallback(
    (value: string) => {
      setQuery(value);
      if (route.name === 'explore') {
        patch({ query: value });
      }
    },
    [route.name, patch],
  );

  /** 首页搜索框回车：带着关键词跳到探索页。 */
  const handleSubmitSearch = useCallback(() => {
    navigate({ name: 'explore', query, category: '', sub: '' });
  }, [navigate, query]);

  const handleSelectTag = useCallback(
    (tag: string) => {
      // 标签是跨分类的聚合视图：跳到探索页后用搜索匹配该标签。
      navigate({ name: 'explore', query: tag, category: '', sub: '' });
      setQuery(tag);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [navigate],
  );

  const handleSortChange = useCallback((mode: SortMode) => patch({ sort: mode }), [patch]);

  /** 选中侧栏「已收藏」：用伪分类 id 写进 URL，刷新后保持。 */
  const handleSelectFavorites = useCallback(
    () => patch({ category: FAVORITES_SECTION_ID, sub: '' }),
    [patch],
  );

  const openCreateForm = useCallback(() => {
    void guard(() => {
      setEditing(null);
      setIsFormOpen(true);
    });
  }, [guard]);

  const handleRequestDelete = useCallback(
    (bookmark: Bookmark) => {
      void guard(() => {
        setPendingDelete(bookmark);
      });
    },
    [guard],
  );

  const handleToggleFavorite = useCallback(
    (bookmark: Bookmark) => {
      void guard(async () => {
        // 失败时 persistError 会统一弹错误提示，这里不需要额外处理。
        await toggleFavorite(bookmark.id);
      });
    },
    [guard, toggleFavorite],
  );

  /** 返回 false 表示保存失败，表单据此保持打开。 */
  const handleFormSubmit = useCallback(
    async (input: BookmarkInput): Promise<boolean> => {
      const saved = editing
        ? await updateBookmark(editing.id, input)
        : await addBookmark(input);
      if (!saved) {
        return false;
      }
      notify(editing ? `已更新「${input.name}」` : `已添加「${input.name}」`, 'success');
      setEditing(null);
      return true;
    },
    [addBookmark, editing, notify, updateBookmark],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!pendingDelete) {
      return;
    }
    await guard(async () => {
      if (await deleteBookmark(pendingDelete.id)) {
        notify(`已删除「${pendingDelete.name}」`, 'info');
        setTrashCount((n) => n + 1);
        setPendingDelete(null);
      }
      // 失败时保留确认弹窗，persistError 提示会说明原因。
    });
  }, [guard, deleteBookmark, notify, pendingDelete]);

  /** 批量删除：破坏性操作，先存快照再执行。 */
  const handleBulkDelete = useCallback(
    async (ids: string[]) => {
      await guard(async () => {
        await handleCreateSnapshot('before-bulk-delete');
        if (await bulkDelete(ids)) {
          notify(`已删除 ${ids.length} 个收藏`, 'info');
          setTrashCount((n) => n + ids.length);
          setSearchRefresh((n) => n + 1);
        }
      });
    },
    [guard, handleCreateSnapshot, bulkDelete, notify],
  );

  const isPristineSeed = useMemo(() => isPristineSeedStore(store), [store]);

  // 首次使用引导：示例数据还在、且用户没看过引导时显示。
  const [showOnboarding, setShowOnboarding] = useState(
    () => !hasSeenOnboarding() && isPristineSeedStore(store),
  );

  useEffect(() => {
    if (!isPristineSeed || onboardingRestored) {
      setShowOnboarding(false);
    }
  }, [isPristineSeed, onboardingRestored]);

  const handleDismissOnboarding = useCallback(() => {
    markOnboardingSeen();
    setShowOnboarding(false);
  }, []);

  /**
   * 记录一次访问。
   *
   * **游客不记**：访问计数是统计噪声，游客的浏览不该污染管理员的统计。
   * 而且点开链接是浏览的核心体验——不能因为要计数就把人拦在登录框前。
   * 链接照常打开新标签页，只是不计数。
   */
  const handleVisit = useCallback(
    (id: string) => {
      if (!isAdmin) {
        return;
      }
      recordVisit(id);
    },
    [isAdmin, recordVisit],
  );

  const cardHandlers = {
    onToggleFavorite: handleToggleFavorite,
    onDelete: handleRequestDelete,
    onVisit: handleVisit,
  };

  /* ───────────────────────── 渲染 ───────────────────────── */

  if (adminStatus === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page">
        <p className="font-mono text-sm text-ink-secondary">正在连接后端服务…</p>
      </div>
    );
  }

  if (status === 'loading' || status === 'idle') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page">
        <p className="font-mono text-sm text-ink-secondary">正在读取收藏库…</p>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-page px-4">
        <p className="text-lg font-extrabold">读不到收藏库</p>
        <p className="max-w-md text-center text-sm text-ink-secondary">
          {persistError?.message ?? '后端服务没有响应。'}
        </p>
        <button
          type="button"
          className="stamp-btn stamp-btn-primary"
          onClick={() => void reload()}
        >
          重试
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-page text-ink">
      {offline && <OfflineBanner />}

      <TopNav
        activeRoute={route.name}
        onNavigate={handleNavigate}
        theme={theme}
        onToggleTheme={toggleTheme}
        isAdmin={isAdmin}
        onAdminClick={openLogin}
      />

      {route.name === 'home' && (
        <>
          {showOnboarding && (
            <div className="px-3 pt-4 md:px-5">
              <FirstRunGuide
                isPristineSeed={isPristineSeed}
                isEmpty={meta?.empty ?? false}
                bookmarkCount={bookmarks.length}
                onDismiss={handleDismissOnboarding}
              />
            </div>
          )}
          <HomeHero
            query={query}
            onQueryChange={handleQueryChange}
            onSubmitSearch={handleSubmitSearch}
            searchInputRef={searchInputRef}
            totalCount={bookmarks.length}
            totalVisits={totalVisits}
            categoryCount={rootCategories.length}
            tagCount={tags.length}
          />
          <HomeSections modules={homeModules} />
        </>
      )}

      {route.name === 'explore' && (
        <ExplorePage
          bookmarks={exploredBookmarks}
          filteredTotal={exploreResult.total}
          rootCategories={rootCategories}
          childrenByParentId={childrenByParentId}
          countByCategoryId={countByCategoryId}
          activeRootId={activeRootId}
          activeSubId={activeSubId}
          isFavoritesActive={isFavoritesActive}
          favoriteCount={favoriteCount}
          sortMode={route.sort}
          query={query}
          onQueryChange={handleQueryChange}
          onSelectRoot={(id) => patch({ category: id, sub: '' })}
          onSelectSub={(id) => patch({ sub: id })}
          onSelectFavorites={handleSelectFavorites}
          onSortChange={handleSortChange}
          onToggleFavorite={handleToggleFavorite}
          onDelete={handleRequestDelete}
          onVisit={handleVisit}
          onAddBookmark={openCreateForm}
          categories={categories}
          onBulkMove={guardedBulkMove}
          onBulkDelete={handleBulkDelete}
          onBulkSetFavorite={guardedBulkSetFavorite}
          totalCount={normalBookmarks.length}
          totalVisits={totalVisits}
          categoryCount={rootCategories.length}
          tagCount={tags.length}
          tagFilter={tagFilter}
          onTagFilterChange={setTagFilter}
          knownTags={tags}
          allBookmarks={bookmarks}
          inboxFilter={inboxFilter}
          onInboxFilterChange={setInboxFilter}
          inboxCount={inboxBookmarks.length}
          onArchive={(id) => void handleArchive(id)}
          onBulkArchive={(ids, categoryId) => void handleBulkArchive(ids, categoryId)}
          trashFilter={trashFilter}
          onTrashFilterChange={setTrashFilter}
          trashCount={trashCount}
          onRestore={(id) => void handleRestore(id)}
          onPurge={(id) => void handlePurge(id)}
          onCheckLinks={() => void handleCheckLinks()}
          isChecking={isChecking}
          brokenCount={brokenIds.length}
          onRemoveBroken={() => void handleRemoveBroken()}
          onReorder={(pairs) => {
            void guardedReorderBookmarks(pairs).then((ok) => {
              if (ok) {
                // 写完库要让检索重跑一次，界面上的顺序才会跟上。
                setSearchRefresh((n) => n + 1);
              }
            });
          }}
          onLoadMore={() => void handleLoadMore()}
        />
      )}

      {route.name === 'rank' && <RankPage bookmarks={bookmarks} {...cardHandlers} />}

      {route.name === 'tags' && (
        <TagsPage tags={tags} countByTag={countByTag} onSelectTag={handleSelectTag} />
      )}

      {route.name === 'settings' && (
        <SettingsPage
          store={store}
          categories={categories}
          countByCategoryId={countByCategoryId}
          tagCount={tags.length}
          snapshots={snapshots}
          dbBytes={meta?.dbBytes ?? 0}
          homeModules={homeModules}
          onHomeModulesChange={(next) => void handleHomeModulesChange(next)}
          onOpenCategoryManager={() => setIsCategoryManagerOpen(true)}
          onOpenImportExport={() => setIsImportExportOpen(true)}
          onCreateManualSnapshot={handleCreateManualSnapshot}
          onRollback={(meta) => {
            void guard(() => setPendingRollback(meta));
          }}
          onDeleteSnapshot={handleDeleteSnapshot}
          isAdmin={isAdmin}
          onRequireAdmin={openLogin}
          onNotify={notify}
        />
      )}

      <BookmarkForm
        isOpen={isFormOpen}
        initial={editing}
        categories={categories}
        knownTags={tags}
        onSubmit={handleFormSubmit}
        onClose={() => {
          setIsFormOpen(false);
          setEditing(null);
        }}
      />

      <CategoryManager
        isOpen={isCategoryManagerOpen}
        categories={categories}
        countByCategoryId={countByCategoryId}
        onAdd={guardedAddCategory}
        onRename={guardedRenameCategory}
        onDelete={guardedDeleteCategory}
        onClose={() => setIsCategoryManagerOpen(false)}
      />

      <ImportExport
        isOpen={isImportExportOpen}
        store={store}
        isPristineSeed={isPristineSeed}
        onReplaceStore={guardedReplaceStore}
        onRestoreBackup={handleRestoreBackup}
        onCreateSnapshot={handleGuardedCreateSnapshot}
        onNotify={notify}
        onClose={() => setIsImportExportOpen(false)}
      />

      <ConfirmDialog
        isOpen={pendingDelete !== null}
        title="删除收藏"
        description={
          pendingDelete ? `确定要删除「${pendingDelete.name}」吗？删除后可在回收站里还原。` : ''
        }
        confirmLabel="确认删除"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        isOpen={pendingRollback !== null}
        title="恢复到这个快照"
        description={
          pendingRollback
            ? `将把收藏、分类与标签恢复到 ${new Date(pendingRollback.createdAt).toLocaleString('zh-CN')} 的状态（${pendingRollback.bookmarkCount} 个收藏）。当前状态会先自动存一份快照，所以恢复错了还能再回来。`
            : ''
        }
        confirmLabel="确认恢复"
        onConfirm={() => void handleConfirmRollback()}
        onCancel={() => setPendingRollback(null)}
      />

      <Toast items={toasts} onDismiss={dismissToast} />

      <CommandPalette
        isOpen={isPaletteOpen}
        bookmarks={bookmarks}
        onClose={() => setIsPaletteOpen(false)}
        onNavigate={(name) => {
          setIsPaletteOpen(false);
          handleNavigate(name);
        }}
        onToggleTheme={toggleTheme}
        onAddBookmark={() => {
          setIsPaletteOpen(false);
          openCreateForm();
        }}
        onOpenImportExport={() => {
          setIsPaletteOpen(false);
          setIsImportExportOpen(true);
        }}
        onVisit={recordVisit}
      />

      <ShortcutSheet isOpen={isShortcutOpen} onClose={() => setIsShortcutOpen(false)} />
    </div>
  );
}
