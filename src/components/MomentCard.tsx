import { useState } from 'react';
import { Clock } from 'lucide-react';
import { getMomentPeriod } from '../data/moments';
import { pickDaily } from '../utils/daily';

/**
 * 首页「此刻」卡片：按时段给一句短句 + 一宜一忌。
 *
 * 设计意图：日历卡说的是"今天是几号"，这张卡说的是"现在是几点"——
 * 两者一纵一横，把首页的呼吸感撑起来，同时内容足够轻，不会和单词卡抢戏。
 *
 * 语料来自 src/data/moments.ts（6 个时段 × 3 条），按时段取当前小时，
 * 同一时段内按自然日取模 + 「换一个」轮换，全部本地计算，不发网络请求。
 */
export function MomentCard() {
  // 相对「今天这条」的偏移量：换一个 = +1。
  const [offset, setOffset] = useState(0);

  const period = getMomentPeriod(new Date().getHours());
  const entry = pickDaily(period.entries, offset);

  return (
    <article className="stamp-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="stamp-tag bg-coral text-ink-fixed">
            <Clock className="h-3.5 w-3.5" />
            此刻 · {period.label}
          </span>
          <span className="font-mono text-xs tabular-nums text-ink-tertiary">{period.range}</span>
        </div>
        <button
          type="button"
          onClick={() => setOffset((prev) => prev + 1)}
          className="rounded-lg border-2 border-ink bg-page px-2.5 py-1 text-xs font-bold text-ink transition-[transform,box-shadow] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm active:translate-x-[2px] active:translate-y-[2px] active:shadow-stamp-none"
        >
          换一个
        </button>
      </div>

      <p className="mt-4 font-serif text-xl italic leading-relaxed md:text-2xl">{entry.line}</p>
      <p className="mt-1 font-serif text-sm italic text-ink-secondary">{entry.lineEn}</p>

      {/* 一宜一忌：宜用 butter 底色做轻强调，忌保持中性，避免做成"黄历"的压迫感 */}
      <dl className="mt-5 grid gap-3 border-t-2 border-ink pt-4 sm:grid-cols-2">
        <div className="flex items-start gap-2">
          <dt className="stamp-tag shrink-0 bg-butter text-ink-fixed">宜</dt>
          <dd className="text-sm font-bold leading-snug">{entry.good}</dd>
        </div>
        <div className="flex items-start gap-2">
          <dt className="stamp-tag shrink-0 bg-surface text-ink">忌</dt>
          <dd className="text-sm leading-snug text-ink-secondary">{entry.avoid}</dd>
        </div>
      </dl>
    </article>
  );
}
