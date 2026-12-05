import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FAVORITES_SECTION_ID, SEARCH_DEBOUNCE_MS } from './constants';
import { BookmarkForm } from './components/BookmarkForm';
import { CategoryManager } from './components/CategoryManager';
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
import { ImportExport } from './components/ImportExport';
import { RankPage } from './components/RankPage';
import { SettingsPage } from './components/SettingsPage';
import { TagsPage } from './components/TagsPage';
import { Toast } from './components/Toast';
import { TopNav } from './components/TopNav';
import { useRoute } from './router/useRoute';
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
import {
  cleanupOrphanSnapshots,
  createSnapshot,
  deleteSnapshot,
  isSnapshotSupported,
  readSnapshot,
  readSnapshotIndex,
} from './utils/snapshot';

const TOAST_TIMEOUT_MS = 3200;
const MAX_VISIBLE_TOASTS = 3;

export default function App() {
  const {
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
    persistError,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    toggleFavorite,
    recordVisit,
    bulkMove,
    bulkDelete,
    bulkSetFavorite,
    addCategory,
    renameCategory,
    deleteCategory,
    replaceStore,
    resetToSeed,
  } = useBookmarks();
  const { theme, toggleTheme, getTheme, applyTheme } = useTheme();
  const {
    getMastered,
    replaceMastered,
    persistError: wordsPersistError,
  } = useMasteredWords();
  const { route, navigate, patch } = useRoute();

  const [query, setQuery] = useState(route.query);
  const [debouncedQuery, setDebouncedQuery] = useState(route.query);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editing, setEditing] = useState<Bookmark | null>(null);
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);
  const [isImportExportOpen, setIsImportExportOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Bookmark | null>(null);
  const [pendingRollback, setPendingRollback] = useState<SnapshotMeta | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>(() => readSnapshotIndex());
  /**
   * 备份恢复带回了「已看过引导」时置为 true。
   *
   * 引导是否显示只由 `showOnboarding` 决定，而它初始只算一次；从备份恢复一个
   * 「已看过引导」的状态时必须立刻隐藏，否则用户刚恢复完就被重新塞一遍新手引导。
   */
  const [onboardingRestored, setOnboardingRestored] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const isAnyModalOpen =
    isFormOpen ||
    isCategoryManagerOpen ||
    isImportExportOpen ||
    pendingDelete !== null ||
    pendingRollback !== null;

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = createId('toast');
    setToasts((prev) => [...prev.slice(-(MAX_VISIBLE_TOASTS - 1)), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, TOAST_TIMEOUT_MS);
  }, []);

  const refreshSnapshots = useCallback(() => setSnapshots(readSnapshotIndex()), []);

  // 启动时清掉孤儿快照（索引写失败会留下用户永远看不到也删不掉的键）。
  useEffect(() => {
    cleanupOrphanSnapshots();
    refreshSnapshots();
  }, [refreshSnapshots]);

  /** 存一份撤销点。存不成不阻塞操作，但会如实告知用户。 */
  const handleCreateSnapshot = useCallback(
    async (reason: SnapshotReason): Promise<SnapshotMeta | null> => {
      const meta = await createSnapshot(store, reason);
      refreshSnapshots();
      return meta;
    },
    [store, refreshSnapshots],
  );

  const handleCreateManualSnapshot = useCallback(async () => {
    const meta = await handleCreateSnapshot('manual');
    notify(meta ? '已保存撤销点' : '保存撤销点失败：存储空间不足或浏览器不支持。', meta ? 'success' : 'error');
  }, [handleCreateSnapshot, notify]);

  const handleDeleteSnapshot = useCallback(
    (key: string) => {
      deleteSnapshot(key);
      refreshSnapshots();
      notify('已删除撤销点', 'info');
    },
    [refreshSnapshots, notify],
  );

  /** 回滚前自己也要先存一份：防止回滚错了反而丢掉当前状态。 */
  const handleConfirmRollback = useCallback(async () => {
    if (!pendingRollback) {
      return;
    }
    const target = await readSnapshot(pendingRollback);
    if (!target) {
      notify('这个撤销点已损坏或不存在，无法回滚。', 'error');
      setPendingRollback(null);
      return;
    }
    await handleCreateSnapshot('before-import');
    if (!replaceStore(target)) {
      setPendingRollback(null);
      return;
    }
    setPendingRollback(null);
    notify(`已回滚到 ${new Date(pendingRollback.createdAt).toLocaleString('zh-CN')} 的状态`, 'success');
  }, [pendingRollback, handleCreateSnapshot, replaceStore, notify]);

  /**
   * 从备份恢复：写回 store，并按备份里的字段恢复主题与单词进度。
   *
   * 备份覆盖全部数据资产，因此恢复也必须覆盖全部——只恢复 store 的话，
   * 用户导出的「完整备份」在恢复时只生效一半，会以为备份功能有缺陷。
   */
  const handleRestoreBackup = useCallback(
    (
      next: BookmarkStore,
      theme: 'light' | 'dark' | null,
      words: string[] | null,
      onboardingSeen: boolean | null,
    ): boolean => {
      if (!replaceStore(next)) {
        return false;
      }
      // 备份里缺失的字段保持当前值不变：否则导入一份只含 store 的文件
      // 会把用户的主题与单词进度清空。
      if (theme !== null) {
        applyTheme(theme);
      }
      if (words !== null) {
        replaceMastered(words);
      }
      // 「已看过引导」也是用户偏好：恢复它，否则换设备后会被重新塞一遍新手引导。
      if (onboardingSeen !== null) {
        setOnboardingSeen(onboardingSeen);
        setOnboardingRestored(onboardingSeen);
      }
      return true;
    },
    [replaceStore, applyTheme, replaceMastered],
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
  // 早期实现把失败记在一个从未被消费的布尔值里，用户点「已掌握」后毫无反馈，
  // 等于静默丢数据。同样用 seq 去重，避免 StrictMode 下重复弹两次。
  const notifiedWordsSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (wordsPersistError && notifiedWordsSeqRef.current !== wordsPersistError.seq) {
      notifiedWordsSeqRef.current = wordsPersistError.seq;
      notify(wordsPersistError.message, wordsPersistError.tone);
    }
  }, [wordsPersistError, notify]);

  /**
   * 侧栏「已收藏」筛选项是否生效。
   *
   * 它用伪分类 id `__favorites__` 写进 URL 的 category 参数，刷新后保持；
   * 生效时跨全部分类只看 favorite === true 的收藏，分类树的选中/展开状态整体让位。
   */
  const isFavoritesActive = route.category === FAVORITES_SECTION_ID;

  /**
   * 当前生效的一级分类 id。
   *
   * URL 没指定（或指定的分类已不存在）时落到第一个一级分类：
   * 需求要求刷新后默认选中第一个分类（AI 工具），而不是「全部」。
   * 「已收藏」生效时返回空串：分类树不需要、也不应该同时高亮某个分类。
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

  // 全局快捷键：/ 或 Ctrl/Cmd+K 聚焦搜索；Esc 清空搜索（有弹窗时让位给弹窗）。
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

      const focusSearch = () => {
        // 搜索框只在首页与探索页存在：不在这些页面时先跳到探索页。
        if (route.name !== 'home' && route.name !== 'explore') {
          navigate({ name: 'explore' });
          return;
        }
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      };

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        focusSearch();
        return;
      }
      if (event.key === '/' && !isEditable) {
        event.preventDefault();
        focusSearch();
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
  }, [isAnyModalOpen, query, route.name, navigate, patch]);

  const normalizedQuery = debouncedQuery.trim().toLowerCase();

  /**
   * 探索页的筛选 + 搜索 + 排序结果。
   *
   * 选中一级分类时包含它自己和它下面所有二级分类的收藏；
   * 选中二级分类时只含该二级分类；
   * 选中「已收藏」时跨全部分类只看 favorite === true 的收藏。
   */
  const exploredBookmarks = useMemo(() => {
    let scoped: Bookmark[];
    if (isFavoritesActive) {
      scoped = bookmarks.filter((bookmark) => bookmark.favorite);
    } else {
      const subIds = new Set((childrenByParentId.get(activeRootId) ?? []).map((c) => c.id));
      scoped = bookmarks.filter((bookmark) =>
        activeSubId
          ? bookmark.categoryId === activeSubId
          : bookmark.categoryId === activeRootId || subIds.has(bookmark.categoryId),
      );
    }

    const searched = normalizedQuery
      ? scoped.filter((bookmark) => {
          const categoryName = categoryNameById.get(bookmark.categoryId) ?? '';
          return (
            bookmark.name.toLowerCase().includes(normalizedQuery) ||
            bookmark.description.toLowerCase().includes(normalizedQuery) ||
            bookmark.url.toLowerCase().includes(normalizedQuery) ||
            categoryName.toLowerCase().includes(normalizedQuery) ||
            bookmark.tags.some((tag) => tag.toLowerCase().includes(normalizedQuery))
          );
        })
      : scoped;

    // 同访问次数时用 order 兜底，保证排序稳定、不会因数据变化而跳动。
    return [...searched].sort((a, b) =>
      route.sort === 'visits-asc'
        ? a.visits - b.visits || a.order - b.order
        : b.visits - a.visits || a.order - b.order,
    );
  }, [
    bookmarks,
    isFavoritesActive,
    activeRootId,
    activeSubId,
    childrenByParentId,
    normalizedQuery,
    categoryNameById,
    route.sort,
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
    setEditing(null);
    setIsFormOpen(true);
  }, []);

  const handleRequestDelete = useCallback((bookmark: Bookmark) => {
    setPendingDelete(bookmark);
  }, []);

  const handleToggleFavorite = useCallback(
    (bookmark: Bookmark) => {
      // 失败时 persistError 会统一弹错误提示，这里不需要额外处理。
      toggleFavorite(bookmark.id);
    },
    [toggleFavorite],
  );

  /** 返回 false 表示保存失败，表单据此保持打开。 */
  const handleFormSubmit = useCallback(
    (input: BookmarkInput): boolean => {
      const saved = editing ? updateBookmark(editing.id, input) : addBookmark(input);
      if (!saved) {
        return false;
      }
      notify(editing ? `已更新「${input.name}」` : `已添加「${input.name}」`, 'success');
      setEditing(null);
      return true;
    },
    [addBookmark, editing, notify, updateBookmark],
  );

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDelete) {
      return;
    }
    if (deleteBookmark(pendingDelete.id)) {
      notify(`已删除「${pendingDelete.name}」`, 'info');
      setPendingDelete(null);
    }
    // 失败时保留确认弹窗，persistError 提示会说明原因。
  }, [deleteBookmark, notify, pendingDelete]);

  /** 批量删除：破坏性操作，先存撤销点再执行。 */
  const handleBulkDelete = useCallback(
    async (ids: string[]) => {
      await handleCreateSnapshot('before-bulk-delete');
      if (bulkDelete(ids)) {
        notify(`已删除 ${ids.length} 个收藏`, 'info');
      }
    },
    [handleCreateSnapshot, bulkDelete, notify],
  );

  const isPristineSeed = useMemo(() => isPristineSeedStore(store), [store]);

  // 首次使用引导：示例数据还在、且用户没看过引导时显示。
  // 一旦用户导入了自己的书签（不再是示例），引导自动失去意义。
  const [showOnboarding, setShowOnboarding] = useState(
    () => !hasSeenOnboarding() && isPristineSeedStore(store),
  );

  // 必须把 showOnboarding 与 isPristineSeed 同步：初始值只算一次，
  // 而导入会就地换掉 store。早期实现缺这个 effect，用户导入自己的书签后
  // 首页仍然挂着「把你书签搬进来」的引导，与上面的注释承诺相反。
  useEffect(() => {
    if (!isPristineSeed || onboardingRestored) {
      setShowOnboarding(false);
    }
  }, [isPristineSeed, onboardingRestored]);

  const handleDismissOnboarding = useCallback(() => {
    markOnboardingSeen();
    setShowOnboarding(false);
  }, []);

  const cardHandlers = {
    onToggleFavorite: handleToggleFavorite,
    onDelete: handleRequestDelete,
    onVisit: recordVisit,
  };

  return (
    <div className="min-h-screen bg-page text-ink">
      <TopNav
        activeRoute={route.name}
        onNavigate={handleNavigate}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {route.name === 'home' && (
        <>
          {showOnboarding && (
            <div className="px-3 pt-4 md:px-5">
              <FirstRunGuide
                isPristineSeed={isPristineSeed}
                bookmarkCount={bookmarks.length}
                onOpenImport={() => setIsImportExportOpen(true)}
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
          <HomeSections />
        </>
      )}

      {route.name === 'explore' && (
        <ExplorePage
          bookmarks={exploredBookmarks}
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
          onAddBookmark={openCreateForm}
          categories={categories}
          onBulkMove={bulkMove}
          onBulkDelete={handleBulkDelete}
          onBulkSetFavorite={bulkSetFavorite}
          totalCount={bookmarks.length}
          totalVisits={totalVisits}
          categoryCount={rootCategories.length}
          tagCount={tags.length}
          {...cardHandlers}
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
          snapshotSupported={isSnapshotSupported()}
          onOpenCategoryManager={() => setIsCategoryManagerOpen(true)}
          onOpenImportExport={() => setIsImportExportOpen(true)}
          onCreateManualSnapshot={handleCreateManualSnapshot}
          onRollback={(meta) => setPendingRollback(meta)}
          onDeleteSnapshot={handleDeleteSnapshot}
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
        onAdd={addCategory}
        onRename={renameCategory}
        onDelete={deleteCategory}
        onClose={() => setIsCategoryManagerOpen(false)}
      />

      <ImportExport
        isOpen={isImportExportOpen}
        store={store}
        isPristineSeed={isPristineSeed}
        theme={getTheme()}
        words={getMastered()}
        onboardingSeen={hasSeenOnboarding()}
        onReplaceStore={replaceStore}
        onRestoreBackup={handleRestoreBackup}
        onResetSeed={resetToSeed}
        onCreateSnapshot={handleCreateSnapshot}
        onNotify={notify}
        onClose={() => setIsImportExportOpen(false)}
      />

      <ConfirmDialog
        isOpen={pendingDelete !== null}
        title="删除收藏"
        description={
          pendingDelete ? `确定要删除「${pendingDelete.name}」吗？此操作无法撤销。` : ''
        }
        confirmLabel="确认删除"
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        isOpen={pendingRollback !== null}
        title="回滚到这个撤销点"
        description={
          pendingRollback
            ? `将把数据恢复到 ${new Date(pendingRollback.createdAt).toLocaleString('zh-CN')} 的状态（${pendingRollback.bookmarkCount} 个收藏）。当前状态会先自动存一份撤销点，所以回滚错了还能再回来。`
            : ''
        }
        confirmLabel="确认回滚"
        onConfirm={handleConfirmRollback}
        onCancel={() => setPendingRollback(null)}
      />

      <Toast items={toasts} onDismiss={dismissToast} />
    </div>
  );
}
