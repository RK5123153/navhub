/**
 * 「此刻」卡片本地语料：按一天中的时段给一句短句 + 一宜一忌。
 *
 * 全部为本地静态数据，不发任何网络请求。
 * 内容取向：生活化的自制短句（不是黄历，也不是鸡汤），
 * 「宜」是今天做一点就好的小事，「忌」是要提醒自己别做的事。
 *
 * 结构：6 个时段 × 3 条 = 18 条；同一时段内「换一个」在这 3 条里轮换，
 * 跨天则按自然日取模换一条。
 */

/** 单条「此刻」内容。 */
export interface MomentEntry {
  /** 中文短句（font-serif italic 呈现）。 */
  line: string;
  /** 英文对照（font-serif italic 呈现）。 */
  lineEn: string;
  /** 宜：今天做一点就好的小事。 */
  good: string;
  /** 忌：提醒自己别做的事。 */
  avoid: string;
}

/** 时段定义。 */
export interface MomentPeriod {
  /** 时段 id，仅用于 React key。 */
  id: string;
  /** 时段名：清晨 / 上午 / 正午 / 午后 / 黄昏 / 夜。 */
  label: string;
  /** 展示用时间范围文案。 */
  range: string;
  /** 起始小时（含，0–23）。夜跨越零点，单独在 getMomentPeriod 里处理。 */
  startHour: number;
  /** 结束小时（含，0–23）。 */
  endHour: number;
  entries: MomentEntry[];
}

export const MOMENT_PERIODS: MomentPeriod[] = [
  {
    id: 'dawn',
    label: '清晨',
    range: '05:00 – 08:59',
    startHour: 5,
    endHour: 8,
    entries: [
      {
        line: '早起的清晨，是一天里最安静的利息。',
        lineEn: 'The early morning is the quietest interest the day pays you.',
        good: '喝一杯温水，列三件要事',
        avoid: '一睁眼就刷消息',
      },
      {
        line: '露水未干时，世界还没有名字。',
        lineEn: 'Before the dew dries, the world has not yet been named.',
        good: '拉开窗帘，看一眼天色',
        avoid: '立刻回复所有人',
      },
      {
        line: '清晨适合把昨天折好，放进抽屉。',
        lineEn: 'Morning is for folding yesterday neatly and putting it away.',
        good: '补两行昨天没写完的笔记',
        avoid: '带着昨天的情绪出门',
      },
    ],
  },
  {
    id: 'morning',
    label: '上午',
    range: '09:00 – 11:59',
    startHour: 9,
    endHour: 11,
    entries: [
      {
        line: '上午的脑子像刚磨好的刀，别拿去切豆腐。',
        lineEn: 'A morning mind is a freshly sharpened knife — do not waste it on tofu.',
        good: '先做最难的那一件事',
        avoid: '把黄金时间给了会议',
      },
      {
        line: '趁光正好，把要紧的事往前挪一格。',
        lineEn: 'While the light is good, move the important thing one slot earlier.',
        good: '专注四十五分钟，然后起身喝水',
        avoid: '同时开五个标签页',
      },
      {
        line: '事情不会因为想得久而变少。',
        lineEn: 'Thinking longer does not make the pile smaller.',
        good: '写下第一步，写得越具体越好',
        avoid: '用「稍后再做」安慰自己',
      },
    ],
  },
  {
    id: 'noon',
    label: '正午',
    range: '12:00 – 13:59',
    startHour: 12,
    endHour: 13,
    entries: [
      {
        line: '正午宜停一停，让影子也歇会儿。',
        lineEn: 'At noon, pause — let even your shadow rest.',
        good: '离开屏幕，走十分钟',
        avoid: '边吃边回消息',
      },
      {
        line: '一顿饭的时间，足够抚平上午的褶皱。',
        lineEn: 'One meal is enough to smooth out the wrinkles of the morning.',
        good: '认真吃完一顿饭',
        avoid: '用零食代替午饭',
      },
      {
        line: '太阳在最高处时，人最容易忘记抬头。',
        lineEn: 'When the sun is highest, we most easily forget to look up.',
        good: '抬头看三十秒远处',
        avoid: '午饭后再灌一杯浓咖啡',
      },
    ],
  },
  {
    id: 'afternoon',
    label: '午后',
    range: '14:00 – 17:59',
    startHour: 14,
    endHour: 17,
    entries: [
      {
        line: '午后的困意，是身体在提醒你慢一点。',
        lineEn: 'The afternoon slump is your body asking you to slow down.',
        good: '换个姿势，伸个懒腰',
        avoid: '硬撑着继续',
      },
      {
        line: '把零碎的事收成一小叠，桌子就安静了。',
        lineEn: 'Gather the small tasks into one neat pile and the desk goes quiet.',
        good: '花十分钟整理桌面',
        avoid: '让通知一直开着',
      },
      {
        line: '下午适合做那些不需要灵感的事。',
        lineEn: 'Afternoon suits the work that needs no inspiration.',
        good: '处理回信、报销、归档',
        avoid: '在困倦时做重大决定',
      },
    ],
  },
  {
    id: 'dusk',
    label: '黄昏',
    range: '18:00 – 20:59',
    startHour: 18,
    endHour: 20,
    entries: [
      {
        line: '黄昏是一天里最像句号的部分。',
        lineEn: 'Dusk is the part of the day that most resembles a full stop.',
        good: '合上电脑，走一段路',
        avoid: '把工作带回饭桌上',
      },
      {
        line: '天色暗下来时，灯要自己点。',
        lineEn: 'When the sky dims, you have to light your own lamp.',
        good: '做一顿简单的晚饭',
        avoid: '用外卖打发一整晚',
      },
      {
        line: '收工不是放弃，是给明天留一页空白。',
        lineEn: 'Stopping is not giving up — it leaves a blank page for tomorrow.',
        good: '写下明天要做的第一件事',
        avoid: '睡前还在想未完成的任务',
      },
    ],
  },
  {
    id: 'night',
    label: '夜',
    range: '21:00 – 04:59',
    startHour: 21,
    endHour: 4,
    entries: [
      {
        line: '夜晚适合把话放轻，把书翻开。',
        lineEn: 'Night is for speaking softly and opening a book.',
        good: '读十页闲书',
        avoid: '报复性熬夜',
      },
      {
        line: '星星不赶路，它们只是亮着。',
        lineEn: 'Stars are in no hurry; they simply stay lit.',
        good: '关掉大灯，留一盏小的',
        avoid: '把手机带上床',
      },
      {
        line: '睡前一小时，是给今天写的注脚。',
        lineEn: 'The hour before sleep is the footnote to today.',
        good: '记下今天值得留下的一件小事',
        avoid: '在黑暗里复盘争吵',
      },
    ],
  },
];

/**
 * 按当前小时取所属时段。
 *
 * 「夜」跨越零点（21:00 → 04:59），因此单独判断；
 * 找不到匹配时段时兜底返回最后一个时段，保证永远有内容可渲染。
 */
export function getMomentPeriod(hour: number): MomentPeriod {
  const matched = MOMENT_PERIODS.find(
    (period) =>
      period.startHour <= period.endHour
        ? hour >= period.startHour && hour <= period.endHour
        : hour >= period.startHour || hour <= period.endHour,
  );
  return matched ?? MOMENT_PERIODS[MOMENT_PERIODS.length - 1];
}
