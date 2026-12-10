import { ChevronDown, ChevronUp, Download, Settings as SettingsIcon } from 'lucide-react';
import type { BookmarkStore, Category, SnapshotMeta, ToastItem } from '../types';
import { DataSafetyPanel } from './DataSafetyPanel';
import { HOME_MODULE_LABELS, type HomeModuleConfig } from './homeModules';

interface SettingsPageProps {
  store: BookmarkStore;
  categories: Category[];
  countByCategoryId: Map<string, number>;
  tagCount: number;
  snapshots: SnapshotMeta[];
  /** 库文件大小（字节）。 */
  dbBytes: number;
  /** 首页模块的配置（顺序 + 开关）。 */
  homeModules: HomeModuleConfig[];
  onHomeModulesChange: (modules: HomeModuleConfig[]) => void;
  onOpenCategoryManager: () => void;
  onOpenImportExport: () => void;
  onCreateManualSnapshot: () => void;
  onRollback: (meta: SnapshotMeta) => void;
  onDeleteSnapshot: (id: string) => void;
  /** 当前是不是管理员：决定「导出原始库文件」这类敏感入口怎么处理。 */
  isAdmin: boolean;
  /** 游客点了需要管理员的入口时调用：弹管理员登录框。 */
  onRequireAdmin: () => void;
  onNotify: (message: string, tone: ToastItem['tone']) => void;
}

/**
 * 设置页：分类管理、导入导出、首页模块、数据安全。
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
  dbBytes,
  homeModules,
  onHomeModulesChange,
  onOpenCategoryManager,
  onOpenImportExport,
  onCreateManualSnapshot,
  onRollback,
  onDeleteSnapshot,
  isAdmin,
  onRequireAdmin,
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
          管理分类、导入导出数据。数据保存在服务端硬盘上的数据库里。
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

      {/* 首页模块 */}
      <section className="stamp-card mb-5 p-5">
        <h2 className="text-lg font-extrabold">首页模块</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          调整首页下半部分显示哪些卡片、它们的先后顺序。
          <strong>隐藏只是不显示，数据不会丢</strong>——重新打开就能恢复。
        </p>
        <ul className="mt-4 flex flex-col gap-2">
          {homeModules.map((module, index) => {
            const label = HOME_MODULE_LABELS[module.id];
            const enabledCount = homeModules.filter((item) => item.enabled).length;
            const isLastEnabled = module.enabled && enabledCount === 1;
            return (
              <li
                key={module.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-ink bg-surface px-3 py-2"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={module.enabled}
                    disabled={isLastEnabled}
                    onChange={(event) =>
                      onHomeModulesChange(
                        homeModules.map((item) =>
                          item.id === module.id
                            ? { ...item, enabled: event.target.checked }
                            : item,
                        ),
                      )
                    }
                    className="mt-0.5 shrink-0 accent-coral"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-extrabold">{label.name}</span>
                    <span className="mt-0.5 block text-xs text-ink-secondary">{label.hint}</span>
                  </span>
                </label>
                <span className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => {
                      const next = [...homeModules];
                      [next[index - 1], next[index]] = [next[index], next[index - 1]];
                      onHomeModulesChange(next);
                    }}
                    aria-label={`把 ${label.name} 上移`}
                    className="stamp-icon-btn disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={index === homeModules.length - 1}
                    onClick={() => {
                      const next = [...homeModules];
                      [next[index + 1], next[index]] = [next[index], next[index + 1]];
                      onHomeModulesChange(next);
                    }}
                    aria-label={`把 ${label.name} 下移`}
                    className="stamp-icon-btn disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        {homeModules.filter((item) => item.enabled).length === 1 && (
          <p className="mt-2 text-xs text-ink-tertiary">
            至少要留一个模块，否则首页就空了。
          </p>
        )}
      </section>

      {/* 数据安全 */}
      <DataSafetyPanel
        store={store}
        snapshots={snapshots}
        dbBytes={dbBytes}
        onCreateManualSnapshot={onCreateManualSnapshot}
        onRollback={onRollback}
        onDeleteSnapshot={onDeleteSnapshot}
        isAdmin={isAdmin}
        onRequireAdmin={onRequireAdmin}
        onNotify={onNotify}
      />
    </div>
  );
}
