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
