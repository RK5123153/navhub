import { useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Pencil, Plus, Search, X } from 'lucide-react';
import { SECTION_PAGE_SIZE } from '../constants';
import type { Bookmark, Category, SortMode } from '../types';
import { BookmarkGrid } from './BookmarkGrid';
import { CategoryTreeNav } from './CategoryTreeNav';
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
  totalCount,
  totalVisits,
  categoryCount,
  tagCount,
}: ExplorePageProps) {
  const [visibleCount, setVisibleCount] = useState(SECTION_PAGE_SIZE);
  const [editing, setEditing] = useState(false);

  // 筛选条件变化时重置分页，否则「加载更多」的状态会掩盖新结果。
  const filterKey = `${isFavoritesActive}|${activeRootId}|${activeSubId}|${sortMode}|${query}`;
  const [lastFilterKey, setLastFilterKey] = useState(filterKey);
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey);
    setVisibleCount(SECTION_PAGE_SIZE);
  }

  const visible = useMemo(() => bookmarks.slice(0, visibleCount), [bookmarks, visibleCount]);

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
        {/* 左侧分类树：sticky 与右侧工具栏同一 top，滚动时对齐且不被顶栏遮住 */}
        <aside className="md:sticky md:top-[4.5rem] md:w-52 md:shrink-0 lg:w-56">
          <div className="stamp-card p-2.5">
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
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              onVisit={onVisit}
            />
          )}
        </main>
      </div>
    </>
  );
}
