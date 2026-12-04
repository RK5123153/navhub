import { CalendarDays } from 'lucide-react';
import {
  MONTH_NAMES_EN,
  SOLAR_HOLIDAYS,
  WEEKDAY_NAMES,
  WEEKDAY_NAMES_EN,
} from '../data/calendar';
import { getDayIndex, toDayIndex } from '../utils/daily';

/** 下一个公历节日：名称 + 距离今天还有几天（0 表示就是今天）。 */
interface NextHoliday {
  name: string;
  days: number;
}

/**
 * 找距离今天最近（含今天）的公历固定节日。
 *
 * 只看今年与明年两轮候选：节日表按月日升序，但跨年时最近的一定出现在这两年内。
 */
function findNextHoliday(todayIndex: number, year: number): NextHoliday {
  let bestName = SOLAR_HOLIDAYS[0].name;
  let bestIndex = Number.POSITIVE_INFINITY;

  for (const candidateYear of [year, year + 1]) {
    for (const holiday of SOLAR_HOLIDAYS) {
      const index = toDayIndex(candidateYear, holiday.month - 1, holiday.day);
      if (index >= todayIndex && index < bestIndex) {
        bestIndex = index;
        bestName = holiday.name;
      }
    }
  }

  // 兜底：极端情况下（列表为空）仍返回一个可渲染的结构。
  const days = Number.isFinite(bestIndex) ? bestIndex - todayIndex : 0;
  return { name: bestName, days };
}

/** 是否闰年。 */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * 首页「日历」卡片。
 *
 * 设计意图：首页已经不放分类与网址了，这里用一页"时间感"来定调——
 * 大号日期做视觉锚点，年度进度条给出"这一年走到哪了"的直观刻度，
 * 末尾两行小提示（下一个节日 / 月末）提供一点轻量的仪式感。
 *
 * 全部用原生 Date 本地计算，不引入任何日期库，也不发网络请求。
 */
export function HomeCalendar() {
  const now = new Date();
  const year = now.getFullYear();
  const monthIndex = now.getMonth();
  const date = now.getDate();
  const weekday = now.getDay();

  const todayIndex = getDayIndex(now.getTime());
  const dayOfYear = todayIndex - toDayIndex(year, 0, 1) + 1;
  const daysInYear = isLeapYear(year) ? 366 : 365;
  const yearPercent = Math.round((dayOfYear / daysInYear) * 100);

  // 本月天数：用「下个月 0 号」= 本月最后一天的技巧，避免手写月份天数表。
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const daysToMonthEnd = daysInMonth - date;

  const nextHoliday = findNextHoliday(todayIndex, year);

  return (
    <article className="stamp-card flex h-full flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-ink-tertiary">
            {MONTH_NAMES_EN[monthIndex]} · {year}
          </p>
          <p className="mt-2 font-mono text-6xl font-extrabold leading-none tabular-nums md:text-7xl">
            {date}
          </p>
          <p className="mt-2 text-sm font-bold">
            {WEEKDAY_NAMES[weekday]}
            <span className="ml-2 font-serif text-sm font-normal italic text-ink-secondary">
              {WEEKDAY_NAMES_EN[weekday]}
            </span>
          </p>
        </div>
        <span className="stamp-tag shrink-0 bg-butter text-ink-fixed">
          <CalendarDays className="h-3.5 w-3.5" />
          今日
        </span>
      </div>

      {/* 年度进度：今年第几天 + 进度条 */}
      <div className="mt-6">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-xs font-bold text-ink-secondary">
            今年第 <span className="font-mono tabular-nums">{dayOfYear}</span> 天
          </p>
          <p className="font-mono text-xs font-bold tabular-nums text-ink-tertiary">
            {yearPercent}%
          </p>
        </div>
        <div
          role="progressbar"
          aria-label="年度进度"
          aria-valuenow={yearPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-1.5 h-3 w-full overflow-hidden rounded-full border-2 border-ink bg-page"
        >
          <div className="h-full bg-butter" style={{ width: `${yearPercent}%` }} />
        </div>
        <p className="mt-1.5 text-xs text-ink-tertiary">
          全年共 <span className="font-mono tabular-nums">{daysInYear}</span> 天，还剩{' '}
          <span className="font-mono tabular-nums">{daysInYear - dayOfYear}</span> 天
        </p>
      </div>

      {/* 两条轻提示：下一个节日 / 月末 */}
      <ul className="mt-5 space-y-1.5 border-t-2 border-ink pt-4 text-xs">
        <li className="flex items-baseline justify-between gap-2">
          <span className="font-bold text-ink-secondary">
            {nextHoliday.days === 0 ? '今天' : `距离${nextHoliday.name}`}
          </span>
          <span className="font-mono tabular-nums text-ink-tertiary">
            {nextHoliday.days === 0 ? nextHoliday.name : `${nextHoliday.days} 天`}
          </span>
        </li>
        <li className="flex items-baseline justify-between gap-2">
          <span className="font-bold text-ink-secondary">
            {daysToMonthEnd === 0 ? '今天是本月最后一天' : '距离月末'}
          </span>
          <span className="font-mono tabular-nums text-ink-tertiary">
            {daysToMonthEnd === 0 ? '收工' : `${daysToMonthEnd} 天`}
          </span>
        </li>
      </ul>
    </article>
  );
}
