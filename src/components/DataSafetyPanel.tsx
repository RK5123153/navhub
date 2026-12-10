import { Database, Download, History, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import type { BookmarkStore, SnapshotMeta, ToastItem } from '../types';
import { reasonLabel } from '../types';
import { formatBytes } from '../utils/storage';

interface DataSafetyPanelProps {
  store: BookmarkStore;
  snapshots: SnapshotMeta[];
  /** 库文件大小（字节）：服务端给的真实值，不是估算。 */
  dbBytes: number;
  onCreateManualSnapshot: () => void;
  onRollback: (meta: SnapshotMeta) => void;
  onDeleteSnapshot: (id: string) => void;
  /** 当前是不是管理员：决定「导出原始库文件」怎么处理。 */
  isAdmin: boolean;
  /** 游客点了需要管理员的入口时调用：弹管理员登录框。 */
  onRequireAdmin: () => void;
  onNotify: (message: string, tone: ToastItem['tone']) => void;
}

/**
 * 数据安全面板：把「数据会不会丢」这件事如实告诉用户，并给出可行的手段。
 *
 * 改造前这里显示的是「浏览器存储占用百分比」和一大段关于 Safari ITP、
 * 隐私模式、清缓存的告警——因为数据就躺在 localStorage 里。
 * 现在数据在服务端硬盘上的 SQLite 文件里，那些告警**已经不适用**了：
 * 清浏览器数据不会碰到数据库，Safari 也不会再清理它。
 *
 * 面板分四段：**收藏库**（现状）、**快照备份**（存一份）、**恢复历史快照**（回到某一刻）、
 * **数据会怎么丢**（风险告知）、**导出原始库文件**（交给开发者分析）。
 *
 * 快照与恢复都是写操作，只有管理员能做；游客点它们会被闸门拦下并弹登录框。
 */
export function DataSafetyPanel({
  store,
  snapshots,
  dbBytes,
  onCreateManualSnapshot,
  onRollback,
  onDeleteSnapshot,
  isAdmin,
  onRequireAdmin,
  onNotify,
}: DataSafetyPanelProps) {
  const lastSnapshotAt = snapshots[0]?.createdAt ?? null;

  /**
   * 导出原始库文件。
   *
   * **只有管理员能下载**：那个 .db 里含 `sessions` 表，游客拿到就等于
   * 拿到了管理员凭证。所以这里是按钮而不是链接——先判权限再发起请求，
   * 免得游客点下去得到一个 401 的空白下载。
   */
  const handleExportRaw = () => {
    if (!isAdmin) {
      onRequireAdmin();
      return;
    }
    onNotify('正在下载原始库文件。', 'info');
    window.location.href = '/api/export/raw';
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 库文件 */}
      <section className="stamp-card p-5">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <Database className="h-5 w-5" />
          收藏库
        </h2>
        <div className="mt-3 flex items-baseline justify-between gap-2">
          <span className="font-mono text-2xl font-extrabold tabular-nums">
            {formatBytes(dbBytes)}
          </span>
          <span className="font-mono text-xs text-ink-tertiary">
            {store.bookmarks.length} 个收藏 · {store.categories.length} 个分类
          </span>
        </div>
        <p className="mt-2 text-xs text-ink-secondary">
          数据保存在服务端硬盘上的 SQLite 文件里，浏览器清缓存不会影响它。
        </p>
      </section>

      {/* 快照备份 */}
      <section className="stamp-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold">
              <History className="h-5 w-5" />
              快照备份
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              存下当前这一刻的收藏与分类，误操作后可以回到这里。
              导入覆盖、批量删除之前也会自动存一份。
            </p>
          </div>
          <button
            type="button"
            className="stamp-btn stamp-btn-butter shrink-0"
            onClick={onCreateManualSnapshot}
          >
            立即存一份
          </button>
        </div>

        <p className="mt-3 rounded-lg border-2 border-ink bg-page p-3 text-xs text-ink-secondary">
          快照存的是<strong className="text-ink">增量</strong>：只记录相对上一次变化的部分，
          所以占用很小。最多保留 3 份——手动 2 份、自动 1 份，
          手动存的那份不会被自动备份挤掉。
        </p>

        {lastSnapshotAt !== null ? (
          <p className="mt-3 text-xs text-ink-secondary">
            最近一次：{new Date(lastSnapshotAt).toLocaleString('zh-CN')}
          </p>
        ) : (
          <p className="mt-3 text-xs text-ink-secondary">
            还没有快照。做一次导入或批量删除时会自动创建。
          </p>
        )}
      </section>

      {/* 恢复历史快照 */}
      <section className="stamp-card p-5">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <RotateCcw className="h-5 w-5" />
          恢复历史快照
        </h2>
        <p className="mt-1 text-sm text-ink-secondary">
          恢复会把收藏、分类、标签一起还原到那一刻的样子，访问次数也会跟着回退。
        </p>

        {snapshots.length === 0 ? (
          <p className="mt-3 text-sm text-ink-secondary">还没有可恢复的快照。</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-2">
            {snapshots.map((meta) => (
              <li
                key={meta.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-ink bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold">{reasonLabel(meta.reason)}</p>
                  <p className="font-mono text-xs text-ink-tertiary">
                    {new Date(meta.createdAt).toLocaleString('zh-CN')} · {meta.bookmarkCount} 个收藏 ·{' '}
                    {formatBytes(meta.bytes)}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className="stamp-btn stamp-btn-ghost px-2 py-1 text-xs"
                    onClick={() => onRollback(meta)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    恢复
                  </button>
                  <button
                    type="button"
                    className="stamp-btn stamp-btn-ghost px-2 py-1 text-xs"
                    onClick={() => onDeleteSnapshot(meta.id)}
                    aria-label="删除这个快照"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 风险告知：必须显眼，不得折叠或用小字 */}
      <section className="stamp-card border-4 p-5">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <ShieldCheck className="h-5 w-5 text-coral" />
          数据会怎么丢
        </h2>
        <div className="mt-3 flex flex-col gap-3 text-sm">
          <div className="rounded-lg border-2 border-ink bg-butter p-3">
            <p className="font-extrabold text-ink-fixed">数据存在服务端的数据库文件里</p>
            <p className="mt-1 text-ink-fixed">
              收藏不在浏览器里。清理浏览器数据、换浏览器、换电脑，都不会让它消失。
              <strong>
                但服务停机、磁盘损坏，或整个 data 目录被删掉时，数据会一起丢失。
              </strong>
              唯一在这种情况下还能拿回来的副本，是定期导出的备份文件。
            </p>
          </div>

          <ul className="flex flex-col gap-2">
            <li className="rounded-lg border-2 border-ink bg-surface p-3">
              <strong className="font-extrabold">后端没启动</strong>
              <p className="mt-1 text-xs text-ink-secondary">
                这时页面只能读浏览器里的缓存，改不动数据。重新启动服务即可恢复。
              </p>
            </li>
            <li className="rounded-lg border-2 border-ink bg-surface p-3">
              <strong className="font-extrabold">快照与主库在同一个目录</strong>
              <p className="mt-1 text-xs text-ink-secondary">
                磁盘损坏或误删目录时，快照和主库会一起丢失。
                把备份导到另一块磁盘上才有兜底。
              </p>
            </li>
            <li className="rounded-lg border-2 border-ink bg-surface p-3">
              <strong className="font-extrabold">局域网内口令是明文传输的</strong>
              <p className="mt-1 text-xs text-ink-secondary">
                只在可信网络里使用。跨不可信网络请走 Tailscale / WireGuard，或自签 HTTPS。
              </p>
            </li>
          </ul>
        </div>
      </section>

      {/* 原始库文件导出：数据出问题时可以把文件交给开发者分析 */}
      <section className="stamp-card p-5">
        <h2 className="text-lg font-extrabold">导出原始库文件</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          直接下载服务端那份 SQLite 文件（.db）。数据出问题时，把它交给开发者分析用。
        </p>
        <p className="mt-1 text-xs text-ink-tertiary">
          仅管理员可下载：这个文件里含管理员的会话凭证。
        </p>
        <button
          type="button"
          className="stamp-btn stamp-btn-ghost mt-3 inline-flex"
          onClick={handleExportRaw}
        >
          <Download className="h-4 w-4" />
          下载 navhub.db
        </button>
      </section>
    </div>
  );
}
