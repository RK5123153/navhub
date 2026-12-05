import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Folder, Info } from 'lucide-react';
import { MAX_BOOKMARKS_HARD } from '../constants';
import type { BookmarkStore, ImportMode, ImportReport, ScanResult, SkipReason } from '../types';
import { materializeImport } from '../utils/importMaterialize';
import { normalizeUrl } from '../utils/url';
import { Modal } from './Modal';

/** 跳过原因 → 用户看得懂的说明。 */
const SKIP_LABELS: Record<SkipReason, string> = {
  'unsupported-protocol': '不是 http/https 链接（浏览器内部页、邮件、本地文件等）',
  'empty-title': '没有标题',
  'invalid-url': '网址不合法',
  'url-too-long': '网址过长（超过 2048 字符）',
  'duplicate-in-file': '文件内重复（同一网址出现多次）',
  'duplicate-existing': '已存在于当前数据中',
  'over-limit': `超出上限（最多 ${MAX_BOOKMARKS_HARD} 条）`,
  'folder-unselected': '所在文件夹未勾选',
};

interface ImportPreviewProps {
  isOpen: boolean;
  scan: ScanResult;
  /** 当前已有的完整 store：合并模式需要它做判重与分类复用。 */
  current: BookmarkStore;
  /** 当前数据是否仍是内置示例（决定默认模式）。 */
  isPristineSeed: boolean;
  /**
   * 导入来源。
   *
   * - `html`：浏览器书签，走「扫描 → 物化」，文件夹选择与条数上限都有意义。
   * - `backup`：本应用导出的备份，**原样恢复**（无损），因此不提供文件夹选择
   *   ——挑一部分恢复会让「备份 = 完整快照」这件事变得含糊，且物化路径会丢元数据。
   */
  variant?: 'html' | 'backup';
  onConfirm: (result: { store: BookmarkStore; report: ImportReport; mode: ImportMode }) => void;
  onCancel: () => void;
}

/**
 * 导入预览：让用户在**写入之前**看清会发生什么。
 *
 * 旧实现直接「解析成功就弹确认框问要不要覆盖」，用户看不到：
 * 文件里有多少条、有多少会被跳过、覆盖会丢掉什么。
 * 现在分三步：看清单 → 选模式 → 选文件夹（超限时）。
 */
export function ImportPreview({
  isOpen,
  scan,
  current,
  isPristineSeed,
  variant = 'html',
  onConfirm,
  onCancel,
}: ImportPreviewProps) {
  const importable = useMemo(() => scan.links.filter((link) => link.skip === null), [scan.links]);
  const preSkipped = useMemo(() => {
    const counts = new Map<SkipReason, number>();
    for (const link of scan.links) {
      if (link.skip) {
        counts.set(link.skip, (counts.get(link.skip) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [scan.links]);

  // 合并模式的最终条数 = 现有 + 新增（去重后）。这里用上限做粗略判断，
  // 真实结果由 materializeImport 精确计算并在报告里给出。
  const exceedsLimit = importable.length + current.bookmarks.length > MAX_BOOKMARKS_HARD;

  // 首次导入（当前只有示例数据）默认「覆盖」——把示例换成自己的书签是用户的本意。
  // 非首次默认「合并」——默认覆盖会静默丢掉用户已有数据。
  const [mode, setMode] = useState<ImportMode>(isPristineSeed ? 'replace' : 'merge');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(scan.folders.map((f) => f.id)));

  /**
   * 按钮上显示的条数。
   *
   * 必须扣掉「与已有数据重复」与「超出上限」的部分，否则合并模式下会出现
   * 「合并导入（100 条）」但实际导入 0 条的误导——用户会以为成功了。
   */
  const selectedCount = useMemo(() => {
    const chosen = importable.filter((link) => !link.folderId || selected.has(link.folderId));
    if (mode === 'replace') {
      return Math.min(chosen.length, MAX_BOOKMARKS_HARD);
    }
    const existingUrls = new Set(current.bookmarks.map((bookmark) => normalizeUrl(bookmark.url)));
    const fresh = chosen.filter((link) => !existingUrls.has(link.url));
    return Math.max(0, Math.min(fresh.length, MAX_BOOKMARKS_HARD - current.bookmarks.length));
  }, [importable, selected, mode, current.bookmarks]);

  const toggleFolder = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(scan.folders.map((f) => f.id)));
  const selectNone = () => setSelected(new Set());

  const handleConfirm = () => {
    const result = materializeImport(scan, {
      mode,
      current,
      selectedFolderIds: selected.size === scan.folders.length ? null : selected,
      limit: MAX_BOOKMARKS_HARD,
    });
    onConfirm({ ...result, mode });
  };

  return (
    <Modal isOpen={isOpen} title="导入预览" onClose={onCancel} maxWidthClass="max-w-2xl">
      <div className="flex flex-col gap-4">
        {/* 清单 */}
        <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
          <h3 className="text-sm font-extrabold">文件里有什么</h3>
          <dl className="mt-3 grid grid-cols-3 gap-3">
            <div>
              <dd className="font-mono text-2xl font-extrabold tabular-nums">{scan.discovered}</dd>
              <dt className="text-xs font-bold text-ink-secondary">发现的链接</dt>
            </div>
            <div>
              <dd className="font-mono text-2xl font-extrabold tabular-nums text-coral">
                {importable.length}
              </dd>
              <dt className="text-xs font-bold text-ink-secondary">可导入</dt>
            </div>
            <div>
              <dd className="font-mono text-2xl font-extrabold tabular-nums">
                {scan.discovered - importable.length}
              </dd>
              <dt className="text-xs font-bold text-ink-secondary">会被跳过</dt>
            </div>
          </dl>

          {preSkipped.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1 border-t-2 border-ink pt-3">
              {preSkipped.map(([reason, count]) => (
                <li key={reason} className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="text-ink-secondary">{SKIP_LABELS[reason]}</span>
                  <span className="font-mono font-bold tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 模式选择 */}
        <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
          <h3 className="text-sm font-extrabold">怎么导入</h3>
          <div className="mt-3 flex flex-col gap-2">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border-2 border-ink bg-surface p-3">
              <input
                type="radio"
                name="import-mode"
                checked={mode === 'replace'}
                onChange={() => setMode('replace')}
                className="mt-0.5 shrink-0 accent-coral"
              />
              <span className="text-sm">
                <strong className="font-extrabold">替换当前数据</strong>
                <span className="mt-0.5 block text-xs text-ink-secondary">
                  丢弃现有 {current.bookmarks.length} 个收藏，换成文件里的内容。
                  {isPristineSeed ? '（当前是示例数据，推荐）' : ''}
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border-2 border-ink bg-surface p-3">
              <input
                type="radio"
                name="import-mode"
                checked={mode === 'merge'}
                onChange={() => setMode('merge')}
                className="mt-0.5 shrink-0 accent-coral"
              />
              <span className="text-sm">
                <strong className="font-extrabold">合并到当前数据</strong>
                <span className="mt-0.5 block text-xs text-ink-secondary">
                  保留现有 {current.bookmarks.length} 个收藏，只加入不重复的。
                  网址完全相同的会被跳过。
                </span>
              </span>
            </label>
          </div>
          {variant === 'backup' && (
            <p className="mt-3 flex items-start gap-2 rounded-lg border-2 border-ink bg-surface p-3 text-xs text-ink-secondary">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                这是你导出的完整备份：备注、标签、常用标记、访问次数与分类层级都会
                <strong>原样恢复</strong>，不会因为导入而丢失。
              </span>
            </p>
          )}
          {mode === 'replace' && current.bookmarks.length > 0 && !isPristineSeed && (
            <p className="mt-3 flex items-start gap-2 rounded-lg border-2 border-ink bg-coral p-3 text-xs font-bold text-ink-fixed">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                替换会丢掉你现有的 {current.bookmarks.length} 个收藏和整理好的分类。
                导入前会自动存一份撤销点，出错了可以回滚。
              </span>
            </p>
          )}
        </section>

        {/*
          超出上限的提示必须独立于「文件夹选择」区块。
          早期它被包在 `{scan.folders.length > 1 && ...}` 里面，于是单文件夹的
          8000 条书签在预览阶段**完全看不到任何提示**，确认后静默截断到 7000——
          用户只有在导入完成的报告里才会发现少了 1000 条。
        */}
        {exceedsLimit && variant === 'html' && (
          <p className="flex items-start gap-2 rounded-lg border-2 border-ink bg-butter p-3 text-xs font-bold text-ink-fixed">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              文件里的内容超过 {MAX_BOOKMARKS_HARD} 条上限。
              {scan.folders.length > 1
                ? '请取消勾选不需要的文件夹，或只导入一部分。'
                : '超出部分会被跳过，导入完成后会在报告里列出。'}
            </span>
          </p>
        )}

        {/* 文件夹选择：只有超过上限或用户想精简时才需要。备份恢复不提供——它是完整快照。 */}
        {variant === 'html' && scan.folders.length > 1 && (
          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">
                选择文件夹（已选 {selectedCount} 条）
              </h3>
              <div className="flex gap-2">
                <button type="button" className="stamp-btn stamp-btn-ghost px-2 py-0.5 text-xs" onClick={selectAll}>
                  全选
                </button>
                <button type="button" className="stamp-btn stamp-btn-ghost px-2 py-0.5 text-xs" onClick={selectNone}>
                  全不选
                </button>
              </div>
            </div>
            <ul className="mt-3 flex max-h-52 flex-col gap-1 overflow-y-auto">
              {scan.folders.map((folder) => (
                <li key={folder.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-surface">
                    <input
                      type="checkbox"
                      checked={selected.has(folder.id)}
                      onChange={() => toggleFolder(folder.id)}
                      className="shrink-0 accent-coral"
                    />
                    <Folder className="h-3.5 w-3.5 shrink-0 text-ink-tertiary" />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {folder.path.join(' / ')}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-ink-tertiary">
                      {folder.totalCount}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="stamp-btn stamp-btn-primary"
            onClick={handleConfirm}
            disabled={selectedCount === 0}
          >
            {mode === 'replace' ? '替换并导入' : '合并导入'}（{selectedCount} 条）
          </button>
        </div>      </div>
    </Modal>
  );
}

interface ImportResultProps {
  isOpen: boolean;
  report: ImportReport;
  onClose: () => void;
}

/**
 * 导入结果报告。
 *
 * 核心是那个**可以验算的等式**：`发现 = 成功 + 跳过`。
 * 用户能自己核对，就不会怀疑「有东西被悄悄吞了」。
 */
export function ImportResultDialog({ isOpen, report, onClose }: ImportResultProps) {
  const entries = (Object.entries(report.skipped) as [SkipReason, number][])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  const isBalanced = report.discovered === report.imported + report.skippedTotal;

  return (
    <Modal isOpen={isOpen} title="导入完成" onClose={onClose} maxWidthClass="max-w-lg">
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-ink-fixed">
            <CheckCircle2 className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-extrabold">成功导入 {report.imported} 个收藏</p>
            <p className="mt-0.5 text-xs text-ink-secondary">
              新建 {report.createdCategories} 个分类
              {report.uncategorized > 0 && `，${report.uncategorized} 条归入「未分类」`}
            </p>
          </div>
        </div>

        {/* 可验算的等式 */}
        <section className="rounded-lg border-2 border-ink bg-page p-3 shadow-stamp-sm">
          <p className="font-mono text-xs text-ink-secondary">
            文件里发现 <strong className="text-ink">{report.discovered}</strong> 条 =
            导入 <strong className="text-ink">{report.imported}</strong> 条 + 跳过{' '}
            <strong className="text-ink">{report.skippedTotal}</strong> 条
          </p>
          {!isBalanced && (
            <p className="mt-2 text-xs font-bold text-coral">
              计数不一致，这不应该发生。请导出备份并反馈这个问题。
            </p>
          )}
          {entries.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1 border-t-2 border-ink pt-2">
              {entries.map(([reason, count]) => (
                <li key={reason} className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="text-ink-secondary">{SKIP_LABELS[reason]}</span>
                  <span className="font-mono font-bold tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {report.skippedFolders.length > 0 && (
          <p className="rounded-lg border-2 border-ink bg-butter p-3 text-xs font-bold text-ink-fixed">
            因超出上限，以下文件夹的内容没有导入：
            {report.skippedFolders.join('、')}
          </p>
        )}

        {report.unrecognizedRoots.length > 0 && (
          <p className="flex items-start gap-2 text-xs text-ink-secondary">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              这些顶层文件夹不是常见的浏览器书签栏，已按普通文件夹处理：
              {report.unrecognizedRoots.join('、')}
            </span>
          </p>
        )}

        <div className="flex justify-end">
          <button type="button" className="stamp-btn stamp-btn-primary" onClick={onClose}>
            知道了
          </button>
        </div>
      </div>
    </Modal>
  );
}
