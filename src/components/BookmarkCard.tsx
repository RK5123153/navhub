import { memo } from 'react';
import { Archive, AlertTriangle, Check, ChevronDown, ChevronUp, GripVertical, Star, Trash2, Undo2, X } from 'lucide-react';
import { describeLinkStatus } from '../../shared/constants.mjs';
import type { Bookmark } from '../types';
import { formatHost } from '../utils/url';
import { Favicon } from './Favicon';
import { Highlight } from './Highlight';

interface BookmarkCardProps {
  bookmark: Bookmark;
  query: string;
  /** 编辑模式：右上角收藏按钮换成删除用的 x。 */
  editing: boolean;
  /** 批量选择模式：卡片左上角出现勾选框，点击卡片变成切换选中而不是打开链接。 */
  selecting?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onToggleFavorite: (bookmark: Bookmark) => void;
  onDelete: (bookmark: Bookmark) => void;
  onVisit: (id: string) => void;
  /**
   * 拖拽排序（只在「手动顺序」排序下启用）。
   *
   * 整卡可拖，但**必须**把内部链接的 draggable 关掉：否则浏览器会拖走链接本身
   * （把网址拖到别的标签页），卡片根本不会进入拖拽态。
   */
  draggable?: boolean;
  isDragging?: boolean;
  isDropTarget?: boolean;
  onDragStart?: (bookmark: Bookmark) => void;
  onDragOver?: (bookmark: Bookmark) => void;
  onDrop?: (bookmark: Bookmark) => void;
  onDragEnd?: () => void;
  /** 上移 / 下移：拖拽的键盘与无障碍路径。 */
  onMove?: (bookmark: Bookmark, delta: -1 | 1) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  /** 归档（收集箱视图里出现）：移进分类并清掉收集箱标记。 */
  onArchive?: (bookmark: Bookmark) => void;
  /** 回收站视图里的还原 / 彻底删除。 */
  onRestore?: (bookmark: Bookmark) => void;
  onPurge?: (bookmark: Bookmark) => void;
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
 *
 * 批量选择模式下整卡变成一个开关：点击不再打开链接，而是切换选中。
 * 这是导入上千条书签后唯一的整理手段——逐条点会直接劝退用户。
 */
function BookmarkCardComponent({
  bookmark,
  query,
  editing,
  selecting = false,
  selected = false,
  onToggleSelect,
  onToggleFavorite,
  onDelete,
  onVisit,
  draggable = false,
  isDragging = false,
  isDropTarget = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMove,
  canMoveUp = false,
  canMoveDown = false,
  onArchive,
  onRestore,
  onPurge,
}: BookmarkCardProps) {
  /** 链接检测结论：正常时不显示任何东西。 */
  const linkDescription = describeLinkStatus(bookmark.linkStatus);

  const handleCardClick = (event: React.MouseEvent<HTMLAnchorElement>) => {    if (selecting) {
      // 阻止跳转：选择模式下点卡片是勾选，不是打开。
      event.preventDefault();
      onToggleSelect?.(bookmark.id);
      return;
    }
    onVisit(bookmark.id);
  };

  return (
    <article
      draggable={draggable}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', bookmark.id);
        onDragStart?.(bookmark);
      }}
      onDragOver={(event) => {
        if (!draggable) {
          return;
        }
        // 必须 preventDefault，否则 drop 事件根本不会触发。
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        onDragOver?.(bookmark);
      }}
      onDrop={(event) => {
        if (!draggable) {
          return;
        }
        event.preventDefault();
        onDrop?.(bookmark);
      }}
      onDragEnd={() => onDragEnd?.()}
      className={`stamp-card group relative flex items-center gap-3 p-[0.938rem] ${
        selecting ? 'cursor-pointer' : 'stamp-card-interactive'
      } ${selected ? 'bg-butter' : ''} ${isDragging ? 'opacity-40' : ''} ${
        isDropTarget ? 'ring-4 ring-coral' : ''
      }`}
    >
      <a
        href={bookmark.url}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        onClick={handleCardClick}
        aria-label={
          selecting
            ? `${selected ? '取消选择' : '选择'} ${bookmark.name}`
            : `在新标签页打开 ${bookmark.name}`
        }
        className="absolute inset-0 z-0 rounded-xl"
      />

      {selecting && (
        <span
          aria-hidden="true"
          className={`pointer-events-none relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 border-ink ${
            selected ? 'bg-coral text-ink-fixed' : 'bg-surface'
          }`}
        >
          {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
        </span>
      )}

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
        {/*
          备注：单独一行、用更淡的颜色。
          描述是「这是什么」，备注是「我为什么留着它」——后者才是以后真正会想起来的。
        */}
        {bookmark.notes && (
          <p className="mt-1 line-clamp-1 text-xs leading-relaxed text-ink-tertiary">
            <Highlight text={bookmark.notes} query={query} />
          </p>
        )}
        {/*
          失效徽章：只在检测出异常时出现。
          文案是「疑似失效」而不是「已失效」——内网打不开、临时限流、证书过期，
          这些情况下断言失效会让人误删正常收藏。
        */}
        {linkDescription.tone === 'broken' && (
          <p className="mt-1 inline-flex w-fit items-center gap-1 rounded-full border-2 border-ink bg-coral px-1.5 py-0.5 text-[11px] font-extrabold text-ink-fixed">
            <AlertTriangle className="h-3 w-3" />
            {linkDescription.label}
          </p>
        )}
      </div>

      {/* 右上角操作区：常用 / 删除；手动顺序下额外给出上移下移（拖拽的键盘路径）。 */}
      <div className="pointer-events-auto relative z-10 flex shrink-0 flex-col items-end gap-1 self-start">
        {onRestore && (
          <button
            type="button"
            onClick={() => onRestore(bookmark)}
            aria-label={`把 ${bookmark.name} 从回收站还原`}
            title="还原"
            className="rounded-md border-2 border-ink bg-butter p-1 text-ink-fixed shadow-stamp-sm transition-[transform,box-shadow,background-color] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px]"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
        )}
        {onPurge && (
          <button
            type="button"
            onClick={() => onPurge(bookmark)}
            aria-label={`彻底删除 ${bookmark.name}`}
            title="彻底删除（不可还原）"
            className="rounded-md border-2 border-ink bg-coral p-1 text-ink-fixed shadow-stamp-sm transition-[transform,box-shadow,background-color] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
        {onArchive && (
          <button
            type="button"
            onClick={() => onArchive(bookmark)}
            aria-label={`把 ${bookmark.name} 归档到分类`}
            title="归档到分类"
            className="rounded-md border-2 border-ink bg-butter p-1 text-ink-fixed shadow-stamp-sm transition-[transform,box-shadow,background-color] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px]"
          >
            <Archive className="h-3.5 w-3.5" />
          </button>
        )}
        {onMove && (
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => onMove(bookmark, -1)}
              disabled={!canMoveUp}
              aria-label={`把 ${bookmark.name} 上移`}
              title="上移"
              className="rounded-md border-2 border-ink bg-surface p-1 text-ink-tertiary shadow-stamp-sm transition-[transform,box-shadow,background-color] duration-150 hover:bg-butter hover:text-ink-fixed disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onMove(bookmark, 1)}
              disabled={!canMoveDown}
              aria-label={`把 ${bookmark.name} 下移`}
              title="下移"
              className="rounded-md border-2 border-ink bg-surface p-1 text-ink-tertiary shadow-stamp-sm transition-[transform,box-shadow,background-color] duration-150 hover:bg-butter hover:text-ink-fixed disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {!selecting && (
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
            className={`rounded-md border-2 border-ink p-1 transition-[transform,box-shadow,background-color] duration-150 active:translate-x-[1px] active:translate-y-[1px] active:shadow-stamp-none ${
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
        )}
      </div>

      {/* 拖拽把手：只在可拖拽时出现，提示「这张卡可以拖」。 */}
      {draggable && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </span>
      )}
    </article>
  );
}

export const BookmarkCard = memo(BookmarkCardComponent);
