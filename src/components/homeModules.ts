/**
 * 首页模块的配置。
 *
 * 「隐藏模块不丢数据」是硬要求：模块只是不渲染，数据还在库里，
 * 关掉再打开就能立刻恢复。
 */

export type HomeModuleId = 'calendar' | 'words' | 'moment' | 'stats';

export interface HomeModuleConfig {
  id: HomeModuleId;
  enabled: boolean;
}

/** 模块的名字与说明（设置页里显示）。 */
export const HOME_MODULE_LABELS: Record<
  HomeModuleId,
  { name: string; hint: string; span: string }
> = {
  calendar: {
    name: '日历',
    hint: '今天几号、距离下一个节日还有几天。',
    span: 'md:col-span-5',
  },
  words: {
    name: '今日单词',
    hint: '按自然日给一个词，附带复习队列。',
    span: 'md:col-span-7',
  },
  moment: {
    name: '此刻',
    hint: '按当前时段给一句短句与一宜一忌。',
    span: 'md:col-span-12',
  },
  stats: {
    name: '访问统计',
    hint: '近 30 天的访问趋势、分类分布与 Top 收藏。',
    span: 'md:col-span-12',
  },
};

/** 默认配置：全部开启，按这个顺序排。 */
export const DEFAULT_HOME_MODULES: HomeModuleConfig[] = [
  { id: 'calendar', enabled: true },
  { id: 'words', enabled: true },
  { id: 'moment', enabled: true },
  { id: 'stats', enabled: true },
];

const ALL_IDS: HomeModuleId[] = ['calendar', 'words', 'moment', 'stats'];

/**
 * 把服务端存下来的配置规整成合法形状。
 *
 * 服务端存的是 JSON，可能来自旧版本、也可能被手工改坏。
 * 这里做三件事：丢掉不认识的模块、补上缺失的模块、保证至少有一个开着。
 * 全部关掉的话首页就空了——那显然不是用户想要的。
 */
export function normalizeHomeModules(raw: unknown): HomeModuleConfig[] {
  const list = Array.isArray(raw) ? raw : [];
  const known = new Map<string, HomeModuleConfig>();
  for (const item of list) {
    if (item && typeof item === 'object' && 'id' in item) {
      const id = (item as { id: unknown }).id;
      if (ALL_IDS.includes(id as HomeModuleId)) {
        known.set(id as HomeModuleId, {
          id: id as HomeModuleId,
          enabled: (item as { enabled?: unknown }).enabled !== false,
        });
      }
    }
  }
  const result = ALL_IDS.map(
    (id) => known.get(id) ?? { id, enabled: DEFAULT_HOME_MODULES.find((m) => m.id === id)!.enabled },
  );
  if (!result.some((item) => item.enabled)) {
    // 一个都不能关：把第一个打开。
    result[0].enabled = true;
  }
  return result;
}
