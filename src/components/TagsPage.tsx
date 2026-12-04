import { Tags } from 'lucide-react';

interface TagsPageProps {
  tags: string[];
  countByTag: Map<string, number>;
  onSelectTag: (tag: string) => void;
}

/**
 * 标签页（对应参考站的「标签」）。
 *
 * 只做标签云与入口：点标签跳到探索页看该标签下的全部收藏。
 * 标签数量可能很多，因此用 wrap 布局而非固定列数。
 */
export function TagsPage({ tags, countByTag, onSelectTag }: TagsPageProps) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 md:px-8">
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-3xl font-extrabold tracking-tight md:text-4xl">
          <Tags className="h-7 w-7" />
          标签
        </h1>
        <p className="mt-1.5 text-sm text-ink-secondary">
          标签跨分类生效：一个网站可以同时属于多个标签。点标签查看它下面的全部收藏。
        </p>
      </div>

      {tags.length === 0 ? (
        <p className="stamp-card p-8 text-center text-sm text-ink-secondary">
          还没有任何标签。在新增或编辑收藏时加上标签，它们就会出现在这里。
        </p>
      ) : (
        <div className="stamp-card p-5">
          <div className="flex flex-wrap gap-2.5">
            {tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => onSelectTag(tag)}
                className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-surface px-3.5 py-1.5 text-sm font-bold text-ink shadow-stamp-sm transition-[transform,box-shadow,background-color] duration-150 hover:-translate-x-[1px] hover:-translate-y-[1px] hover:bg-butter hover:text-ink-fixed hover:shadow-stamp"
              >
                <span>{tag}</span>
                <span className="rounded-full border-2 border-ink bg-page px-1.5 font-mono text-xs tabular-nums text-ink-fixed">
                  {countByTag.get(tag) ?? 0}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
