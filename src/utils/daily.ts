/**
 * 「每日」语义的统一实现。
 *
 * 需求是「同一天刷新不变，第二天自动换」。这里用「本地日历日序号」而不是
 * `Math.floor(Date.now() / 86_400_000)`：后者按 UTC 切日，
 * 在东八区会变成早上 08:00 换内容，与用户对「自然日」的直觉不符。
 * 用 `Date.UTC(年, 月, 日)` 把本地日历日映射成整数天序号，
 * 既保证跨月跨年连续，又不受夏令时与时区影响。
 */

const MS_PER_DAY = 86_400_000;

/**
 * 把「年 / 月 / 日」换算成整数天序号（月份为 0–11，与 Date 一致）。
 *
 * @param year 年份。
 * @param monthIndex 月份下标，0–11。
 * @param day 日期，1–31。
 * @returns 该日历日对应的整数天序号。
 */
export function toDayIndex(year: number, monthIndex: number, day: number): number {
  return Math.floor(Date.UTC(year, monthIndex, day) / MS_PER_DAY);
}

/**
 * 取某个时间戳对应的本地日历日序号（整数，跨天递增 1）。
 *
 * @param now 时间戳，默认当前时间。
 * @returns 本地日历日序号。
 */
export function getDayIndex(now: number = Date.now()): number {
  const date = new Date(now);
  return toDayIndex(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * 按「自然日 + 偏移」从列表里取一条。
 *
 * 负偏移也能安全回绕（上一个 / 上一个 / 上一个）。
 *
 * @param list 数据列表，不可为空。
 * @param offset 用户手动切换的偏移量，默认 0 表示当天那一条。
 * @param now 时间戳，默认当前时间。
 * @returns 命中的一条；列表为空时抛错（调用方保证列表非空）。
 */
export function pickDaily<T>(list: readonly T[], offset = 0, now: number = Date.now()): T {
  if (list.length === 0) {
    throw new Error('pickDaily: list must not be empty');
  }
  const raw = getDayIndex(now) + offset;
  const index = ((raw % list.length) + list.length) % list.length;
  return list[index];
}

/**
 * 取「自然日 + 偏移」在列表里的下标，供需要展示序号（如 03 / 48）的场景使用。
 *
 * @param length 列表长度，不可为 0。
 * @param offset 偏移量。
 * @param now 时间戳，默认当前时间。
 * @returns 0 到 length-1 之间的下标。
 */
export function pickDailyIndex(length: number, offset = 0, now: number = Date.now()): number {
  if (length <= 0) {
    return 0;
  }
  const raw = getDayIndex(now) + offset;
  return ((raw % length) + length) % length;
}
