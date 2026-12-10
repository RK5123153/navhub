import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileText, Globe, Upload } from 'lucide-react';
import { fetchBackupJson, fetchBookmarksHtml } from '../api/endpoints';
import type {
  BookmarkStore,
  ImportMode,
  ImportReport,
  ScanResult,
  SnapshotMeta,
  ToastItem,
} from '../types';
import {
  backupFileName,
  bookmarksFileName,
  buildRestoreReport,
  downloadText,
  parseBackup,
  type ParsedBackup,
} from '../utils/backup';
import { scanBackupJson, scanBookmarksHtml } from '../utils/importScan';
import { parseStoreJsonWithStats } from '../utils/parse';
import { mergeStores } from '../utils/storeMerge';
import { ImportPreview, ImportResultDialog } from './ImportDialogs';
import { Modal } from './Modal';

interface ImportExportProps {
  isOpen: boolean;
  store: BookmarkStore;
  /** 当前数据是否仍是内置示例（决定导入的默认模式）。 */
  isPristineSeed: boolean;
  /** 返回 false 表示落盘失败，此时必须保留弹窗并提示。 */
  onReplaceStore: (next: BookmarkStore) => Promise<boolean>;
  /**
   * 从备份恢复：写回 store，并按备份里的字段恢复主题、单词进度与引导状态。
   *
   * 备份覆盖全部数据资产，因此恢复也必须覆盖全部——只恢复 store 的话，
   * 用户导出的「完整备份」在恢复时只生效一半。
   */
  onRestoreBackup: (
    next: BookmarkStore,
    theme: 'light' | 'dark' | null,
    words: string[] | null,
    onboardingSeen: boolean | null,
  ) => Promise<boolean>;
  /** 破坏性操作前存一份快照；返回 null 表示没存成。 */
  onCreateSnapshot: (reason: 'before-import') => Promise<SnapshotMeta | null>;
  onNotify: (message: string, tone: ToastItem['tone']) => void;
  onClose: () => void;
}

/**
 * 导入 / 导出：全量备份、浏览器书签导入、损坏数据抢救。
 *
 * 浏览器书签走「扫描 → 预览 → 物化」三步：用户在看清单、选模式、选文件夹之后才写入。
 * 旧实现是「解析成功就问要不要覆盖」，用户看不到会丢掉什么、跳过了什么。
 *
 * **备份恢复不走物化**：备份是本应用自己写出去的完整快照，必须原样恢复。
 * 早期实现把它也塞进物化流水线，而那条流水线是为「书签 HTML 里本来就没有
 * 备注 / 标签 / 访问数」设计的，结果恢复后这些字段全被清空、分类层级被拍平、
 * 书签 id 全部重生成——用户导出的「完整备份」恢复出一堆空壳，比没有备份更糟。
 *
 * 「恢复预置数据」已移除：它和「恢复历史快照」是两回事，
 * 放在一起会让人以为恢复快照能把示例数据也带回来。恢复快照在设置页。
 */
export function ImportExport({
  isOpen,
  store,
  isPristineSeed,
  onReplaceStore,
  onRestoreBackup,
  onCreateSnapshot,
  onNotify,
  onClose,
}: ImportExportProps) {
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const htmlInputRef = useRef<HTMLInputElement>(null);
  const [scan, setScan] = useState<ScanResult | null>(null);
  /**
   * 备份文件解析出的**无损** store 与附带资产；书签导入时为 null。
   *
   * 必须整份留着：确认导入时落盘的是它，而不是 `materializeImport` 的产物。
   */
  const [parsedBackup, setParsedBackup] = useState<ParsedBackup | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setScan(null);
      setParsedBackup(null);
      setReport(null);
      setIsBusy(false);
    }
  }, [isOpen]);

  const handleExport = async () => {
    try {
      // 备份由服务端生成：它手里有全部数据资产（包括主题与单词进度），
      // 前端那份只是内存镜像，不能当成完整备份。
      const text = await fetchBackupJson();
      downloadText(text, backupFileName());
      onNotify('已导出完整备份（含主题与单词进度）', 'success');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '导出备份失败', 'error');
    }
  };

  /**
   * 导出为浏览器书签 HTML。
   *
   * 分类会变成浏览器里的文件夹，收藏带描述与标签。
   * 这是「把这份收藏复制到自己的浏览器」的路子——只读，游客也能导。
   */
  const handleExportBookmarks = async () => {
    try {
      const html = await fetchBookmarksHtml();
      downloadText(html, bookmarksFileName(), 'text/html');
      onNotify('已导出浏览器书签，可直接导入 Chrome / Edge / Firefox / Safari', 'success');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '导出浏览器书签失败', 'error');
    }
  };

  const handleFile = async (file: File, kind: 'json' | 'html') => {
    setIsBusy(true);
    try {
      const text = await file.text();
      let result: ScanResult;
      if (kind === 'json') {
        // 备份文件：解析出无损 store 留着落盘；scanBackupJson 只用于预览展示。
        const parsed = parseBackup(text, parseStoreJsonWithStats);
        setParsedBackup(parsed);
        result = scanBackupJson(text);
      } else {
        setParsedBackup(null);
        result = scanBookmarksHtml(text);
      }
      if (result.discovered === 0) {
        onNotify(
          kind === 'json'
            ? '这个文件里没有任何收藏。'
            : '这个 HTML 里没有找到任何链接，请确认是浏览器导出的书签文件。',
          'error',
        );
        setParsedBackup(null);
        return;
      }
      setScan(result);
    } catch (error) {
      setParsedBackup(null);
      onNotify(error instanceof Error ? error.message : '导入失败，文件格式不正确', 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmImport = async (result: {
    store: BookmarkStore;
    report: ImportReport;
    mode: ImportMode;
  }) => {
    setIsBusy(true);
    // 覆盖模式会丢掉现有数据，导入前必须存快照。
    // 存不成也不阻塞导入（快照是加分项不是前置条件），但要如实告知。
    const snapshot = await onCreateSnapshot('before-import');
    if (!snapshot) {
      onNotify('没能保存快照（存储空间不足或浏览器不支持），本次导入无法回滚。', 'info');
    }

    let saved: boolean;
    let finalReport: ImportReport;

    if (parsedBackup) {
      /**
       * 备份恢复：**原样**使用解析出来的 store，绝不走物化。
       *
       * `result.store` 来自 materializeImport，它是给书签 HTML 设计的
       * （写死 description:'' / favorite:false / visits:0 / tags:[]），
       * 拿它落盘等于把用户的备注、标签、常用标记、访问数全部清空，
       * 还会把两级分类拍平、书签 id 全部重生成。
       */
      const incoming = parsedBackup.store;
      const finalStore = result.mode === 'replace' ? incoming : mergeStores(store, incoming);
      // 合并模式下真正新增的条数；被跳过的重复数就是「备份里有、但没新增」的那部分。
      const added = finalStore.bookmarks.length - store.bookmarks.length;
      finalReport = buildRestoreReport({
        stats: parsedBackup.stats,
        imported: result.mode === 'replace' ? incoming.bookmarks.length : added,
        store: finalStore,
        createdCategories:
          result.mode === 'replace'
            ? incoming.categories.length
            : finalStore.categories.length - store.categories.length,
        duplicateExisting: result.mode === 'replace' ? 0 : incoming.bookmarks.length - added,
      });
      saved = await onRestoreBackup(
        finalStore,
        parsedBackup.theme,
        parsedBackup.words,
        parsedBackup.onboardingSeen,
      );
    } else {
      saved = await onReplaceStore(result.store);
      finalReport = result.report;
    }

    if (!saved) {
      // 落盘失败：内存状态也没变，绝不能提示成功，也不能关掉弹窗让用户以为完成了。
      setIsBusy(false);
      return;
    }
    setIsBusy(false);
    setScan(null);
    setParsedBackup(null);
    setReport(finalReport);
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

  return (
    <>
      <Modal isOpen={isOpen} title="导入 / 导出" onClose={onClose} maxWidthClass="max-w-xl">
        <div className="flex flex-col gap-5">
          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <h3 className="text-sm font-extrabold">导出</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              把当前 {store.bookmarks.length} 个收藏、{store.categories.length} 个分类导出来。
              两种格式各有用途，都不需要管理员身份。
            </p>
            <p className="mt-2 rounded-lg border-2 border-ink bg-butter p-2.5 text-xs font-bold text-ink-fixed">
              导出到文件是唯一能跨「服务没开、磁盘坏了、换设备」存活的方式。
              建议每隔一段时间点一次。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="stamp-btn stamp-btn-primary"
                onClick={handleExport}
              >
                <Download className="h-4 w-4" />
                完整备份（JSON）
              </button>
              <button
                type="button"
                className="stamp-btn stamp-btn-butter"
                onClick={handleExportBookmarks}
              >
                <Globe className="h-4 w-4" />
                浏览器书签（HTML）
              </button>
            </div>
            <p className="mt-2 text-xs text-ink-tertiary">
              浏览器书签格式把分类变成文件夹、收藏带上描述与标签，
              可直接导入 Chrome / Edge / Firefox / Safari；
              备注、访问次数这类 NavHub 专有信息只在完整备份里。
            </p>
          </section>

          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <h3 className="text-sm font-extrabold">导入数据</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              导入前会先给你看清单：文件里有多少条、哪些会被跳过、要用替换还是合并。
              确认后才会写入。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="stamp-btn stamp-btn-butter"
                onClick={() => htmlInputRef.current?.click()}
                disabled={isBusy}
              >
                <FileText className="h-4 w-4" />
                导入浏览器书签
              </button>
              <button
                type="button"
                className="stamp-btn stamp-btn-ghost"
                onClick={() => jsonInputRef.current?.click()}
                disabled={isBusy}
              >
                <Upload className="h-4 w-4" />
                从备份文件恢复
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
            <div className="mt-2 text-xs text-ink-tertiary">
              <p className="font-mono">书签 HTML 文件从浏览器里导出：</p>
              <ul className="mt-1 flex flex-col gap-0.5 font-mono">
                <li>Chrome / Edge：书签管理器（Ctrl+Shift+O）→ 右上角 ⋮ → 导出书签</li>
                <li>Firefox：书签 → 管理书签 → 导入和备份 → 导出书签为 HTML</li>
                <li>Safari：文件 → 导出 → 书签</li>
              </ul>
            </div>
          </section>

        </div>
      </Modal>

      {scan && (
        <ImportPreview
          isOpen
          scan={scan}
          current={store}
          isPristineSeed={isPristineSeed}
          variant={parsedBackup ? 'backup' : 'html'}
          onConfirm={handleConfirmImport}
          onCancel={() => {
            setScan(null);
            setParsedBackup(null);
          }}
        />
      )}

      {report && (
        <ImportResultDialog isOpen report={report} onClose={() => setReport(null)} />
      )}
    </>
  );
}
