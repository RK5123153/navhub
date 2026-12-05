interface ExploreHeroProps {
  totalCount: number;
  totalVisits: number;
  categoryCount: number;
  tagCount: number;
}

/**
 * 探索页 Hero 大色块（视觉与 HomeHero 一致：butter 满幅底 + 4px ink 描边 + 硬投影体系）。
 *
 * 与首页 Hero 的差异：
 * - 不含搜索框：搜索框仍留在右侧内容区的 sticky 工具栏里，保证滚动时随时可搜
 * - 不含「每日一句」：那句只属于首页首屏语境
 * - 文案换成「探索」语境
 *
 * 位置与行为：在文档流里、位于「左侧分类树 + 右侧内容区」之上，横跨整个页面宽度。
 * **不吸顶**：随页面正常滚走（不是 sticky），滚出视口后下方的 sticky 工具栏接管。
 */
export function ExploreHero({
  totalCount,
  totalVisits,
  categoryCount,
  tagCount,
}: ExploreHeroProps) {
  return (
    <section
      data-testid="explore-hero"
      className="border-b-4 border-ink bg-butter text-ink-fixed dark:bg-surface dark:text-ink">
      <div className="mx-auto max-w-4xl px-4 py-10 text-center md:px-8 md:py-14">
        {/* 状态徽章 */}
        <p className="mx-auto inline-flex items-center gap-2 rounded-full border-2 border-ink bg-page px-3 py-1 text-xs font-bold text-ink shadow-stamp-sm">
          <span className="h-2 w-2 rounded-full bg-coral" />
          全部收藏都在这里
        </p>

        <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight md:text-6xl">
          探索{" "}
          <span className="inline-block rounded-lg border-2 border-ink bg-cream-fixed px-3 py-0.5 text-ink-fixed shadow-stamp-coral">
            NavHub
          </span>
        </h1>

        <p className="mx-auto mt-4 max-w-2xl text-sm text-ink-secondary md:text-base">
          按分类逐层筛选，或者直接搜关键词；标星的网站会收进左侧的「已收藏」。
          <span className="ml-1 block font-serif italic">
            Dig through every site you saved, one shelf at a time.
          </span>
        </p>

        {/* 统计数字行：与首页 Hero 同款 */}
        <dl className="mx-auto mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
          {[
            { label: "收录网站", value: totalCount },
            { label: "累计访问", value: totalVisits },
            { label: "分类", value: categoryCount },
            { label: "标签", value: tagCount },
          ].map((stat) => (
            <div key={stat.label} className="flex items-baseline gap-2">
              <dd className="font-mono text-2xl font-extrabold tabular-nums md:text-3xl">
                {stat.value.toLocaleString()}
              </dd>
              <dt className="text-xs font-bold text-ink-secondary">
                {stat.label}
              </dt>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
