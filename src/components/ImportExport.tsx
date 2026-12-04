import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileText, RotateCcw, Upload } from 'lucide-react';
import type { BookmarkStore, ToastItem } from '../types';
import { parseBookmarksHtml, parseStoreJson } from '../utils/parse';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

interface ImportExportProps {
  isOpen: boolean;
  store: BookmarkStore;
  /** 返回 false 表示落盘失败（多为超出存储上限），此时必须保留弹窗并提示。 */
  onReplaceStore: (next: BookmarkStore) => boolean;
  onResetSeed: () => boolean;
  onNotify: (message: string, tone: ToastItem['tone']) => void;
  onClose: () => void;
}

/** 导入 / 导出：JSON 备份、浏览器书签 HTML 导入、恢复预置数据。 */
export function ImportExport({
  isOpen,
  store,
  onReplaceStore,
  onResetSeed,
  onNotify,
  onClose,
}: ImportExportProps) {
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const htmlInputRef = useRef<HTMLInputElement>(null);
  const [isConfirmingReset, setIsConfirmingReset] = useState(false);
  const [pendingImport, setPendingImport] = useState<BookmarkStore | null>(null);

  useEffect(() => {
    if (isOpen) {
      setIsConfirmingReset(false);
      setPendingImport(null);
    }
  }, [isOpen]);

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(store, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `navhub-bookmarks-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    onNotify('已导出 JSON 备份文件', 'success');
  };

  // 解析成功只是第一步：真正写入前必须让用户确认覆盖，避免选错文件就清空全部数据。
  const handleFile = async (file: File, kind: 'json' | 'html') => {
    try {
      const text = await file.text();
      const next =
        kind === 'json'
          ? parseStoreJson(text, { enforceLimits: true })
          : parseBookmarksHtml(text, { enforceLimits: true });
      setPendingImport(next);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '导入失败，文件格式不正确', 'error');
    }
  };

  const handleConfirmImport = () => {
    if (!pendingImport) {
      return;
    }
    if (!onReplaceStore(pendingImport)) {
      // 落盘失败：内存状态也没变，绝不能提示成功，也不能关掉弹窗让用户以为完成了。
      // 错误提示由 useBookmarks 的 persistError 统一发出，这里只负责保持弹窗打开。
      return;
    }
    onNotify(
      `导入成功：${pendingImport.categories.length} 个分类、${pendingImport.bookmarks.length} 个收藏`,
      'success',
    );
    setPendingImport(null);
    onClose();
  };

  const onFileChange =
    (kind: 'json' | 'html') => async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // 清空 value，保证连续选择同一个文件也能再次触发 change。
      event.target.value = '';
      if (file) {
        await handleFile(file, kind);
      }
    };

  const isEmptyImport = pendingImport !== null && pendingImport.bookmarks.length === 0;
  const isDestructiveEmpty = isEmptyImport && store.bookmarks.length > 0;

  return (
    <>
      <Modal isOpen={isOpen} title="导入 / 导出" onClose={onClose} maxWidthClass="max-w-xl">
        <div className="flex flex-col gap-5">
          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <h3 className="text-sm font-extrabold">导出备份</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              把当前 {store.bookmarks.length} 个收藏与 {store.categories.length} 个分类保存为
              JSON 文件，方便换电脑或备份。
            </p>
            <button
              type="button"
              className="stamp-btn stamp-btn-primary mt-3"
              onClick={handleExport}
            >
              <Download className="h-4 w-4" />
              导出 JSON
            </button>
          </section>

          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <h3 className="text-sm font-extrabold">导入数据</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              导入会<strong>覆盖</strong>当前全部数据，导入前会再向你确认一次。建议先导出备份。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="stamp-btn stamp-btn-butter"
                onClick={() => jsonInputRef.current?.click()}
              >
                <Upload className="h-4 w-4" />
                导入 JSON
              </button>
              <button
                type="button"
                className="stamp-btn stamp-btn-ghost"
                onClick={() => htmlInputRef.current?.click()}
              >
                <FileText className="h-4 w-4" />
                导入浏览器书签 HTML
              </button>
            </div>
            <input
              ref={jsonInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={onFileChange('json')}
            />
            <input
              ref={htmlInputRef}
              type="file"
              accept="text/html,.html,.htm"
              className="hidden"
              onChange={onFileChange('html')}
            />
            <p className="mt-2 font-mono text-xs text-ink-tertiary">
              书签 HTML：Chrome「书签管理器 → 导出书签」得到的 bookmarks.html。
            </p>
          </section>

          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <h3 className="text-sm font-extrabold">恢复预置数据</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              丢弃当前全部修改，回到内置的示例收藏。
            </p>
            {isConfirmingReset ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-ink">确定要覆盖当前数据吗？</span>
                <button
                  type="button"
                  className="stamp-btn stamp-btn-primary"
                  onClick={() => {
                    if (!onResetSeed()) {
                      return;
                    }
                    setIsConfirmingReset(false);
                    onNotify('已恢复预置数据', 'success');
                    onClose();
                  }}
                >
                  确认恢复
                </button>
                <button
                  type="button"
                  className="stamp-btn stamp-btn-ghost"
                  onClick={() => setIsConfirmingReset(false)}
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="stamp-btn stamp-btn-ghost mt-3"
                onClick={() => setIsConfirmingReset(true)}
              >
                <RotateCcw className="h-4 w-4" />
                恢复预置数据
              </button>
            )}
          </section>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={pendingImport !== null}
        title="确认导入"
        description={
          pendingImport
            ? `将用导入的 ${pendingImport.categories.length} 个分类 / ${pendingImport.bookmarks.length} 个收藏覆盖当前 ${store.bookmarks.length} 个收藏，此操作不可撤销。建议先导出备份。${
                isDestructiveEmpty
                  ? ' 高危提示：导入文件里没有任何收藏，当前全部收藏将被清空！'
                  : ''
              }`
            : ''
        }
        confirmLabel={isDestructiveEmpty ? '确认清空并导入' : '确认覆盖导入'}
        onConfirm={handleConfirmImport}
        onCancel={() => setPendingImport(null)}
      />
    </>
  );
}
