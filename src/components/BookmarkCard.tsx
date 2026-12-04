import { memo } from 'react';
import { Star, X } from 'lucide-react';
import type { Bookmark } from '../types';
import { formatHost } from '../utils/url';
import { Favicon } from './Favicon';
import { Highlight } from './Highlight';

interface BookmarkCardProps {
  bookmark: Bookmark;
  query: string;
  /** 编辑模式：右上角收藏按钮换成删除用的 x。 */
  editing: boolean;
  onToggleFavorite: (bookmark: Bookmark) => void;
  onDelete: (bookmark: Bookmark) => void;
  onVisit: (id: string) => void;
}

/**
 * 单张收藏卡片。
 *
 * 尺寸参考 ai-bot.cn 实测值（style.min.css）：
 * - 图标 40×40（`.url-card .url-img`）
 * - 卡片内边距 0.938rem（`.url-card .card-body`）
 * - 响应式列数 2 / 3 / 4 / 5（`col-2a / col-lg-3a / col-xl-4a / col-xxl-5a`）
 * 视觉仍沿用本项目的新粗野主义：2px 实色描边 + 无模糊硬投影。
 *
 * 整卡可点击：链接用 absolute inset-0 铺满卡片（真实盒模型，读屏与自动化工具都能识别），
 * 右上角按钮用 z-10 浮在链接之上，既满足"点卡片开新标签页"又避免 <a> 内嵌 <button>。
 *
 * 卡片上只有图标、名称、描述与右上角一个按钮：分类、标签都移到左侧筛选栏表达，
 * 避免高密度卡片在窄列下被挤成多行。
 */
function BookmarkCardComponent({
  bookmark,
  query,
  editing,
  onToggleFavorite,
  onDelete,
  onVisit,
}: BookmarkCardProps) {
  return (
    <article className="stamp-card stamp-card-interactive group relative flex items-center gap-3 p-[0.938rem]">
      <a
        href={bookmark.url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => onVisit(bookmark.id)}
        aria-label={`在新标签页打开 ${bookmark.name}`}
        className="absolute inset-0 z-0 rounded-xl"
      />

      <Favicon url={bookmark.url} name={bookmark.name} size={40} />

      <div className="pointer-events-none relative z-10 min-w-0 flex-1">
        <h3 className="truncate text-sm font-extrabold leading-snug">
          <Highlight text={bookmark.name} query={query} />
        </h3>
        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-ink-secondary">
          {bookmark.description ? (
            <Highlight text={bookmark.description} query={query} />
          ) : (
            <span className="text-ink-tertiary">{formatHost(bookmark.url)}</span>
          )}
        </p>
      </div>

      {/* 右上角唯一按钮：平时是收藏，编辑模式下换成删除 */}
      <button
        type="button"
        onClick={() => (editing ? onDelete(bookmark) : onToggleFavorite(bookmark))}
        aria-label={
          editing
            ? `删除 ${bookmark.name}`
            : bookmark.favorite
              ? `取消收藏 ${bookmark.name}`
              : `收藏 ${bookmark.name}`
        }
        title={editing ? '删除' : bookmark.favorite ? '取消收藏' : '收藏'}
        className={`pointer-events-auto relative z-10 shrink-0 self-start rounded-md border-2 border-ink p-1 transition-[transform,box-shadow,background-color] duration-150 active:translate-x-[1px] active:translate-y-[1px] active:shadow-stamp-none ${
          editing
            ? 'bg-coral text-ink-fixed shadow-stamp-sm'
            : bookmark.favorite
              ? 'bg-butter text-ink-fixed shadow-stamp-sm'
              : 'bg-surface text-ink-tertiary shadow-stamp-sm hover:bg-butter hover:text-ink-fixed'
        }`}
      >
        {editing ? (
          <X className="h-3.5 w-3.5" />
        ) : (
          <Star className={`h-3.5 w-3.5 ${bookmark.favorite ? 'fill-current' : ''}`} />
        )}
      </button>
    </article>
  );
}

export const BookmarkCard = memo(BookmarkCardComponent);
