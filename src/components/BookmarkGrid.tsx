import type { Bookmark } from '../types';
import { BookmarkCard } from './BookmarkCard';

interface BookmarkGridProps {
  /** 当前已渲染的卡片（可能已被分页截断）。 */
  bookmarks: Bookmark[];
  /** 该区块的完整条目数，用于判断是否需要「加载更多」。 */
  totalCount: number;
  onLoadMore?: () => void;
  query: string;
  /** 编辑模式：所有卡片右上角换成删除用的 x。 */
  editing?: boolean;
  /** 批量选择模式：卡片左上角出现勾选框。 */
  selecting?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onToggleFavorite: (bookmark: Bookmark) => void;
  onDelete: (bookmark: Bookmark) => void;
  onVisit: (id: string) => void;
  /** 拖拽排序（只在「手动顺序」排序下启用）。 */
  draggable?: boolean;
  draggingId?: string | null;
  dropTargetId?: string | null;
  onDragStart?: (bookmark: Bookmark) => void;
  onDragOver?: (bookmark: Bookmark) => void;
  onDrop?: (bookmark: Bookmark) => void;
  onDragEnd?: () => void;
  /** 上移 / 下移。 */
  onMove?: (bookmark: Bookmark, delta: -1 | 1) => void;
  /** 每条收藏在其分组内是否还能上移 / 下移。 */
  moveBounds?: Map<string, { canMoveUp: boolean; canMoveDown: boolean }>;
  /** 归档（收集箱视图里出现）。 */
  onArchive?: (bookmark: Bookmark) => void;
  /** 回收站视图里的还原 / 彻底删除。 */
  onRestore?: (bookmark: Bookmark) => void;
  onPurge?: (bookmark: Bookmark) => void;
}

/**
 * 卡片网格。
 *
 * 列数对齐 ai-bot.cn 的断点（`col-2a / col-md-2a / col-lg-3a / col-xl-4a / col-xxl-5a`）：
 * 手机 2 列 → 平板 2 列 → 桌面 3 列 → 宽屏 4 列 → 超宽屏 5 列。
 * 配合占满屏幕的容器宽度，大屏上能容纳更多卡片。
 *
 * 超长列表按页展开，避免一次性渲染上千张卡片。
 */
export function BookmarkGrid({
  bookmarks,
  totalCount,
  onLoadMore,
  query,
  editing = false,
  selecting = false,
  selectedIds,
  onToggleSelect,
  onToggleFavorite,
  onDelete,
  onVisit,
  draggable = false,
  draggingId = null,
  dropTargetId = null,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMove,
  moveBounds,
  onArchive,
  onRestore,
  onPurge,
}: BookmarkGridProps) {
  const remaining = totalCount - bookmarks.length;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        {bookmarks.map((bookmark) => (
          <BookmarkCard
            key={bookmark.id}
            bookmark={bookmark}
            query={query}
            editing={editing}
            selecting={selecting}
            selected={selectedIds?.has(bookmark.id) ?? false}
            onToggleSelect={onToggleSelect}
            onToggleFavorite={onToggleFavorite}
            onDelete={onDelete}
            onVisit={onVisit}
            draggable={draggable}
            isDragging={draggingId === bookmark.id}
            isDropTarget={dropTargetId === bookmark.id}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onDragEnd={onDragEnd}
            onMove={onMove}
            onArchive={onArchive}
            onRestore={onRestore}
            onPurge={onPurge}
            canMoveUp={moveBounds?.get(bookmark.id)?.canMoveUp ?? false}
            canMoveDown={moveBounds?.get(bookmark.id)?.canMoveDown ?? false}
          />
        ))}
      </div>

      {remaining > 0 && onLoadMore && (
        <button type="button" className="stamp-btn stamp-btn-ghost mx-auto" onClick={onLoadMore}>
          加载更多（还有 {remaining} 个）
        </button>
      )}
    </div>
  );
}
