import { useCallback, useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CheckSquare,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { SECTION_PAGE_SIZE } from '../constants';
import type { Bookmark, Category, SortMode } from '../types';
import { BookmarkGrid } from './BookmarkGrid';
import { CategoryTreeNav } from './CategoryTreeNav';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyState } from './EmptyState';
import { ExploreHero } from './ExploreHero';

interface ExplorePageProps {
  /** 已按当前筛选（分类 / 已收藏 / 搜索）过滤并排好序的收藏。 */
  bookmarks: Bookmark[];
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
  /** 批量操作：移动到分类 / 删除 / 设常用。删除前会先存撤销点。 */
  onBulkMove: (ids: string[], categoryId: string) => boolean;
  onBulkDelete: (ids: string[]) => void;
  onBulkSetFavorite: (ids: string[], favorite: boolean) => boolean;
  // Hero 统计数字
  totalCount: number;
  totalVisits: number;
  categoryCount: number;
  tagCount: number;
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
}: ExplorePageProps) {
  const [visibleCount, setVisibleCount] = useState(SECTION_PAGE_SIZE);
  const [editing, setEditing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isConfirmingBulkDelete, setIsConfirmingBulkDelete] = useState(false);

  // 筛选条件变化时重置分页，否则「加载更多」的状态会掩盖新结果。
  const filterKey = `${isFavoritesActive}|${activeRootId}|${activeSubId}|${sortMode}|${query}`;
  const [lastFilterKey, setLastFilterKey] = useState(filterKey);
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey);
    setVisibleCount(SECTION_PAGE_SIZE);
    // 筛选变了，之前勾选的条目可能已经不在结果里，清空避免误操作。
    if (selectedIds.size > 0) {
      setSelectedIds(new Set());
    }
  }

  const visible = useMemo(() => bookmarks.slice(0, visibleCount), [bookmarks, visibleCount]);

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
  const heading = isFavoritesActive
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
                {bookmarks.length} 个
              </span>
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

              {/* 新增：主按钮，位于「编辑」左侧；ml-auto 把它和编辑一起推到最右 */}
              <button
                type="button"
                data-testid="explore-add"
                onClick={onAddBookmark}
                className="stamp-btn stamp-btn-primary ml-auto px-3 py-1 text-xs"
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
                  全选当前结果（{bookmarks.length}）
                </button>
                {selectedCount > 0 && (
                  <>
                    <select
                      aria-label="移动到分类"
                      value=""
                      onChange={(event) => {
                        if (event.target.value) {
                          onBulkMove(selectedList, event.target.value);
                          event.target.value = '';
                        }
                      }}
                      className="stamp-input w-auto px-2 py-1 text-xs shadow-none"
                    >
                      <option value="">移动到…</option>
                      {categoryOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="stamp-btn stamp-btn-ghost px-2.5 py-1 text-xs"
                      onClick={() => onBulkSetFavorite(selectedList, true)}
                    >
                      <Star className="h-3.5 w-3.5" />
                      设为常用
                    </button>
                    <button
                      type="button"
                      className="stamp-btn stamp-btn-primary px-2.5 py-1 text-xs"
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
              bookmarks={visible}
              totalCount={bookmarks.length}
              onLoadMore={() => setVisibleCount((prev) => prev + SECTION_PAGE_SIZE)}
              query={query}
              editing={editing}
              selecting={selecting}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              onVisit={onVisit}
            />
          )}
        </main>
      </div>

      <ConfirmDialog
        isOpen={isConfirmingBulkDelete}
        title="批量删除"
        description={`确定要删除选中的 ${selectedCount} 个收藏吗？操作前会自动存一份撤销点，删错了可以回滚。`}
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
