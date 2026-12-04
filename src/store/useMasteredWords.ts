import { useCallback, useEffect, useState } from 'react';
import { WORD_MASTERED_STORAGE_KEY } from '../constants';

/** 读取已掌握单词列表；数据损坏或 localStorage 不可用时退回空列表。 */
function readMastered(): string[] {
  try {
    const raw = window.localStorage.getItem(WORD_MASTERED_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    // 隐私模式或数据损坏：不阻塞渲染，按「一个都没掌握」处理。
    return [];
  }
}

/**
 * 单词「已掌握」状态：纯本地状态，落到 localStorage。
 *
 * 存的是单词字符串数组而不是下标：词库增删条目时，已掌握记录仍然有效。
 * 写入失败（超出配额 / 隐私模式）时静默忽略，不影响本次会话内的标记效果。
 */
export function useMasteredWords() {
  const [mastered, setMastered] = useState<string[]>(readMastered);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORD_MASTERED_STORAGE_KEY, JSON.stringify(mastered));
    } catch {
      // 忽略持久化失败：界面上的标记状态仍然可用。
    }
  }, [mastered]);

  const isMastered = useCallback(
    (word: string) => mastered.includes(word),
    [mastered],
  );

  const toggleMastered = useCallback((word: string) => {
    setMastered((prev) =>
      prev.includes(word) ? prev.filter((item) => item !== word) : [...prev, word],
    );
  }, []);

  return { masteredCount: mastered.length, isMastered, toggleMastered };
}
