import { STORE_STORAGE_KEY, THEME_STORAGE_KEY, WORD_MASTERED_STORAGE_KEY } from '../constants';
import type { BookmarkStore } from '../types';
import { parseStoreJson } from './parse';

/**
 * 读取改造前留在 localStorage 里的数据。
 *
 * ## 为什么保留这些读取口
 *
 * 换库之后 localStorage 里那份数据**不删**：它是唯一的回滚兜底——
 * 万一迁移出问题，用户还能从旧数据里把收藏捞回来。这些函数只读不写，
 * 也不做任何清理。
 *
 * ## 读取失败一律按「没有旧数据」处理
 *
 * localStorage 可能被禁用（隐私模式）、可能已被清空、可能存的是损坏的串。
 * 任何一种情况下都应该走「新装用户」的路径（写入示例数据），
 * 而不是让整个启动流程崩掉。
 */

/** 读取旧的收藏与分类。读不到返回 null。 */
export function readLegacyStore(): BookmarkStore | null {
  try {
    const raw = window.localStorage.getItem(STORE_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    return parseStoreJson(raw);
  } catch {
    return null;
  }
}

/** 读取旧的主题偏好。 */
export function readLegacyTheme(): 'light' | 'dark' {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
  } catch {
    // 读不到就按系统偏好走。
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** 读取旧的「已掌握单词」列表。 */
export function readLegacyWords(): string[] {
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
    return [];
  }
}

/** 读取旧的「已看过首次引导」标记。 */
export function readLegacyOnboardingSeen(): boolean {
  try {
    return window.localStorage.getItem('navhub.onboarding.done') === '1';
  } catch {
    return false;
  }
}
