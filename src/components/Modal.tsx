import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidthClass?: string;
}

/** 可聚焦元素选择器；过滤掉 display:none 的节点（如隐藏的文件 input）。 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * 弹窗栈：只有栈顶弹窗响应 Esc / Tab。
 * 没有它的话，嵌套弹窗（如「导入确认」叠在「导入导出」之上）会被同时关闭、焦点也会来回跳。
 */
const modalStack: number[] = [];
/** 栈中每个弹窗对应的 overlay 节点，用于区分"弹窗自身"与"背景"。 */
const overlayById = new Map<number, HTMLElement>();
let modalSeq = 0;
/** 栈从空变为非空时记录的 body 滚动样式，栈清空时原样恢复。 */
let savedBodyOverflow: string | null = null;

/**
 * 按弹窗栈的整体状态统一维护背景：栈非空时除栈顶弹窗外全部 inert + 锁滚动，栈空时完全恢复。
 *
 * 必须集中管理而不是"每个弹窗各自负责"：嵌套场景下栈顶弹窗 B 关闭时如果直接移除
 * #root 的 inert，仍打开的下层弹窗 A 就会失去背景保护，键盘与读屏用户可能跳出弹窗。
 */
function syncBackgroundState(): void {
  const isAnyOpen = modalStack.length > 0;
  const topId = modalStack[modalStack.length - 1];
  const topOverlay = topId === undefined ? null : (overlayById.get(topId) ?? null);

  Array.from(document.body.children).forEach((node) => {
    // 只有栈顶弹窗自身可交互；下层弹窗与页面背景一律 inert。
    if (node === topOverlay) {
      node.removeAttribute('aria-hidden');
      node.removeAttribute('inert');
      return;
    }
    if (isAnyOpen) {
      node.setAttribute('aria-hidden', 'true');
      node.setAttribute('inert', '');
    } else {
      node.removeAttribute('aria-hidden');
      node.removeAttribute('inert');
    }
  });

  if (isAnyOpen) {
    if (savedBodyOverflow === null) {
      savedBodyOverflow = document.body.style.overflow;
    }
    document.body.style.overflow = 'hidden';
  } else if (savedBodyOverflow !== null) {
    document.body.style.overflow = savedBodyOverflow;
    savedBodyOverflow = null;
  }
}

/**
 * 通用弹窗外壳：遮罩、Esc 关闭、锁滚动、焦点陷阱、背景 inert。
 * aria-modal="true" 是对辅助技术的承诺，因此必须真的把焦点约束在弹窗内。
 */
export function Modal({
  isOpen,
  title,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
}: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const modalId = ++modalSeq;
    modalStack.push(modalId);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const overlay = overlayRef.current;
    if (overlay) {
      overlayById.set(modalId, overlay);
    }
    syncBackgroundState();

    // 打开时把焦点移进弹窗（表单自带 autoFocus 时不抢焦点）。
    const focusTimer = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog || dialog.contains(document.activeElement)) {
        return;
      }
      const first = dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (first ?? dialog).focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== modalId) {
        return;
      }
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }

      const dialog = dialogRef.current;
      if (!dialog) {
        return;
      }
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((element) => element.getClientRects().length > 0);

      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const isInside = !!active && dialog.contains(active);

      if (event.shiftKey && (!isInside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!isInside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', handleKeyDown, true);
      const index = modalStack.lastIndexOf(modalId);
      if (index >= 0) {
        modalStack.splice(index, 1);
      }
      overlayById.delete(modalId);
      // 先同步背景状态，再还原焦点：否则焦点会落进仍处于 inert 的子树里。
      syncBackgroundState();
      // 关闭后把焦点还给触发元素，键盘用户不会被打回页面顶部。
      previouslyFocused?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
      onMouseDown={(event) => {
        // 只在点击遮罩本身时关闭，避免拖选文字后松开在遮罩上误关。
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`stamp-card max-h-[88vh] w-full ${maxWidthClass} flex flex-col border-4 shadow-stamp-xl`}
      >
        <div className="flex items-center justify-between gap-3 border-b-2 border-ink px-5 py-3">
          <h2 className="text-lg font-extrabold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="stamp-icon-btn"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
