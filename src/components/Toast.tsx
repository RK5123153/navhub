import { AlertTriangle, Check, Info, X } from 'lucide-react';
import type { ToastItem } from '../types';

interface ToastProps {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_STYLES: Record<ToastItem['tone'], { wrapper: string; Icon: typeof Check }> = {
  success: { wrapper: 'bg-butter text-ink-fixed', Icon: Check },
  error: { wrapper: 'bg-coral text-ink-fixed', Icon: AlertTriangle },
  info: { wrapper: 'bg-surface text-ink', Icon: Info },
};

/** 右下角的操作反馈栈。 */
export function Toast({ items, onDismiss }: ToastProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
    >
      {items.map((item) => {
        const { wrapper, Icon } = TONE_STYLES[item.tone];
        return (
          <div
            key={item.id}
            className={`pointer-events-auto flex items-start gap-2 rounded-lg border-2 border-ink px-3 py-2 text-sm font-bold shadow-stamp ${wrapper}`}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="flex-1 leading-snug">{item.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label="关闭提示"
              className="shrink-0 rounded-sm p-0.5 hover:bg-ink-fixed hover:text-cream-fixed"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
