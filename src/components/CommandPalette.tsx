import { useEffect, useMemo, useState } from 'react';
import {
  Compass,
  Download,
  Flame,
  Home,
  Moon,
  Plus,
  Search,
  Settings,
  Star,
  Tags,
  type LucideIcon,
} from 'lucide-react';
import type { Bookmark, RouteName } from '../types';
import { formatHost } from '../utils/url';
import { Modal } from './Modal';

interface CommandPaletteProps {
  isOpen: boolean;
  /** 全量收藏：命令面板里可以直接搜到并打开它们。 */
  bookmarks: Bookmark[];
  onClose: () => void;
  onNavigate: (route: RouteName) => void;
  onToggleTheme: () => void;
  onAddBookmark: () => void;
  onOpenImportExport: () => void;
  /** 打开收藏时记一次访问（与点击卡片一致）。 */
  onVisit: (id: string) => void;
}

/** 面板里的一条候选项：命令或收藏。 */
type PaletteItem =
  | { kind: 'command'; id: string; label: string; hint: string; icon: LucideIcon; run: () => void }
  | { kind: 'bookmark'; id: string; label: string; hint: string; bookmark: Bookmark };

/** 收藏匹配：站名 / 描述 / 网址 / 标签，任一命中即可。 */
function bookmarkMatches(bookmark: Bookmark, query: string): boolean {
  const needle = query.toLowerCase();
  return (
    bookmark.name.toLowerCase().includes(needle) ||
    bookmark.description.toLowerCase().includes(needle) ||
    bookmark.url.toLowerCase().includes(needle) ||
    bookmark.tags.some((tag) => tag.toLowerCase().includes(needle))
  );
}

/**
 * 命令面板。
 *
 * ## 为什么用 `/` 和 `Ctrl/Cmd + K` 打开
 *
 * 这两个键原来用于「聚焦搜索框」。改造后它们打开面板——面板里第一条候选
 * 就是「搜索收藏」，输入关键词后按回车直接打开对应网站。
 * 所以「打字 → 找到 → 打开」这条路径没有变短，只是多了一个入口。
 *
 * ## 为什么全部键盘可操作
 *
 * 面板本身就是键盘入口，必须全程用键盘能走完：
 * ↑↓ 选择、Enter 执行、Esc 关闭。鼠标只是可选项。
 */
export function CommandPalette({
  isOpen,
  bookmarks,
  onClose,
  onNavigate,
  onToggleTheme,
  onAddBookmark,
  onOpenImportExport,
  onVisit,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);

  // 每次打开都重置：上一次残留的关键词会让用户以为面板没响应。
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelected(0);
    }
  }, [isOpen]);

  const commands = useMemo<PaletteItem[]>(
    () => [
      {
        kind: 'command',
        id: 'nav-home',
        label: '转到首页',
        hint: '页面',
        icon: Home,
        run: () => onNavigate('home'),
      },
      {
        kind: 'command',
        id: 'nav-explore',
        label: '转到探索页',
        hint: '页面',
        icon: Compass,
        run: () => onNavigate('explore'),
      },
      {
        kind: 'command',
        id: 'nav-rank',
        label: '转到排行榜',
        hint: '页面',
        icon: Flame,
        run: () => onNavigate('rank'),
      },
      {
        kind: 'command',
        id: 'nav-tags',
        label: '转到标签页',
        hint: '页面',
        icon: Tags,
        run: () => onNavigate('tags'),
      },
      {
        kind: 'command',
        id: 'nav-settings',
        label: '转到设置页',
        hint: '页面',
        icon: Settings,
        run: () => onNavigate('settings'),
      },
      {
        kind: 'command',
        id: 'theme',
        label: '切换深色 / 浅色主题',
        hint: '外观',
        icon: Moon,
        run: () => onToggleTheme(),
      },
      {
        kind: 'command',
        id: 'add',
        label: '新增收藏',
        hint: '操作',
        icon: Plus,
        run: () => onAddBookmark(),
      },
      {
        kind: 'command',
        id: 'import-export',
        label: '导入 / 导出数据',
        hint: '操作',
        icon: Download,
        run: () => onOpenImportExport(),
      },
    ],
    [onNavigate, onToggleTheme, onAddBookmark, onOpenImportExport],
  );

  const items = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();
    const matchedCommands = trimmed
      ? commands.filter(
          (command) =>
            command.label.toLowerCase().includes(trimmed.toLowerCase()) ||
            command.hint.toLowerCase().includes(trimmed.toLowerCase()),
        )
      : commands;
    if (!trimmed) {
      // 没输入关键词时只列命令：几百条收藏会把命令淹没。
      return matchedCommands;
    }
    const matchedBookmarks: PaletteItem[] = bookmarks
      .filter((bookmark) => bookmarkMatches(bookmark, trimmed))
      .slice(0, 20)
      .map((bookmark) => ({
        kind: 'bookmark',
        id: bookmark.id,
        label: bookmark.name,
        hint: formatHost(bookmark.url),
        bookmark,
      }));
    return [...matchedCommands, ...matchedBookmarks];
  }, [commands, query, bookmarks]);

  // 候选变少时把选中项夹回范围内，否则会出现「高亮在第 5 条但只剩 2 条」的怪状态。
  useEffect(() => {
    setSelected((prev) => Math.min(prev, Math.max(items.length - 1, 0)));
  }, [items.length]);

  const run = (item: PaletteItem | undefined) => {
    if (!item) {
      return;
    }
    onClose();
    if (item.kind === 'command') {
      item.run();
      return;
    }
    window.open(item.bookmark.url, '_blank', 'noopener,noreferrer');
    onVisit(item.bookmark.id);
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelected((prev) => Math.min(prev + 1, Math.max(items.length - 1, 0)));
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelected((prev) => Math.max(prev - 1, 0));
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        run(items[selected]);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, items, selected]);

  return (
    <Modal isOpen={isOpen} title="命令面板" onClose={onClose} maxWidthClass="max-w-xl">

      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-tertiary" />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            placeholder="输入命令或搜索收藏…"
            aria-label="命令面板"
            className="stamp-input py-2 pl-9 text-sm shadow-none"
          />
        </div>

        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
          {items.length === 0 && (
            <li className="px-2 py-4 text-center text-sm text-ink-secondary">
              没有匹配的命令或收藏。
            </li>
          )}
          {items.map((item, index) => {
            const Icon = item.kind === 'command' ? item.icon : Star;
            return (
              <li key={`${item.kind}-${item.id}`}>
                <button
                  type="button"
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => run(item)}
                  className={`flex w-full items-center gap-2.5 rounded-lg border-2 px-2.5 py-2 text-left text-sm ${
                    index === selected
                      ? 'border-ink bg-butter text-ink-fixed shadow-stamp-sm'
                      : 'border-transparent text-ink hover:bg-surface'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-bold">{item.label}</span>
                  <span className="shrink-0 font-mono text-xs text-ink-tertiary">{item.hint}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t-2 border-ink pt-2 text-xs text-ink-secondary">
          <span>
            <kbd className="font-mono">↑</kbd> <kbd className="font-mono">↓</kbd> 选择
          </span>
          <span>
            <kbd className="font-mono">Enter</kbd> 执行
          </span>
          <span>
            <kbd className="font-mono">Esc</kbd> 关闭
          </span>
          <span>
            <kbd className="font-mono">?</kbd> 快捷键速查
          </span>
        </p>
      </div>
    </Modal>
  );
}
