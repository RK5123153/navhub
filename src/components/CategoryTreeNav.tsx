import { ChevronRight, Star } from 'lucide-react';
import type { Category } from '../types';

interface CategoryTreeNavProps {
  /** 一级分类（已按 order 排序）。 */
  rootCategories: Category[];
  /** 父分类 id → 其二级分类（已按 order 排序）。 */
  childrenByParentId: Map<string, Category[]>;
  /** 分类 id → 收藏数（一级分类的数含其下二级分类）。 */
  countByCategoryId: Map<string, number>;
  activeRootId: string;
  activeSubId: string;
  /** 「已收藏」筛选项是否生效；生效时分类树不高亮、不展开任何分类。 */
  isFavoritesActive: boolean;
  /** 已收藏的收藏数，显示在「已收藏」右侧。 */
  favoriteCount: number;
  onSelectRoot: (id: string) => void;
  onSelectSub: (id: string) => void;
  /** 选中「已收藏」：跨全部分类只看 favorite === true 的收藏。 */
  onSelectFavorites: () => void;
}

/**
 * 两级分类筛选树（参考 ai-bot.cn 侧栏：可展开的一级分类 + 缩进的二级分类）。
 *
 * 最上方是与一级分类平级的独立筛选项「已收藏」：跨分类聚合，
 * 选中它时下方分类树整体让位（不高亮、不展开），避免两个选中态同时出现造成混淆。
 *
 * 只有当前选中的那个一级分类会展开二级列表：
 * 全展开会让侧栏比内容区还长，而且用户一次只关心一个分类。
 *
 * 不提供「全部」选项：需求明确要求刷新后默认选中第一个分类，
 * 选中某个二级分类时，该一级分类下其余二级分类的收藏不显示（它是「看这个子类」的意思）。
 */
export function CategoryTreeNav({
  rootCategories,
  childrenByParentId,
  countByCategoryId,
  activeRootId,
  activeSubId,
  isFavoritesActive,
  favoriteCount,
  onSelectRoot,
  onSelectSub,
  onSelectFavorites,
}: CategoryTreeNavProps) {
  return (
    <nav aria-label="分类筛选" className="flex flex-col gap-1">
      {/* 独立筛选项：已收藏（跨分类）。用实色分隔线与下方分类树区分开。 */}
      <div className="mb-1 border-b-2 border-ink pb-2">
        <button
          type="button"
          data-testid="favorites-filter"
          onClick={onSelectFavorites}
          aria-pressed={isFavoritesActive}
          className={`flex w-full items-center gap-2 rounded-lg border-2 px-3 py-2 text-left text-sm font-bold transition-[transform,box-shadow,background-color] duration-150 ${
            isFavoritesActive
              ? 'border-ink bg-butter text-ink-fixed shadow-stamp-sm'
              : 'border-transparent text-ink hover:border-ink hover:bg-surface'
          }`}
        >
          <Star className={`h-4 w-4 shrink-0 ${isFavoritesActive ? 'fill-current' : ''}`} />
          <span className="min-w-0 flex-1 truncate">已收藏</span>
          <span
            className={`shrink-0 font-mono text-xs tabular-nums ${
              isFavoritesActive ? 'text-ink-fixed' : 'text-ink-tertiary'
            }`}
          >
            {favoriteCount}
          </span>
        </button>
      </div>

      {rootCategories.map((root) => {
        // 「已收藏」生效时分类树整体让位：不高亮、不展开。
        const isActive = !isFavoritesActive && root.id === activeRootId;
        const children = childrenByParentId.get(root.id) ?? [];
        const count = countByCategoryId.get(root.id) ?? 0;

        return (
          <div key={root.id} className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => onSelectRoot(root.id)}
              aria-pressed={isActive}
              aria-expanded={isActive && children.length > 0}
              className={`flex w-full items-center gap-2 rounded-lg border-2 px-3 py-2 text-left text-sm font-bold transition-[transform,box-shadow,background-color] duration-150 ${
                isActive
                  ? 'border-ink bg-butter text-ink-fixed shadow-stamp-sm'
                  : 'border-transparent text-ink hover:border-ink hover:bg-surface'
              }`}
            >
              <ChevronRight
                className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
                  isActive ? 'rotate-90' : ''
                }`}
              />
              <span className="min-w-0 flex-1 truncate">{root.name}</span>
              <span
                className={`shrink-0 font-mono text-xs tabular-nums ${
                  isActive ? 'text-ink-fixed' : 'text-ink-tertiary'
                }`}
              >
                {count}
              </span>
            </button>

            {/* 二级分类：仅在所属一级分类被选中时展开 */}
            {isActive && children.length > 0 && (
              <ul className="ml-4 flex flex-col gap-1 border-l-2 border-ink pl-2">
                {children.map((child) => {
                  const isSubActive = child.id === activeSubId;
                  return (
                    <li key={child.id}>
                      <button
                        type="button"
                        onClick={() => onSelectSub(child.id)}
                        aria-pressed={isSubActive}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border-2 px-2.5 py-1.5 text-left text-xs font-bold transition-[transform,box-shadow,background-color] duration-150 ${
                          isSubActive
                            ? 'border-ink bg-butter text-ink-fixed shadow-stamp-sm'
                            : 'border-transparent text-ink-secondary hover:border-ink hover:bg-surface hover:text-ink'
                        }`}
                      >
                        <span className="min-w-0 truncate">{child.name}</span>
                        <span
                          className={`shrink-0 font-mono text-[11px] tabular-nums ${
                            isSubActive ? 'text-ink-fixed' : 'text-ink-tertiary'
                          }`}
                        >
                          {countByCategoryId.get(child.id) ?? 0}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}
