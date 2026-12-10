import { useCallback, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CheckSquare,
  GripVertical,
  Inbox,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useOffline } from '../api/offline';
import type { Bookmark, Category, SortMode } from '../types';
import { computeReorder } from '../utils/dragSort';
import { BookmarkGrid } from './BookmarkGrid';
import { CategoryTreeNav } from './CategoryTreeNav';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyState } from './EmptyState';
import { ExploreHero } from './ExploreHero';

interface ExplorePageProps {
  /** 当前已加载的收藏（后端分页，服务端返回多少就是多少）。 */
  bookmarks: Bookmark[];
  /** 服务端返回的命中总数：决定「加载更多」还剩多少。 */
  filteredTotal: number;
  rootCategories: Category[];
  childrenByParentId: Map<string, Category[]>;
  countByCategoryId: Map<string, number>;
  /** 当前选中的一级分类 id；「已收藏」生效时为空串。 */
  activeRootId: string;
  activeSubId: string;
  /** 「已收藏」筛选项是否生效（跨全部分类只看 favorite）。 */
  isFavoritesActive: boolean;
  favoriteCount: number;
  sortMode: SortMode;
  query: string;
  onQueryChange: (value: string) => void;
  onSelectRoot: (id: string) => void;
  onSelectSub: (id: string) => void;
  onSelectFavorites: () => void;
  onSortChange: (mode: SortMode) => void;
  onToggleFavorite: (bookmark: Bookmark) => void;
  onDelete: (bookmark: Bookmark) => void;
  onVisit: (id: string) => void;
  /** 打开「新增收藏」弹窗（排序行的「新增」按钮与空状态共用）。 */
  onAddBookmark: () => void;
  /** 全部分类（批量移动的下拉需要）。 */
  categories: Category[];
  /**
   * 批量操作：移动到分类 / 删除 / 设常用。删除前会先存快照。
   *
   * 改成异步：写操作要先等后端事务成功，才能算「保存了」。
   */
  onBulkMove: (ids: string[], categoryId: string) => Promise<boolean>;
  onBulkDelete: (ids: string[]) => void;
  onBulkSetFavorite: (ids: string[], favorite: boolean) => Promise<boolean>;
  // Hero 统计数字
  totalCount: number;
  totalVisits: number;
  categoryCount: number;
  tagCount: number;
  /* ── 阶段 1 新增 ── */
  /** 按标签筛选：空串表示不限。 */
  tagFilter: string;
  onTagFilterChange: (tag: string) => void;
  /** 全部已知标签（筛选下拉的选项）。 */
  knownTags: string[];
  /** 全量收藏：拖拽排序要按全库顺序算新序号，不能只看当前这一页。 */
  allBookmarks: Bookmark[];
  /** 拖拽结束后提交新顺序（一次事务）。上移 / 下移也走这条路径。 */
  onReorder: (pairs: { id: string; order: number }[]) => void;
  /** 加载下一页。 */
  onLoadMore: () => void;
  /* ── 阶段 3：稍后阅读收集箱 ── */
  /** 是否正在看收集箱。 */
  inboxFilter: boolean;
  onInboxFilterChange: (value: boolean) => void;
  /** 收集箱里有多少条。 */
  inboxCount: number;
  /** 归档单条：移进分类并清掉收集箱标记。 */
  onArchive: (id: string) => void;
  /** 批量归档。 */
  onBulkArchive: (ids: string[], categoryId?: string) => void;
  /* ── 阶段 2：回收站与失效检测 ── */
  /** 是否正在看回收站。 */
  trashFilter: boolean;
  onTrashFilterChange: (value: boolean) => void;
  /** 回收站里有多少条。 */
  trashCount: number;
  /** 从回收站还原。 */
  onRestore: (id: string) => void;
  /** 彻底删除（不可还原）。 */
  onPurge: (id: string) => void;
  /** 手动触发链接检测。 */
  onCheckLinks: () => void;
  /** 检测进行中。 */
  isChecking: boolean;
  /** 疑似失效的条数：> 0 时给出批量移除入口。 */
  brokenCount: number;
  /** 批量移除疑似失效的收藏（操作前自动存快照）。 */
  onRemoveBroken: () => void;
}

/**
 * 探索页：顶部 Hero 大色块 + 左多级分类树 + 右搜索/排序/卡片网格。
 *
 * 布局要点（均来自需求）：
 * - Hero 在文档流最上方、横跨整页宽度，随页面正常滚走（不吸顶）
 * - 页面主体占满屏幕（`w-full` + 小边距），让大屏能容纳更多卡片
 * - 左侧筛选树与右侧搜索/排序都 sticky 在同一 top 值上，滚动时高度一致且不被顶栏遮住
 * - 排序行顺序：排序标签 → 访问次数（单按钮，点击切方向）→ 弹性空白 → 新增 → 编辑（最右）
 */
export function ExplorePage({
  bookmarks,
  filteredTotal,
  rootCategories,
  childrenByParentId,
  countByCategoryId,
  activeRootId,
  activeSubId,
  isFavoritesActive,
  favoriteCount,
  sortMode,
  query,
  onQueryChange,
  onSelectRoot,
  onSelectSub,
  onSelectFavorites,
  onSortChange,
  onToggleFavorite,
  onDelete,
  onVisit,
  onAddBookmark,
  categories,
  onBulkMove,
  onBulkDelete,
  onBulkSetFavorite,
  totalCount,
  totalVisits,
  categoryCount,
  tagCount,
  tagFilter,
  onTagFilterChange,
  knownTags,
  allBookmarks,
  onReorder,
  onLoadMore,
  inboxFilter,
  onInboxFilterChange,
  inboxCount,
  onArchive,
  onBulkArchive,
  trashFilter,
  onTrashFilterChange,
  trashCount,
  onRestore,
  onPurge,
  onCheckLinks,
  isChecking,
  brokenCount,
  onRemoveBroken,
}: ExplorePageProps) {
  const [editing, setEditing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isConfirmingBulkDelete, setIsConfirmingBulkDelete] = useState(false);
  /**
   * 离线只读时写操作入口必须**真的禁用**，不能只靠横幅提醒：
   * 用户点了才发现没反应，比明确禁用更糟。
   */
  const offline = useOffline();

  /* ── 拖拽排序 ── */

  /** 正在被拖动的卡片 id。 */
  const [draggingId, setDraggingId] = useState<string | null>(null);
  /** 当前的放置目标 id。 */
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  /**
   * 只有「手动顺序」排序下拖拽才有意义。
   *
   * 另外两种排序里位置由访问次数决定，手动顺序只是并列时的兜底——
   * 拖完了看不出变化，用户会以为功能坏了。
   */
  const canDrag = sortMode === 'order-asc' && !editing && !selecting && !offline;

  const handleDragStart = useCallback((bookmark: Bookmark) => {
    setDraggingId(bookmark.id);
  }, []);

  const handleDragOver = useCallback((bookmark: Bookmark) => {
    setDropTargetId(bookmark.id);
  }, []);

  const handleDragEnd = useCallback(() => {
    setDraggingId(null);
    setDropTargetId(null);
  }, []);

  const handleDrop = useCallback(
    (target: Bookmark) => {
      const dragged = draggingId;
      setDraggingId(null);
      setDropTargetId(null);
      if (!dragged || dragged === target.id) {
        return;
      }
      // 手动顺序是全局一条序列，所以要按**全库**的顺序算新序号，
      // 只按当前这一页算会和别的分类撞号。
      const pairs = computeReorder(allBookmarks, dragged, target.id);
      if (pairs.length === 0) {
        return;
      }
      onReorder(pairs);
    },
    [allBookmarks, draggingId, onReorder],
  );

  /**
   * 每张卡片能否上移 / 下移：看它在**当前列表**里的位置。
   *
   * 边界按当前列表算，而不是按全库：用户看到的正是这个列表，
   * 第一条不能上移、最后一条不能下移才符合直觉。
   */
  const moveBounds = useMemo(() => {
    const bounds = new Map<string, { canMoveUp: boolean; canMoveDown: boolean }>();
    bookmarks.forEach((bookmark, index) => {
      bounds.set(bookmark.id, {
        canMoveUp: index > 0,
        canMoveDown: index < bookmarks.length - 1,
      });
    });
    return bounds;
  }, [bookmarks]);

  /**
   * 上移 / 下移：相对**当前列表**里的相邻条目。
   *
   * 与拖拽走同一条路径（算出新序号 → 一次事务写入），
   * 两者的结果因此必然一致——否则用户会看到「拖一次是一种顺序，
   * 点一次按钮又是另一种」。
   */
  const handleMove = useCallback(
    (bookmark: Bookmark, delta: -1 | 1) => {
      const index = bookmarks.findIndex((item) => item.id === bookmark.id);
      const neighbor = bookmarks[index + delta];
      if (index < 0 || !neighbor) {
        return;
      }
      const pairs = computeReorder(allBookmarks, bookmark.id, neighbor.id);
      if (pairs.length === 0) {
        return;
      }
      onReorder(pairs);
    },
    [bookmarks, allBookmarks, onReorder],
  );

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const exitSelecting = useCallback(() => {
    setSelecting(false);
    setSelectedIds(new Set());
    setIsConfirmingBulkDelete(false);
  }, []);

  /** 全选当前筛选结果（不是只选已渲染的卡片）。 */
  const selectAllFiltered = useCallback(() => {
    setSelectedIds(new Set(bookmarks.map((bookmark) => bookmark.id)));
  }, [bookmarks]);

  const selectedCount = selectedIds.size;
  const selectedList = useMemo(() => [...selectedIds], [selectedIds]);

  const categoryOptions = useMemo(() => {
    const roots = categories.filter((category) => category.parentId === null);
    const options: { id: string; label: string }[] = [];
    for (const root of roots) {
      options.push({ id: root.id, label: root.name });
      for (const child of categories.filter((category) => category.parentId === root.id)) {
        options.push({ id: child.id, label: `　${child.name}` });
      }
    }
    return options;
  }, [categories]);

  const activeRoot = rootCategories.find((category) => category.id === activeRootId);
  const activeSub = (childrenByParentId.get(activeRootId) ?? []).find(
    (category) => category.id === activeSubId,
  );

  const isDesc = sortMode === 'visits-desc';
  const heading = trashFilter
    ? '回收站'
    : inboxFilter
      ? '收集箱'
      : isFavoritesActive
        ? '已收藏'
        : (activeSub?.name ?? activeRoot?.name ?? '全部收藏');

  return (
    <>
      {/* Hero 大色块：在文档流里，随页面滚走（不是 sticky） */}
      <ExploreHero
        totalCount={totalCount}
        totalVisits={totalVisits}
        categoryCount={categoryCount}
        tagCount={tagCount}
      />

      <div className="flex w-full flex-col gap-4 px-3 py-4 md:flex-row md:items-start md:px-5">
        {/*
          左侧分类树：sticky 与右侧工具栏同一 top，滚动时对齐且不被顶栏遮住。

          三个约束缺一不可，任意一个失效，分类树顶部就会滑进顶栏后面：
          1. aside 用 min-h-screen + self-stretch 撑满整列——sticky 的位移只能在「包含块」
             内部生效，包含块必须比卡片高出一截，否则位移被抵消，卡片被顶回列首。
          2. 卡片限高 calc(100vh - 6rem) 并内部滚动——分类树比一屏还高时，
             不限高的话卡片底部永远够不着，且会顶掉包含块的高度余量。
          3. sticky 落在内层 div 上：外层 aside 才是包含块，卡片本身不再额外参与位移。
        */}
        <aside className="md:min-h-screen md:self-stretch md:w-52 md:shrink-0 lg:w-56">
          <div className="md:sticky md:top-[4.5rem]">
            <div className="stamp-card thin-scrollbar p-2.5 md:max-h-[calc(100vh-6rem)] md:overflow-y-auto">
              <CategoryTreeNav
                rootCategories={rootCategories}
                childrenByParentId={childrenByParentId}
                countByCategoryId={countByCategoryId}
                activeRootId={activeRootId}
                activeSubId={activeSubId}
                isFavoritesActive={isFavoritesActive}
                favoriteCount={favoriteCount}
                onSelectRoot={onSelectRoot}
                onSelectSub={onSelectSub}
                onSelectFavorites={onSelectFavorites}
              />
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          {/* 搜索 + 排序 + 编辑：同样 sticky，保证与左侧筛选高度一致 */}
          <div className="sticky top-[4.5rem] z-20 mb-4 rounded-xl border-2 border-ink bg-page p-3 shadow-stamp">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[12rem] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-tertiary" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => onQueryChange(event.target.value)}
                  placeholder="搜索站名、描述或网址…"
                  aria-label="搜索收藏"
                  className="stamp-input py-1.5 pl-9 pr-8 text-sm shadow-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => onQueryChange('')}
                    aria-label="清空搜索"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-ink-tertiary hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <span className="shrink-0 rounded-full border-2 border-ink bg-surface px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-ink">
                {filteredTotal} 个
              </span>

              {/*
                收集箱：暂存「还没决定放哪」的收藏。
                打开它的时候，分类与常用筛选都不再生效——收集箱是一个独立的视图。
              */}
              <button
                type="button"
                data-testid="explore-inbox"
                onClick={() => onInboxFilterChange(!inboxFilter)}
                aria-pressed={inboxFilter}
                title="稍后阅读收集箱"
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border-2 border-ink px-2.5 py-1 text-xs font-bold transition-[transform,box-shadow,background-color] duration-150 ${
                  inboxFilter
                    ? 'bg-coral text-ink-fixed shadow-stamp-sm'
                    : 'bg-surface text-ink hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm'
                }`}
              >
                <Inbox className="h-3.5 w-3.5" />
                收集箱
                <span className="font-mono tabular-nums">{inboxCount}</span>
              </button>

              {/* 回收站：删除的收藏先放这里，可以还原，也可以彻底删掉。 */}
              <button
                type="button"
                data-testid="explore-trash"
                onClick={() => onTrashFilterChange(!trashFilter)}
                aria-pressed={trashFilter}
                title="回收站"
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border-2 border-ink px-2.5 py-1 text-xs font-bold transition-[transform,box-shadow,background-color] duration-150 ${
                  trashFilter
                    ? 'bg-coral text-ink-fixed shadow-stamp-sm'
                    : 'bg-surface text-ink hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                回收站
                <span className="font-mono tabular-nums">{trashCount}</span>
              </button>

              {/* 手动检测链接存活：网络探测由服务端发起，浏览器直连会被 CORS 挡住。 */}
              {!trashFilter && !inboxFilter && (
                <button
                  type="button"
                  data-testid="explore-check-links"
                  onClick={onCheckLinks}
                  disabled={isChecking || offline}
                  title="检测当前分类里的链接是否还打得开"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border-2 border-ink bg-surface px-2.5 py-1 text-xs font-bold text-ink transition-[transform,box-shadow,background-color] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Activity className="h-3.5 w-3.5" />
                  {isChecking ? '检测中…' : '检测链接'}
                </button>
              )}

              {/* 疑似失效的批量移除：删之前会自动存一份快照。 */}
              {brokenCount > 0 && !trashFilter && !inboxFilter && (
                <button
                  type="button"
                  data-testid="explore-remove-broken"
                  onClick={onRemoveBroken}
                  disabled={offline}
                  title="把疑似失效的收藏移进回收站"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border-2 border-ink bg-coral px-2.5 py-1 text-xs font-bold text-ink-fixed shadow-stamp-sm disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  移除疑似失效（{brokenCount}）
                </button>
              )}

              {/* 标签筛选：与关键词搜索叠加，不是二选一。 */}
              {knownTags.length > 0 && (
                <select
                  aria-label="按标签筛选"
                  value={tagFilter}
                  onChange={(event) => onTagFilterChange(event.target.value)}
                  className="stamp-input w-auto max-w-[10rem] px-2 py-1.5 text-xs shadow-none"
                >
                  <option value="">全部标签</option>
                  {knownTags.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-ink-tertiary">排序</span>

              {/* 访问次数：单按钮，点击在「多→少」与「少→多」之间切换 */}
              <button
                type="button"
                data-testid="sort-visits"
                onClick={() => onSortChange(isDesc ? 'visits-asc' : 'visits-desc')}
                aria-label={
                  isDesc
                    ? '访问次数，当前从多到少，点击切换为从少到多'
                    : '访问次数，当前从少到多，点击切换为从多到少'
                }
                title={isDesc ? '当前：从多到少' : '当前：从少到多'}
                className="inline-flex items-center gap-1 rounded-full border-2 border-ink bg-butter px-3 py-1 text-xs font-bold text-ink-fixed shadow-stamp-sm transition-[transform,box-shadow,background-color] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp"
              >
                {isDesc ? (
                  <ArrowDownWideNarrow className="h-3.5 w-3.5" />
                ) : (
                  <ArrowUpNarrowWide className="h-3.5 w-3.5" />
                )}
                访问次数
              </button>

              {/*
                手动顺序：拖拽排序与上移/下移只在这个模式下有意义。
                选它的时候才给用户看拖拽把手，避免「拖了没反应」。
              */}
              <button
                type="button"
                data-testid="sort-order"
                onClick={() => onSortChange('order-asc')}
                aria-pressed={sortMode === 'order-asc'}
                title="按手动顺序排列，可拖拽调整"
                className={`inline-flex items-center gap-1 rounded-full border-2 border-ink px-3 py-1 text-xs font-bold transition-[transform,box-shadow,background-color] duration-150 ${
                  sortMode === 'order-asc'
                    ? 'bg-coral text-ink-fixed shadow-stamp-sm'
                    : 'bg-surface text-ink hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm'
                }`}
              >
                <GripVertical className="h-3.5 w-3.5" />
                手动顺序
              </button>

              {/* 新增：主按钮，位于「编辑」左侧；ml-auto 把它和编辑一起推到最右 */}
              <button
                type="button"
                data-testid="explore-add"
                onClick={onAddBookmark}
                disabled={offline}
                title={offline ? '离线只读，暂时不能新增' : undefined}
                className="stamp-btn stamp-btn-primary ml-auto px-3 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" />
                新增
              </button>

              {/* 批量选择：导入上千条书签后逐条整理会直接劝退用户 */}
              <button
                type="button"
                data-testid="explore-select"
                onClick={() => (selecting ? exitSelecting() : setSelecting(true))}
                aria-pressed={selecting}
                className={`inline-flex items-center gap-1 rounded-full border-2 border-ink px-3 py-1 text-xs font-bold transition-[transform,box-shadow,background-color] duration-150 ${
                  selecting
                    ? 'bg-coral text-ink-fixed shadow-stamp-sm'
                    : 'bg-surface text-ink hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {selecting ? '退出选择' : '批量'}
              </button>

              {/* 编辑按钮固定在最右边：开启后卡片右上角的收藏按钮换成删除 x */}
              <button
                type="button"
                data-testid="explore-edit"
                onClick={() => setEditing((prev) => !prev)}
                aria-pressed={editing}
                className={`inline-flex items-center gap-1 rounded-full border-2 border-ink px-3 py-1 text-xs font-bold transition-[transform,box-shadow,background-color] duration-150 ${
                  editing
                    ? 'bg-coral text-ink-fixed shadow-stamp-sm'
                    : 'bg-surface text-ink hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm'
                }`}
              >
                <Pencil className="h-3.5 w-3.5" />
                {editing ? '完成' : '编辑'}
              </button>
            </div>

            {/* 批量工具栏：选中后才出现 */}
            {selecting && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t-2 border-ink pt-2.5">
                <span className="font-mono text-xs font-bold tabular-nums">
                  已选 {selectedCount} 个
                </span>
                <button
                  type="button"
                  className="stamp-btn stamp-btn-ghost px-2.5 py-1 text-xs"
                  onClick={selectAllFiltered}
                >
                  全选当前结果（{filteredTotal}）
                </button>
                {selectedCount > 0 && (
                  <>
                    <select
                      aria-label={inboxFilter ? '归档到分类' : '移动到分类'}
                      value=""
                      disabled={offline}
                      onChange={(event) => {
                        if (event.target.value) {
                          // 收集箱视图里「移动」= 归档：移进分类并清掉收集箱标记。
                          if (inboxFilter) {
                            onBulkArchive(selectedList, event.target.value);
                          } else {
                            void onBulkMove(selectedList, event.target.value);
                          }
                          event.target.value = '';
                        }
                      }}
                      className="stamp-input w-auto px-2 py-1 text-xs shadow-none disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <option value="">{inboxFilter ? '归档到…' : '移动到…'}</option>
                      {categoryOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="stamp-btn stamp-btn-ghost px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={offline}
                      onClick={() => void onBulkSetFavorite(selectedList, true)}
                    >
                      <Star className="h-3.5 w-3.5" />
                      设为常用
                    </button>
                    <button
                      type="button"
                      className="stamp-btn stamp-btn-primary px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={offline}
                      onClick={() => setIsConfirmingBulkDelete(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 当前分类标题 */}
          <div className="mb-3 flex items-baseline gap-2">
            <h2 className="text-lg font-extrabold md:text-xl">{heading}</h2>
            {activeSub && activeRoot && !isFavoritesActive && (
              <span className="font-mono text-xs text-ink-tertiary">/ {activeRoot.name}</span>
            )}
          </div>

          {bookmarks.length === 0 ? (
            <EmptyState
              title={
                query
                  ? '没有匹配的收藏'
                  : isFavoritesActive
                    ? '还没有收藏的网站'
                    : '这个分类还没有收藏'
              }
              description={
                query
                  ? '换个关键词试试。'
                  : isFavoritesActive
                    ? '点卡片右上角的星标即可收藏。'
                    : '点上方「新增」把网站加到这个分类。'
              }
              actionLabel={query ? '清空搜索' : isFavoritesActive ? undefined : '新增收藏'}
              onAction={query ? () => onQueryChange('') : isFavoritesActive ? undefined : onAddBookmark}
            />
          ) : (
            <BookmarkGrid
              bookmarks={bookmarks}
              totalCount={filteredTotal}
              onLoadMore={onLoadMore}
              query={query}
              editing={editing}
              selecting={selecting}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              onVisit={onVisit}
              draggable={canDrag}
              draggingId={draggingId}
              dropTargetId={dropTargetId}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onDragEnd={handleDragEnd}
              onMove={handleMove}
              moveBounds={moveBounds}
              onArchive={inboxFilter ? (bookmark) => onArchive(bookmark.id) : undefined}
              onRestore={trashFilter ? (bookmark) => onRestore(bookmark.id) : undefined}
              onPurge={trashFilter ? (bookmark) => onPurge(bookmark.id) : undefined}
            />
          )}
        </main>
      </div>

      <ConfirmDialog
        isOpen={isConfirmingBulkDelete}
        title="批量删除"
        description={`确定要删除选中的 ${selectedCount} 个收藏吗？操作前会自动存一份快照，删错了可以回滚。`}
        confirmLabel={`确认删除 ${selectedCount} 个`}
        onConfirm={() => {
          onBulkDelete(selectedList);
          setIsConfirmingBulkDelete(false);
          exitSelecting();
        }}
        onCancel={() => setIsConfirmingBulkDelete(false)}
      />
    </>
  );
}
