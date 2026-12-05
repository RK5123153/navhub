import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, History, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { CORRUPT_STORAGE_KEY, MAX_BOOKMARKS, STORAGE_QUOTA_CHARS, STORAGE_WARN_RATIO } from '../constants';
import type { BookmarkStore, SnapshotMeta, ToastItem } from '../types';
import { downloadText } from '../utils/backup';
import { probeStorageHealth, type StorageHealth } from '../utils/persistence';
import { formatChars, measureTotalChars, readRaw, usageRatio } from '../utils/storage';
import { reasonLabel } from '../utils/snapshot';

interface DataSafetyPanelProps {
  store: BookmarkStore;
  snapshots: SnapshotMeta[];
  snapshotSupported: boolean;
  onCreateManualSnapshot: () => void;
  onRollback: (meta: SnapshotMeta) => void;
  onDeleteSnapshot: (key: string) => void;
  onNotify: (message: string, tone: ToastItem['tone']) => void;
}

/**
 * 数据安全面板：把「数据会不会丢」这件事如实告诉用户，并给出可行的手段。
 *
 * 三块内容：
 * 1. 存储占用与撤销点（当前状态）
 * 2. 持久性风险告知（**不得折叠或用小字** —— 静默丢失是产品诚信问题）
 * 3. 损坏数据抢救入口
 */
export function DataSafetyPanel({
  store,
  snapshots,
  snapshotSupported,
  onCreateManualSnapshot,
  onRollback,
  onDeleteSnapshot,
  onNotify,
}: DataSafetyPanelProps) {
  const [chars, setChars] = useState(() => measureTotalChars());
  const [health, setHealth] = useState<StorageHealth | null>(null);

  const refresh = useCallback(() => setChars(measureTotalChars()), []);

  useEffect(() => {
    let cancelled = false;
    probeStorageHealth().then((result) => {
      if (!cancelled) {
        setHealth(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 快照列表变化时刷新占用。
  useEffect(() => {
    refresh();
  }, [snapshots, refresh]);

  const ratio = usageRatio(chars);
  // 用常量而不是硬编码 0.8：阈值调整时这里必须跟着变，否则设置页的「接近上限」
  // 提示会与 isNearQuota() 的判定各说各话。
  const isNearQuota = ratio >= STORAGE_WARN_RATIO;
  const hasCorrupt = readRaw(CORRUPT_STORAGE_KEY) !== null;

  const handleDownloadCorrupt = () => {
    const raw = readRaw(CORRUPT_STORAGE_KEY);
    if (!raw) {
      onNotify('没有找到损坏数据的备份。', 'info');
      return;
    }
    downloadText(raw, `navhub-corrupt-${new Date().toISOString().slice(0, 10)}.json`);
    onNotify('已下载损坏的原始数据。', 'success');
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 存储占用 */}
      <section className="stamp-card p-5">
        <h2 className="text-lg font-extrabold">存储占用</h2>
        <div className="mt-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl font-extrabold tabular-nums">
              {(ratio * 100).toFixed(1)}%
            </span>
            <span className="font-mono text-xs text-ink-tertiary">
              {formatChars(chars)} / {formatChars(STORAGE_QUOTA_CHARS)}
            </span>
          </div>
          <div className="mt-2 h-3 w-full overflow-hidden rounded-full border-2 border-ink bg-surface">
            <div
              className={`h-full transition-all ${isNearQuota ? 'bg-coral' : 'bg-butter'}`}
              style={{ width: `${Math.min(100, ratio * 100)}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-ink-secondary">
            {store.bookmarks.length} 个收藏 · 建议上限 {MAX_BOOKMARKS} 条
            {isNearQuota && ' · 已接近浏览器存储上限，请导出备份'}
          </p>
        </div>
      </section>

      {/* 撤销点 */}
      <section className="stamp-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold">
              <History className="h-5 w-5" />
              撤销点
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              导入覆盖、批量删除、恢复预置之前会自动存一份。误操作可以一键回滚。
            </p>
          </div>
          {snapshotSupported && (
            <button
              type="button"
              className="stamp-btn stamp-btn-butter shrink-0"
              onClick={onCreateManualSnapshot}
            >
              立即存一份
            </button>
          )}
        </div>

        {!snapshotSupported ? (
          <p className="mt-3 rounded-lg border-2 border-ink bg-butter p-3 text-xs font-bold text-ink-fixed">
            当前浏览器不支持撤销点（需要较新的浏览器）。请更频繁地导出备份。
          </p>
        ) : snapshots.length === 0 ? (
          <p className="mt-3 text-sm text-ink-secondary">还没有撤销点。做一次导入或批量删除时会自动创建。</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-2">
            {snapshots.map((meta) => (
              <li
                key={meta.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-ink bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold">{reasonLabel(meta.reason)}</p>
                  <p className="font-mono text-xs text-ink-tertiary">
                    {new Date(meta.createdAt).toLocaleString('zh-CN')} · {meta.bookmarkCount} 个收藏 ·{' '}
                    {formatChars(meta.chars)}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className="stamp-btn stamp-btn-ghost px-2 py-1 text-xs"
                    onClick={() => onRollback(meta)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    回滚
                  </button>
                  <button
                    type="button"
                    className="stamp-btn stamp-btn-ghost px-2 py-1 text-xs"
                    onClick={() => onDeleteSnapshot(meta.key)}
                    aria-label="删除这个撤销点"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 持久性风险告知：必须显眼，不得折叠或用小字 */}
      <section className="stamp-card border-4 p-5">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <AlertTriangle className="h-5 w-5 text-coral" />
          你的数据可能什么时候丢
        </h2>
        <div className="mt-3 flex flex-col gap-3 text-sm">
          <div className="rounded-lg border-2 border-ink bg-butter p-3">
            <p className="font-extrabold text-ink-fixed">先说结论：书签本身不会真的丢</p>
            <p className="mt-1 text-ink-fixed">
              你电脑上的 bookmarks.html 还在，网页收藏重新导入一次就能恢复。
              <strong>真正会丢的是你花时间加的备注、标签和分类整理。</strong>
              所以请定期点「导出备份」。
            </p>
          </div>

          <ul className="flex flex-col gap-2">
            {health && !health.writable && (
              <li className="rounded-lg border-2 border-ink bg-coral p-3 font-bold text-ink-fixed">
                你正在使用隐私/无痕模式：所有修改在关闭标签页后立即消失，且无法保存。
              </li>
            )}
            {health?.platform === 'ios' && health.surface !== 'installed' && (
              <li className="rounded-lg border-2 border-ink bg-surface p-3">
                <strong className="font-extrabold">iPhone / iPad：7 天不用会被系统清空</strong>
                <p className="mt-1 text-xs text-ink-secondary">
                  Safari（含 iOS 上的 Chrome、Edge、夸克等所有浏览器）在连续 7 个使用日
                  没有与本站交互后，会清除全部本地存储，且<strong>没有任何提示</strong>。
                  「打开扫一眼就走」不算交互。请定期导出备份。
                </p>
              </li>
            )}
            {health?.isIsolatedEmpty && (
              <li className="rounded-lg border-2 border-ink bg-coral p-3">
                <strong className="font-extrabold text-ink-fixed">
                  这是独立的存储空间，别处的数据不会出现在这里
                </strong>
                <p className="mt-1 text-xs text-ink-fixed">
                  从主屏幕打开的应用与 Safari 是两个互不相通的存储空间。
                  如果你之前在 Safari 里导入过书签，需要在那里导出备份，再从这里导入。
                </p>
              </li>
            )}
            <li className="rounded-lg border-2 border-ink bg-surface p-3">
              <strong className="font-extrabold">清理浏览器数据 / 换设备</strong>
              <p className="mt-1 text-xs text-ink-secondary">
                数据只存在当前浏览器里。换电脑、换浏览器、清除浏览数据都会丢失，
                不会有任何提示。
              </p>
            </li>
          </ul>

          {health?.persisted === true && (
            <p className="flex items-start gap-2 text-xs text-ink-secondary">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                浏览器已授予本站持久化存储许可，降低了被自动清理的概率。
                但这<strong>不是绝对保证</strong>——请仍然定期导出备份。
              </span>
            </p>
          )}
        </div>
      </section>

      {/* 损坏数据抢救 */}
      {hasCorrupt && (
        <section className="stamp-card border-4 border-coral p-5">
          <h2 className="text-lg font-extrabold">有损坏的数据待抢救</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            上次启动时发现本地数据损坏，原始内容已保留。
            <strong>不要清空浏览器存储</strong>，否则它会一起消失。
          </p>
          <button
            type="button"
            className="stamp-btn stamp-btn-primary mt-3"
            onClick={handleDownloadCorrupt}
          >
            <Download className="h-4 w-4" />
            下载损坏的原始数据
          </button>
        </section>
      )}
    </div>
  );
}
