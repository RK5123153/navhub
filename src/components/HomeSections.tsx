import { HomeCalendar } from './HomeCalendar';
import { MomentCard } from './MomentCard';
import { WordCard } from './WordCard';

/**
 * 首页下半部分：文艺区（日历 + 单词卡 + 此刻）+ footer。
 *
 * 设计意图：首页不再承担"浏览与筛选"的职责——那已经全部交给探索页，
 * 分类入口与网址卡片从首页移除（探索 / 排行榜 / 标签页保持原样）。
 * 首页下半部分改成一页"日常"：今天几号、今天学一个词、现在是几点。
 * 三张卡片都只用本地数据与原生 Date 计算，不发任何网络请求。
 *
 * 「每日一句」只在 Hero 里出现一次，这里不重复。
 */
export function HomeSections() {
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
          <div className="md:col-span-5">
            <HomeCalendar />
          </div>
          <div className="md:col-span-7">
            <WordCard />
          </div>
        </div>

        <div className="mt-6">
          <MomentCard />
        </div>
      </section>

      <footer className="mt-12 border-t-2 border-ink pt-4 text-center font-mono text-xs text-ink-tertiary">
        拾页 NavHub · 数据保存在浏览器 localStorage · 按 / 搜索，Esc 清空
      </footer>
    </div>
  );
}
