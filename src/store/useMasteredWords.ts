import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { saveSettings } from '../api/endpoints';
import { ApiError, OfflineError } from '../api/client';
import { useAdmin } from './useAdmin';

/**
 * 单词「已掌握」状态与间隔重复（SRS）进度。
 *
 * 改造后存在服务端的 settings 表里（多设备共享），localStorage 不再是真相源。
 *
 * ## 为什么是**模块级共享状态**而不是每个 hook 实例各存一份
 *
 * 首页的单词卡（WordCard）与 App 都要读同一份「已掌握」数据。
 * 早期实现让每个 `useMasteredWords()` 调用各存一份 state：
 * App 那份被服务端数据同步过，WordCard 那份永远是空的——
 * 于是「今日待复习 N」永远不出现，而 App 里的「已掌握 12 / 48」是对的，
 * 两处数字互相矛盾。共享一份 state 是唯一的解法。
 *
 * ## 落盘语义
 *
 * 先落盘成功才更新内存。单词进度是长期积累的资产，不是「丢了也无所谓」的统计。
 */

/**
 * 间隔重复的间隔（天）：1 → 3 → 7 → 15 → 30。
 *
 * 越往后间隔越长：刚学会的词要常看，记住很久的词偶尔看一眼就够。
 */
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 15, 30];

const DAY_MS = 24 * 60 * 60 * 1000;

/** 单个单词的复习进度。 */
export interface WordProgress {
  /** 已经复习过几轮：决定下一次间隔。 */
  stage: number;
  /** 下次该复习的时间（epoch ms）。 */
  nextReviewAt: number;
}

/* ───────────────────────── 模块级共享状态 ───────────────────────── */

let mastered: string[] = [];
let review: Record<string, WordProgress> = {};
let persistError: WordPersistNotice | null = null;

const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/* ───────────────────────── 落盘失败提示 ───────────────────────── */

/**
 * 单词进度落盘失败时给用户看的文案。
 *
 * 单词进度是长期积累的资产，落盘失败必须**明确提示**：
 * 早期实现只把失败记在一个从未被 UI 消费的布尔值里，用户点了「已掌握」
 * 却什么都没发生也看不到任何提示，等于静默丢数据。
 */
export interface WordPersistNotice {
  message: string;
  tone: 'error' | 'info';
  /** 每次失败递增，保证同一文案也能重复触发 UI 提示。 */
  seq: number;
}

let wordPersistSeq = 0;

function makeNotice(error: unknown): WordPersistNotice {
  wordPersistSeq += 1;
  const message =
    error instanceof OfflineError
      ? '连不上后端服务，单词进度没能保存。'
      : error instanceof ApiError
        ? error.message
        : '单词进度保存失败，本次修改未生效。';
  return { message, tone: 'error', seq: wordPersistSeq };
}

/* ───────────────────────── Hook ───────────────────────── */

export function useMasteredWords() {
  /**
   * 游客态不往服务端写单词进度。
   *
   * 单词进度是「我学到哪了」——本机自己的事。写设置要管理员权限，
   * 但游客点一下「记住了」就弹登录框会把学习流程打断。
   * 所以游客的进度只在本机内存里生效，不落服务端。
   */
  const { isAdmin } = useAdmin();
  const masteredSnapshot = useSyncExternalStore(subscribe, () => mastered, () => mastered);
  const reviewSnapshot = useSyncExternalStore(subscribe, () => review, () => review);
  const errorSnapshot = useSyncExternalStore(subscribe, () => persistError, () => persistError);

  const toggleMastered = useCallback(
    async (word: string): Promise<boolean> => {
      const isMastered = mastered.includes(word);
      const nextWords = isMastered
        ? mastered.filter((item) => item !== word)
        : [...mastered, word];

      // 取消「已掌握」时，连带清掉它的复习进度。
      const nextReview = { ...review };
      if (isMastered) {
        delete nextReview[word];
      } else {
        nextReview[word] = {
          stage: 0,
          nextReviewAt: Date.now() + REVIEW_INTERVALS_DAYS[0] * DAY_MS,
        };
      }

      try {
        if (isAdmin) {
          await saveSettings({ words: nextWords, wordsReview: nextReview });
        }
        mastered = nextWords;
        review = nextReview;
        persistError = null;
        emit();
        return true;
      } catch (error) {
        persistError = makeNotice(error);
        emit();
        return false;
      }
    },
    [isAdmin],
  );

  /**
   * 复习一个到期的单词：间隔往后推一档。
   *
   * 到最后一级就停在 30 天——再往后间隔太长，用户实际上不会再复习它，
   * 那这个词就该标记为「已掌握」而不是继续占用队列。
   */
  const advanceMastered = useCallback(
    async (word: string): Promise<boolean> => {
      const current = review[word];
      if (!current) {
        return false;
      }
      const stage = Math.min(current.stage + 1, REVIEW_INTERVALS_DAYS.length - 1);
      const nextReview = {
        ...review,
        [word]: { stage, nextReviewAt: Date.now() + REVIEW_INTERVALS_DAYS[stage] * DAY_MS },
      };
      try {
        if (isAdmin) {
          await saveSettings({ wordsReview: nextReview });
        }
        review = nextReview;
        persistError = null;
        emit();
        return true;
      } catch (error) {
        persistError = makeNotice(error);
        emit();
        return false;
      }
    },
    [isAdmin],
  );

  /**
   * 「还不熟」：把这个词退回第一档，明天再来。
   *
   * 与 advanceMastered 相反——复习时发现没记住，就把它排回队首。
   */
  const resetMastered = useCallback(
    async (word: string): Promise<boolean> => {
      const current = review[word];
      if (!current) {
        return false;
      }
      const nextReview = {
        ...review,
        [word]: { stage: 0, nextReviewAt: Date.now() + REVIEW_INTERVALS_DAYS[0] * DAY_MS },
      };
      try {
        if (isAdmin) {
          await saveSettings({ wordsReview: nextReview });
        }
        review = nextReview;
        persistError = null;
        emit();
        return true;
      } catch (error) {
        persistError = makeNotice(error);
        emit();
        return false;
      }
    },
    [isAdmin],
  );

  /** 导出/恢复时整体替换，同样走先落盘后更新内存。 */
  const replaceMastered = useCallback(
    async (next: string[]): Promise<boolean> => {
      try {
        if (isAdmin) {
          await saveSettings({ words: next });
        }
        mastered = next;
        persistError = null;
        emit();
        return true;
      } catch (error) {
        persistError = makeNotice(error);
        emit();
        return false;
      }
    },
    [isAdmin],
  );

  /** 以服务端为准同步一次（读库完成后调用）。 */
  const syncMastered = useCallback(
    (next: string[], nextReview?: Record<string, WordProgress>) => {
      mastered = next;
      if (nextReview) {
        review = nextReview;
      }
      emit();
    },
    [],
  );

  /** 今天到期、该复习的单词。 */
  const dueWords = useMemo(() => {
    const now = Date.now();
    return Object.entries(reviewSnapshot)
      .filter(([, progress]) => progress.nextReviewAt <= now)
      .map(([word]) => word)
      .sort((a, b) => reviewSnapshot[a].nextReviewAt - reviewSnapshot[b].nextReviewAt);
  }, [reviewSnapshot]);

  return {
    masteredCount: masteredSnapshot.length,
    isMastered: useCallback((word: string) => masteredSnapshot.includes(word), [masteredSnapshot]),
    toggleMastered,
    advanceMastered,
    resetMastered,
    getMastered: () => masteredSnapshot,
    replaceMastered,
    syncMastered,
    /** 今天到期、该复习的单词。 */
    dueWords,
    /** 最近一次落盘失败事件，UI 据此提示用户；成功后清空。 */
    persistError: errorSnapshot,
    /** 最近一次写入是否失败（persistError 的布尔派生值，便于条件渲染）。 */
    persistFailed: errorSnapshot !== null,
  };
}
