import { useEffect, useState } from 'react';
import { Activity, TrendingUp } from 'lucide-react';
import { fetchStats, type Stats } from '../api/endpoints';

/**
 * 访问统计：近 30 天的趋势、分类分布、Top 收藏。
 *
 * 数据来自服务端的 visit_log（每次访问一条明细），不是 visits 字段的累加值——
 * 后者只有总数，给不出「哪天访问得多」。
 *
 * 趋势图用简单的柱状条实现，不引图表库：三十根柱子用 flex 就能画出来，
 * 为此多一个依赖不值得。
 */
export function StatsCard() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchStats(30)
      .then((result) => {
        if (!cancelled) {
          setStats(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (hasFailed) {
    return (
      <article className="stamp-card p-5">
        <h3 className="flex items-center gap-2 text-lg font-extrabold">
          <Activity className="h-5 w-5" />
          访问统计
        </h3>
        <p className="mt-2 text-sm text-ink-secondary">暂时读不到统计数据（可能正离线）。</p>
      </article>
    );
  }

  if (!stats) {
    return (
      <article className="stamp-card p-5">
        <h3 className="flex items-center gap-2 text-lg font-extrabold">
          <Activity className="h-5 w-5" />
          访问统计
        </h3>
        <p className="mt-2 font-mono text-sm text-ink-tertiary">正在读取…</p>
      </article>
    );
  }

  const peak = Math.max(1, ...stats.daily.map((day) => day.count));
  const categoryPeak = Math.max(1, ...stats.byCategory.map((item) => item.count));

  return (
    <article className="stamp-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-extrabold">
          <Activity className="h-5 w-5" />
          访问统计
        </h3>
        <p className="font-mono text-xs tabular-nums text-ink-tertiary">
          近 {stats.days} 天共 <span className="font-bold text-ink-secondary">{stats.total}</span> 次访问
        </p>
      </div>

      {/* 趋势：三十根柱子 */}
      <div className="mt-4 flex h-24 items-end gap-[3px]" role="img" aria-label="近 30 天访问趋势">
        {stats.daily.map((day) => (
          <div
            key={day.date}
            title={`${day.date}：${day.count} 次`}
            className="min-h-[2px] flex-1 rounded-t-sm bg-coral"
            style={{ height: `${Math.max(4, (day.count / peak) * 100)}%` }}
          />
        ))}
      </div>
      <p className="mt-1 flex justify-between font-mono text-[11px] text-ink-tertiary">
        <span>{stats.daily[0]?.date ?? ''}</span>
        <span>{stats.daily[stats.daily.length - 1]?.date ?? ''}</span>
      </p>

      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        {/* 分类分布 */}
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-extrabold">
            <TrendingUp className="h-4 w-4" />
            分类分布
          </h4>
          {stats.byCategory.length === 0 ? (
            <p className="mt-2 text-xs text-ink-tertiary">还没有访问记录。</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1.5">
              {stats.byCategory.slice(0, 6).map((item) => (
                <li key={item.name} className="flex items-center gap-2">
                  <span className="w-20 shrink-0 truncate text-xs text-ink-secondary">{item.name}</span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full border-2 border-ink bg-surface">
                    <span
                      className="block h-full bg-butter"
                      style={{ width: `${(item.count / categoryPeak) * 100}%` }}
                    />
                  </span>
                  <span className="w-8 shrink-0 text-right font-mono text-xs tabular-nums">
                    {item.count}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Top 收藏 */}
        <div>
          <h4 className="text-sm font-extrabold">Top 收藏</h4>
          {stats.top.length === 0 ? (
            <p className="mt-2 text-xs text-ink-tertiary">还没有访问记录。</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1">
              {stats.top.slice(0, 6).map((item) => (
                <li key={item.url} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-xs text-ink-secondary">{item.name}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-ink-tertiary">
                    {item.count}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </article>
  );
}
