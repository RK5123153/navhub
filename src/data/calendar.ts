/**
 * 日历卡片用到的本地常量：公历固定节日 + 星期 / 月份名称。
 *
 * 只收录公历日期固定的节日：农历节日（春节、中秋等）需要农历换算，
 * 这里不做，避免为了一个提示引入额外依赖或算出错误日期。
 */

/** 公历固定日期的节日。 */
export interface SolarHoliday {
  /** 月份，1–12。 */
  month: number;
  /** 日期，1–31。 */
  day: number;
  /** 节日名。 */
  name: string;
}

export const SOLAR_HOLIDAYS: SolarHoliday[] = [
  { month: 1, day: 1, name: '元旦' },
  { month: 2, day: 14, name: '情人节' },
  { month: 3, day: 8, name: '妇女节' },
  { month: 3, day: 12, name: '植树节' },
  { month: 4, day: 1, name: '愚人节' },
  { month: 5, day: 1, name: '劳动节' },
  { month: 5, day: 4, name: '青年节' },
  { month: 6, day: 1, name: '儿童节' },
  { month: 7, day: 1, name: '建党节' },
  { month: 8, day: 1, name: '建军节' },
  { month: 9, day: 10, name: '教师节' },
  { month: 10, day: 1, name: '国庆节' },
  { month: 10, day: 31, name: '万圣夜' },
  { month: 12, day: 24, name: '平安夜' },
  { month: 12, day: 25, name: '圣诞节' },
];

/** 星期中文名，下标即 Date#getDay()。 */
export const WEEKDAY_NAMES = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

/** 星期英文名，下标即 Date#getDay()。 */
export const WEEKDAY_NAMES_EN = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** 月份英文名，下标即 Date#getMonth()。 */
export const MONTH_NAMES_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
