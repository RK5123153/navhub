import { Download, Settings as SettingsIcon } from 'lucide-react';
import type { BookmarkStore, Category, SnapshotMeta, ToastItem } from '../types';
import { DataSafetyPanel } from './DataSafetyPanel';

interface SettingsPageProps {
  store: BookmarkStore;
  categories: Category[];
  countByCategoryId: Map<string, number>;
  tagCount: number;
  snapshots: SnapshotMeta[];
  snapshotSupported: boolean;
  onOpenCategoryManager: () => void;
  onOpenImportExport: () => void;
  onCreateManualSnapshot: () => void;
  onRollback: (meta: SnapshotMeta) => void;
  onDeleteSnapshot: (key: string) => void;
  onNotify: (message: string, tone: ToastItem['tone']) => void;
}

/**
 * 设置页：分类管理、导入导出、数据安全。
 *
 * 入口独立成页而不是留在顶栏：这些功能低频且会打断浏览，
 * 放顶栏会持续占用视觉注意力。
 */
export function SettingsPage({
  store,
  categories,
  countByCategoryId,
  tagCount,
  snapshots,
  snapshotSupported,
  onOpenCategoryManager,
  onOpenImportExport,
  onCreateManualSnapshot,
  onRollback,
  onDeleteSnapshot,
  onNotify,
}: SettingsPageProps) {
  const totalVisits = store.bookmarks.reduce((sum, item) => sum + item.visits, 0);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 md:px-8">
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-3xl font-extrabold tracking-tight md:text-4xl">
          <SettingsIcon className="h-7 w-7" />
          设置
        </h1>
        <p className="mt-1.5 text-sm text-ink-secondary">
          管理分类、导入导出数据。所有数据都保存在当前浏览器里。
        </p>
      </div>

      {/* 数据概览 */}
      <section className="stamp-card mb-5 p-5">
        <h2 className="text-lg font-extrabold">数据概览</h2>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            { label: '收藏', value: store.bookmarks.length },
            { label: '分类', value: categories.length },
            { label: '标签', value: tagCount },
            { label: '累计访问', value: totalVisits },
          ].map((stat) => (
            <div key={stat.label}>
              <dd className="font-mono text-2xl font-extrabold tabular-nums">
                {stat.value.toLocaleString()}
              </dd>
              <dt className="mt-0.5 text-xs font-bold text-ink-secondary">{stat.label}</dt>
            </div>
          ))}
        </dl>
      </section>

      {/* 分类管理 */}
      <section className="stamp-card mb-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold">分类管理</h2>
            <p className="mt-1 text-sm text-ink-secondary">
              新增、重命名或删除分类。删除分类时，它下面的收藏会移入「未分类」。
            </p>
          </div>
          <button
            type="button"
            className="stamp-btn stamp-btn-butter shrink-0"
            onClick={onOpenCategoryManager}
          >
            <SettingsIcon className="h-4 w-4" />
            管理分类
          </button>
        </div>
        <ul className="mt-4 flex flex-wrap gap-2">
          {categories.map((category) => (
            <li
              key={category.id}
              className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink bg-surface px-3 py-1 text-sm font-bold"
            >
              {category.name}
              <span className="font-mono text-xs tabular-nums text-ink-tertiary">
                {countByCategoryId.get(category.id) ?? 0}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* 导入导出 */}
      <section className="stamp-card mb-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold">导入 / 导出</h2>
            <p className="mt-1 text-sm text-ink-secondary">
              导出完整备份，或从备份文件 / 浏览器书签 HTML 导入。
              导入前会先给你看清单，确认后才会写入。
            </p>
          </div>
          <button
            type="button"
            className="stamp-btn stamp-btn-primary shrink-0"
            onClick={onOpenImportExport}
          >
            <Download className="h-4 w-4" />
            导入 / 导出
          </button>
        </div>
      </section>

      {/* 数据安全 */}
      <DataSafetyPanel
        store={store}
        snapshots={snapshots}
        snapshotSupported={snapshotSupported}
        onCreateManualSnapshot={onCreateManualSnapshot}
        onRollback={onRollback}
        onDeleteSnapshot={onDeleteSnapshot}
        onNotify={onNotify}
      />
    </div>
  );
}
