import { useState } from 'react';
import type { RefObject } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import { GITHUB_REPO_URL, SEARCH_SHORTCUT_HINT } from '../constants';
import { DAILY_QUOTES } from '../data/quotes';
import { pickDaily } from '../utils/daily';

interface HomeHeroProps {
  query: string;
  onQueryChange: (value: string) => void;
  /** 回车提交：首页搜索后直接跳到探索页看结果。 */
  onSubmitSearch: () => void;
  searchInputRef: RefObject<HTMLInputElement>;
  totalCount: number;
  totalVisits: number;
  categoryCount: number;
  tagCount: number;
}

/**
 * 首页 Hero（参考站 hiwiki 首屏布局）。
 *
 * 结构完全对齐参考站：状态徽章 → 大标题 → 描述 → 居中大搜索框 → 统计数字行。
 * 视觉仍是新粗野主义：butter 满幅底、2px 实色描边、无模糊硬投影。
 *
 * 底部原「今日推荐」已改为「每日一句」：首页不再承担"推荐一个网站"的职责，
 * 网址浏览全部交给探索页 / 排行榜；首屏这一条留给一句中英双语的话，
 * 按自然日取模（今天刷新不变、明天自动换），「换一个」在此基础上顺延。
 * 句子来自 src/data/quotes.ts，本地渲染，不发任何网络请求。
 */
export function HomeHero({
  query,
  onQueryChange,
  onSubmitSearch,
  searchInputRef,
  totalCount,
  totalVisits,
  categoryCount,
  tagCount,
}: HomeHeroProps) {
  // 相对「今天那句」的偏移量：换一个 = +1。
  const [quoteOffset, setQuoteOffset] = useState(0);
  const quote = pickDaily(DAILY_QUOTES, quoteOffset);

  return (
    <section className="border-b-4 border-ink bg-butter text-ink-fixed dark:bg-surface dark:text-ink">
      <div className="mx-auto max-w-4xl px-4 py-12 text-center md:px-8 md:py-16">
        {/*
          状态徽章：点它能直接去 GitHub 拿同款应用。
          徽章做成链接而不是纯文字，是因为「可以自己下载一份部署」是这句介绍
          真正想让人做的事——写一句介绍不如给一个入口。
        */}
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-auto inline-flex items-center gap-2 rounded-full border-2 border-ink bg-page px-3 py-1 text-xs font-bold text-ink shadow-stamp-sm transition-[transform,box-shadow] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp"
        >
          <span className="h-2 w-2 rounded-full bg-coral" />
          GitHub 上可下载同款 · 数据保存在你部署的服务器上
        </a>

        <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight md:text-6xl">
          拾页{' '}
          <span className="inline-block rounded-lg border-2 border-ink bg-cream-fixed px-3 py-0.5 text-ink-fixed shadow-stamp-coral">
            NavHub
          </span>
        </h1>

        {/* 描述：中英文分成两行，英文独立成行并保持衬线斜体 */}
        <p className="mx-auto mt-4 max-w-2xl text-sm text-ink-secondary md:text-base">
          把每天要用的网站收进同一个抽屉，按分类归档、随搜随开。
          <span className="mt-1 block font-serif italic">
            A stamp-style shelf for the sites you actually use.
          </span>
        </p>

        {/* 居中大搜索框：参考站的核心交互，Enter 提示放在右侧 */}
        <div className="mx-auto mt-8 max-w-2xl">
          <label htmlFor="global-search" className="sr-only">
            搜索收藏
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-tertiary" />
            <input
              id="global-search"
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                // 首页搜索后直接跳探索页看结果，符合参考站「搜索即探索」的直觉。
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onSubmitSearch();
                }
              }}
              placeholder="输入网站名、描述、标签或网址…"
              className="stamp-input py-3.5 pl-12 pr-24 text-base shadow-stamp-lg"
            />
            <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-2">
              {query ? (
                <button
                  type="button"
                  onClick={() => onQueryChange('')}
                  aria-label="清空搜索"
                  className="rounded-sm p-1 text-ink-tertiary hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : (
                <kbd className="rounded-sm border-2 border-ink bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold text-ink-secondary">
                  {SEARCH_SHORTCUT_HINT}
                </kbd>
              )}
            </div>
          </div>
        </div>

        {/* 统计数字行：对应参考站的「收录仓库 / 安装包 / 最近入库 / 排行榜」 */}
        <dl className="mx-auto mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
          {[
            { label: '收录网站', value: totalCount },
            { label: '累计访问', value: totalVisits },
            { label: '分类', value: categoryCount },
            { label: '标签', value: tagCount },
          ].map((stat) => (
            <div key={stat.label} className="flex items-baseline gap-2">
              <dd className="font-mono text-2xl font-extrabold tabular-nums md:text-3xl">
                {stat.value.toLocaleString()}
              </dd>
              <dt className="text-xs font-bold text-ink-secondary">{stat.label}</dt>
            </div>
          ))}
        </dl>

        {/* 每日一句：首页唯一的一处句子卡片（Hero 之外的文艺区不再重复） */}
        <div className="mx-auto mt-8 max-w-2xl rounded-xl border-2 border-ink bg-cream-fixed p-4 text-left text-ink-fixed shadow-stamp-coral dark:bg-butter md:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="stamp-tag bg-butter text-ink-fixed dark:bg-cream-fixed">
              <Sparkles className="h-3.5 w-3.5" />
              每日一句
            </span>
            <button
              type="button"
              onClick={() => setQuoteOffset((prev) => prev + 1)}
              className="rounded-lg border-2 border-ink bg-page px-2.5 py-1 text-xs font-bold text-ink transition-[transform,box-shadow] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-stamp-sm active:translate-x-[2px] active:translate-y-[2px] active:shadow-stamp-none"
            >
              换一个
            </button>
          </div>
          <p className="mt-3 text-base font-bold leading-relaxed md:text-lg">{quote.zh}</p>
          <p className="mt-1 font-serif text-sm italic leading-relaxed md:text-base">
            {quote.en}
          </p>
          <p className="mt-2 font-serif text-xs italic opacity-70">— {quote.source}</p>
        </div>
      </div>
    </section>
  );
}
