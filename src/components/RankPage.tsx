import { Flame } from 'lucide-react';
import { RANK_LIMIT } from '../constants';
import type { Bookmark } from '../types';
import { BookmarkGrid } from './BookmarkGrid';
import { EmptyState } from './EmptyState';

interface RankPageProps {
  bookmarks: Bookmark[];
  onToggleFavorite: (bookmark: Bookmark) => void;
  onDelete: (bookmark: Bookmark) => void;
  onVisit: (id: string) => void;
}

/**
 * 排行榜页：按访问次数倒序。
 *
 * 只展示有访问记录的收藏：从未访问过的条目排在后面没有意义，
 * 因此这里直接过滤掉 visits === 0 的条目，避免榜单被大量零值稀释。
 */
export function RankPage({ bookmarks, onToggleFavorite, onDelete, onVisit }: RankPageProps) {
  const ranked = bookmarks
    .filter((bookmark) => bookmark.visits > 0)
    .sort(
      (a, b) =>
        b.visits - a.visits || b.lastVisitedAt - a.lastVisitedAt || a.name.localeCompare(b.name),
    )
    .slice(0, RANK_LIMIT);

  return (
    <div className="w-full px-3 py-6 md:px-5">
      <div className="mb-5">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight md:text-3xl">
          <Flame className="h-6 w-6 text-coral" />
          访问排行榜
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          按累计访问次数排序，只统计有点击记录的网站。前 {RANK_LIMIT} 名。
        </p>
      </div>

      {ranked.length === 0 ? (
        <EmptyState
          title="还没有访问记录"
          description="点开任意一张卡片访问一次，排行榜就会有内容。"
        />
      ) : (
        <BookmarkGrid
          bookmarks={ranked}
          totalCount={ranked.length}
          query=""
          onToggleFavorite={onToggleFavorite}
          onDelete={onDelete}
          onVisit={onVisit}
        />
      )}
    </div>
  );
}
