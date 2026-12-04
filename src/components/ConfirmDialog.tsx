import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** 二次确认弹窗：删除等破坏性操作统一走这里。 */
export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal isOpen={isOpen} title={title} onClose={onCancel} maxWidthClass="max-w-md">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-ink-fixed">
          <AlertTriangle className="h-5 w-5" />
        </span>
        <p className="text-sm text-ink-secondary">{description}</p>
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onCancel}>
          {cancelLabel}
        </button>
        <button type="button" className="stamp-btn stamp-btn-primary" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
