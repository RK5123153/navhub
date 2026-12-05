import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, FileText, History, RotateCcw, ShieldAlert, Upload } from 'lucide-react';
import { CORRUPT_STORAGE_KEY } from '../constants';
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
  buildRestoreReport,
  createBackup,
  downloadText,
  parseBackup,
  serializeBackup,
  type ParsedBackup,
} from '../utils/backup';
import { scanBackupJson, scanBookmarksHtml } from '../utils/importScan';
import { parseStoreJsonWithStats } from '../utils/parse';
import { readRaw } from '../utils/storage';
import { isSnapshotSupported } from '../utils/snapshot';
import { mergeStores } from '../utils/storeMerge';
import { ImportPreview, ImportResultDialog } from './ImportDialogs';
import { Modal } from './Modal';

interface ImportExportProps {
  isOpen: boolean;
  store: BookmarkStore;
  /** 当前数据是否仍是内置示例（决定导入的默认模式）。 */
  isPristineSeed: boolean;
  /** 当前主题与单词进度：备份必须覆盖全部数据资产，而不只有 store。 */
  theme: 'light' | 'dark';
  words: string[];
  /** 是否已看过首次引导（属于用户偏好，纳入备份）。 */
  onboardingSeen: boolean;
  /** 返回 false 表示落盘失败（多为超出存储上限），此时必须保留弹窗并提示。 */
  onReplaceStore: (next: BookmarkStore) => boolean;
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
  ) => boolean;
  onResetSeed: () => boolean;
  /** 破坏性操作前存一份撤销点；返回 null 表示没存成（不支持压缩 / 配额不足）。 */
  onCreateSnapshot: (reason: 'before-import' | 'before-reset') => Promise<SnapshotMeta | null>;
  onNotify: (message: string, tone: ToastItem['tone']) => void;
  onClose: () => void;
}

/**
 * 导入 / 导出：全量备份、浏览器书签导入、恢复预置数据、损坏数据抢救。
 *
 * 浏览器书签走「扫描 → 预览 → 物化」三步：用户在看清单、选模式、选文件夹之后才写入。
 * 旧实现是「解析成功就问要不要覆盖」，用户看不到会丢掉什么、跳过了什么。
 *
 * **备份恢复不走物化**：备份是本应用自己写出去的完整快照，必须原样恢复。
 * 早期实现把它也塞进物化流水线，而那条流水线是为「书签 HTML 里本来就没有
 * 备注 / 标签 / 访问数」设计的，结果恢复后这些字段全被清空、分类层级被拍平、
 * 书签 id 全部重生成——用户导出的「完整备份」恢复出一堆空壳，比没有备份更糟。
 */
export function ImportExport({
  isOpen,
  store,
  isPristineSeed,
  theme,
  words,
  onboardingSeen,
  onReplaceStore,
  onRestoreBackup,
  onResetSeed,
  onCreateSnapshot,
  onNotify,
  onClose,
}: ImportExportProps) {
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const htmlInputRef = useRef<HTMLInputElement>(null);
  const [isConfirmingReset, setIsConfirmingReset] = useState(false);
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
      setIsConfirmingReset(false);
      setScan(null);
      setParsedBackup(null);
      setReport(null);
      setIsBusy(false);
    }
  }, [isOpen]);

  const handleExport = () => {
    // 备份覆盖全部用户数据资产。旧实现只导出 store，
    // 导致主题偏好与单词学习进度不在备份范围内——用户以为备份了，换设备后进度清零。
    downloadText(
      serializeBackup(createBackup(store, theme, words, onboardingSeen)),
      backupFileName(),
    );
    onNotify('已导出完整备份（含主题与单词进度）', 'success');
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
    // 覆盖模式会丢掉现有数据，导入前必须存撤销点。
    // 存不成也不阻塞导入（快照是加分项不是前置条件），但要如实告知。
    const snapshot = await onCreateSnapshot('before-import');
    if (!snapshot) {
      onNotify('没能保存撤销点（存储空间不足或浏览器不支持），本次导入无法回滚。', 'info');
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
      saved = onRestoreBackup(
        finalStore,
        parsedBackup.theme,
        parsedBackup.words,
        parsedBackup.onboardingSeen,
      );
    } else {
      saved = onReplaceStore(result.store);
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

  const handleReset = async () => {
    await onCreateSnapshot('before-reset');
    if (!onResetSeed()) {
      return;
    }
    setIsConfirmingReset(false);
    onNotify('已恢复预置数据', 'success');
    onClose();
  };

  const hasCorruptBackup = readRaw(CORRUPT_STORAGE_KEY) !== null;
  const handleDownloadCorrupt = () => {
    const raw = readRaw(CORRUPT_STORAGE_KEY);
    if (!raw) {
      onNotify('没有找到损坏数据的备份。', 'info');
      return;
    }
    downloadText(raw, `navhub-corrupt-${new Date().toISOString().slice(0, 10)}.json`);
    onNotify('已下载损坏的原始数据，可交给开发者协助恢复。', 'success');
  };

  return (
    <>
      <Modal isOpen={isOpen} title="导入 / 导出" onClose={onClose} maxWidthClass="max-w-xl">
        <div className="flex flex-col gap-5">
          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <h3 className="text-sm font-extrabold">导出备份</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              把当前 {store.bookmarks.length} 个收藏、{store.categories.length} 个分类，
              连同主题偏好与单词进度一起保存为 JSON 文件。
            </p>
            <p className="mt-2 rounded-lg border-2 border-ink bg-butter p-2.5 text-xs font-bold text-ink-fixed">
              导出到文件是唯一能跨「清缓存、换设备、Safari 7 天清理」存活的方式。
              建议每隔一段时间点一次。
            </p>
            <button
              type="button"
              className="stamp-btn stamp-btn-primary mt-3"
              onClick={handleExport}
            >
              <Download className="h-4 w-4" />
              导出完整备份
            </button>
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
            <p className="mt-2 font-mono text-xs text-ink-tertiary">
              书签 HTML：Chrome「书签管理器 → 导出书签」得到的 bookmarks.html。
            </p>
          </section>

          {hasCorruptBackup && (
            <section className="rounded-lg border-2 border-ink bg-coral p-4 shadow-stamp-sm">
              <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-ink-fixed">
                <ShieldAlert className="h-4 w-4" />
                有损坏的数据待抢救
              </h3>
              <p className="mt-1 text-sm text-ink-fixed">
                上次启动时发现本地数据损坏，原始内容已保留。
                下载后可以交给开发者协助恢复——不要清空浏览器存储，否则它会一起消失。
              </p>
              <button
                type="button"
                className="stamp-btn stamp-btn-primary mt-3"
                onClick={handleDownloadCorrupt}
              >
                <Download className="h-4 w-4" />
                下载损坏的原始数据
              </button>
            </section>
          )}

          <section className="rounded-lg border-2 border-ink bg-page p-4 shadow-stamp-sm">
            <h3 className="text-sm font-extrabold">恢复预置数据</h3>
            <p className="mt-1 text-sm text-ink-secondary">
              丢弃当前全部修改，回到内置的示例收藏。操作前会自动存一份撤销点。
            </p>
            {isConfirmingReset ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-ink">确定要覆盖当前数据吗？</span>
                <button type="button" className="stamp-btn stamp-btn-primary" onClick={handleReset}>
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

          {!isSnapshotSupported() && (
            <p className="flex items-start gap-2 text-xs text-ink-secondary">
              <History className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                当前浏览器不支持撤销点功能（需要较新的浏览器）。请更频繁地导出备份。
              </span>
            </p>
          )}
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
