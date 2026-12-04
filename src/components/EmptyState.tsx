import { SearchX } from 'lucide-react';

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** 空状态：搜索无结果 / 还没有收藏 / 分类为空。 */
export function EmptyState({ title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="stamp-card flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border-2 border-ink bg-butter text-ink-fixed">
        <SearchX className="h-6 w-6" />
      </span>
      <h3 className="text-lg font-extrabold">{title}</h3>
      <p className="max-w-md text-sm text-ink-secondary">{description}</p>
      {actionLabel && onAction && (
        <button type="button" className="stamp-btn stamp-btn-butter mt-1" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
