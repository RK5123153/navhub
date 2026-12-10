import { HOME_MODULE_LABELS, type HomeModuleConfig } from './homeModules';
import { HomeCalendar } from './HomeCalendar';
import { MomentCard } from './MomentCard';
import { StatsCard } from './StatsCard';
import { WordCard } from './WordCard';

interface HomeSectionsProps {
  /** 首页模块的配置（顺序 + 开关），来自服务端设置。 */
  modules: HomeModuleConfig[];
}

/**
 * 首页下半部分：文艺区（日历 + 单词卡 + 此刻 + 统计）+ footer。
 *
 * 设计意图：首页不再承担"浏览与筛选"的职责——那已经全部交给探索页，
 * 分类入口与网址卡片从首页移除（探索 / 排行榜 / 标签页保持原样）。
 * 首页下半部分改成一页"日常"：今天几号、今天学一个词、现在是几点、我最近在忙什么。
 *
 * 模块的显示顺序与开关由设置页控制，存在服务端；**隐藏只是不渲染，数据不丢**。
 */
export function HomeSections({ modules }: HomeSectionsProps) {
  const enabled = modules.filter((module) => module.enabled);

  return (
    <div className="w-full px-3 py-10 md:px-5">
      <section aria-labelledby="home-daily-heading" className="mx-auto max-w-4xl">
        <div className="mb-6">
          <h2 id="home-daily-heading" className="text-xl font-extrabold md:text-2xl">
            今天这一页
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">
            日历、单词与此刻，都保存在本机；网址收藏请到探索页慢慢翻。
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-12">
          {enabled.map((module) => (
            <div key={module.id} className={HOME_MODULE_LABELS[module.id].span}>
              {module.id === 'calendar' && <HomeCalendar />}
              {module.id === 'words' && <WordCard />}
              {module.id === 'moment' && <MomentCard />}
              {module.id === 'stats' && <StatsCard />}
            </div>
          ))}
        </div>
      </section>

      <footer className="mt-12 border-t-2 border-ink pt-4 text-center font-mono text-xs text-ink-tertiary">
        拾页 NavHub · 数据保存在你部署的服务器上 · 按 / 打开命令面板，Esc 关闭
      </footer>
    </div>
  );
}
