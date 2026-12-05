import { useCallback, useEffect, useRef, useState } from 'react';
import { WORD_MASTERED_STORAGE_KEY } from '../constants';
import { readRaw, writeRaw } from '../utils/storage';

/** 读取已掌握单词列表；数据损坏或 localStorage 不可用时退回空列表。 */
function readMastered(): string[] {
  const raw = readRaw(WORD_MASTERED_STORAGE_KEY);
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    // 数据损坏：不阻塞渲染，按「一个都没掌握」处理。
    return [];
  }
}

/**
 * 单词进度落盘失败时给用户看的文案。
 *
 * 单词进度是长期积累的资产，落盘失败必须**明确提示**：
 * 早期实现只把失败记在一个从未被 UI 消费的布尔值里，用户点了「已掌握」
 * 却什么都没发生也看不到任何提示，等于静默丢数据。
 */
const WORD_PERSIST_ERROR_MESSAGE =
  '单词进度保存失败：超出浏览器存储上限，本次修改未生效。请先导出备份并清理浏览器存储。';

/** 落盘失败事件：带 seq，保证连续多次失败都能各弹一次提示。 */
export interface WordPersistNotice {
  message: string;
  tone: 'error' | 'info';
  /** 每次失败递增，保证同一文案也能重复触发 UI 提示。 */
  seq: number;
}

let wordPersistSeq = 0;

function makeNotice(message: string, tone: WordPersistNotice['tone']): WordPersistNotice {
  wordPersistSeq += 1;
  return { message, tone, seq: wordPersistSeq };
}

/**
 * 单词「已掌握」状态：纯本地状态，落到 localStorage。
 *
 * 存的是单词字符串数组而不是下标：词库增删条目时，已掌握记录仍然有效。
 *
 * 落盘语义与 useBookmarks 的 commit 一致：**先落盘成功才更新内存**。
 * 旧实现用 useEffect（先更新内存、后落盘、失败静默忽略），会导致两个问题：
 * ① 用户看到「已掌握」标记，刷新后消失，且没有任何提示；
 * ② 做全量备份/快照时可能拍到一个「内存新、磁盘旧」的状态，备份出的文件里
 *    单词进度是过时的。
 * 单词进度是长期积累的资产，不是「丢了也无所谓」的统计，因此不接受 best-effort。
 */
export function useMasteredWords() {
  const [mastered, setMastered] = useState<string[]>(readMastered);
  const [persistError, setPersistError] = useState<WordPersistNotice | null>(null);
  const masteredRef = useRef<string[]>(mastered);

  const toggleMastered = useCallback((word: string): boolean => {
    const prev = masteredRef.current;
    const next = prev.includes(word) ? prev.filter((item) => item !== word) : [...prev, word];
    if (!writeRaw(WORD_MASTERED_STORAGE_KEY, JSON.stringify(next))) {
      // 落盘失败：内存状态也不改，避免「提示成功但刷新后消失」。
      setPersistError(makeNotice(WORD_PERSIST_ERROR_MESSAGE, 'error'));
      return false;
    }
    masteredRef.current = next;
    setMastered(next);
    setPersistError(null);
    return true;
  }, []);

  // 供备份/快照读取当前内存态。commit 语义保证内存 === 磁盘，可直接采信。
  const getMastered = useCallback(() => masteredRef.current, []);

  const isMastered = useCallback((word: string) => mastered.includes(word), [mastered]);

  // 导出/恢复时整体替换，同样走先落盘后更新内存。
  const replaceMastered = useCallback((next: string[]): boolean => {
    if (!writeRaw(WORD_MASTERED_STORAGE_KEY, JSON.stringify(next))) {
      setPersistError(makeNotice(WORD_PERSIST_ERROR_MESSAGE, 'error'));
      return false;
    }
    masteredRef.current = next;
    setMastered(next);
    setPersistError(null);
    return true;
  }, []);

  // 组件卸载时清掉失败标记的副作用无必要，这里只在挂载时重置一次。
  useEffect(() => {
    masteredRef.current = mastered;
  }, [mastered]);

  return {
    masteredCount: mastered.length,
    isMastered,
    toggleMastered,
    getMastered,
    replaceMastered,
    /** 最近一次落盘失败事件，UI 据此提示用户；成功后清空。 */
    persistError,
    /** 最近一次写入是否失败（persistError 的布尔派生值，便于条件渲染）。 */
    persistFailed: persistError !== null,
  };
}
