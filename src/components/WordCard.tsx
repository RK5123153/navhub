import { useState } from 'react';
import { BookOpen, Check, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { WORDS, type WordItem } from '../data/words';
import { useMasteredWords } from '../store/useMasteredWords';
import { pickDailyIndex } from '../utils/daily';

/**
 * 首页「英语单词学习卡片」。
 *
 * 两种模式：
 * - **日常**：按自然日给一个词（今天刷新不变、明天自动换），「上一个 / 下一个」在此基础上顺延。
 * - **复习**：走到期队列里的词（间隔重复 1/3/7/15/30 天）。
 *
 * 复习进度存在服务端（多设备共享），换台设备打开也能接着复习。
 */
export function WordCard() {
  // 相对「今天那个词」的偏移量：上一个 = -1，下一个 = +1。
  const [offset, setOffset] = useState(0);
  const [isReviewing, setIsReviewing] = useState(false);
  const [reviewIndex, setReviewIndex] = useState(0);
  const { masteredCount, isMastered, toggleMastered, advanceMastered, resetMastered, dueWords } =
    useMasteredWords();

  const index = pickDailyIndex(WORDS.length, offset);
  const item = WORDS[index];

  // 复习模式：按到期顺序取词；队列空了自动回到日常模式。
  const reviewWord = isReviewing ? dueWords[reviewIndex] : null;
  const reviewItem: WordItem | undefined = reviewWord
    ? WORDS.find((word) => word.word === reviewWord)
    : undefined;

  const handleRemember = async () => {
    if (!reviewWord) {
      return;
    }
    await advanceMastered(reviewWord);
    if (reviewIndex + 1 < dueWords.length) {
      setReviewIndex((prev) => prev + 1);
    } else {
      setIsReviewing(false);
      setReviewIndex(0);
    }
  };

  const handleStillFuzzy = async () => {
    if (!reviewWord) {
      return;
    }
    await resetMastered(reviewWord);
    if (reviewIndex + 1 < dueWords.length) {
      setReviewIndex((prev) => prev + 1);
    } else {
      setIsReviewing(false);
      setReviewIndex(0);
    }
  };

  const shown = reviewItem ?? item;
  const mastered = isMastered(shown.word);

  return (
    <article className="stamp-card flex h-full flex-col p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="stamp-tag bg-coral text-ink-fixed">
          <BookOpen className="h-3.5 w-3.5" />
          {isReviewing ? '复习单词' : '今日单词'}
        </span>
        <div className="flex items-center gap-2">
          {dueWords.length > 0 && !isReviewing && (
            <button
              type="button"
              onClick={() => {
                setIsReviewing(true);
                setReviewIndex(0);
              }}
              className="stamp-btn stamp-btn-ghost px-2 py-1 text-xs"
            >
              今日待复习 <span className="font-mono tabular-nums">{dueWords.length}</span>
            </button>
          )}
          <p className="font-mono text-xs tabular-nums text-ink-tertiary">
            已掌握 <span className="font-bold text-ink-secondary">{masteredCount}</span> /{' '}
            {WORDS.length}
          </p>
        </div>
      </div>

      {/* 单词主体：单词 + 音标 + 词性 */}
      <div className="mt-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="text-3xl font-extrabold tracking-tight md:text-4xl">{shown.word}</h3>
          <span className="font-mono text-sm text-ink-secondary">{shown.phonetic}</span>
          <span className="stamp-tag bg-surface text-ink">{shown.partOfSpeech}</span>
        </div>
        <p className="mt-3 text-base font-bold leading-relaxed">{shown.meaning}</p>
      </div>

      {/* 例句：英文用衬线斜体，中文翻译做辅助 */}
      <div className="mt-4 rounded-lg border-2 border-ink bg-page p-3">
        <p className="font-serif text-base italic leading-relaxed">{shown.example}</p>
        <p className="mt-1 text-xs text-ink-secondary">{shown.exampleZh}</p>
      </div>

      {/* 交互区：上一个 / 下一个 / 已掌握 */}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink pt-4">
        {isReviewing ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleStillFuzzy}
              aria-label="还不熟，明天再来"
              title="还不熟"
              className="stamp-btn stamp-btn-ghost px-2 py-1 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              还不熟
            </button>
            <span className="font-mono text-xs tabular-nums text-ink-tertiary">
              {reviewIndex + 1} / {dueWords.length}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOffset((prev) => prev - 1)}
              aria-label="上一个单词"
              title="上一个"
              className="stamp-icon-btn"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setOffset((prev) => prev + 1)}
              aria-label="下一个单词"
              title="下一个"
              className="stamp-icon-btn"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span className="ml-1 font-mono text-xs tabular-nums text-ink-tertiary">
              {String(index + 1).padStart(2, '0')} / {WORDS.length}
            </span>
          </div>
        )}

        <div className="flex items-center gap-2">
          {isReviewing && (
            <>
              <button
                type="button"
                onClick={() => {
                  setIsReviewing(false);
                  setReviewIndex(0);
                }}
                className="stamp-btn stamp-btn-ghost px-2 py-1 text-xs"
              >
                退出复习
              </button>
              <button
                type="button"
                onClick={() => void handleRemember()}
                className="stamp-btn stamp-btn-primary px-2 py-1 text-xs"
              >
                <Check className="h-3.5 w-3.5" />
                记住了
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void toggleMastered(shown.word)}
            aria-pressed={mastered}
            className={`stamp-btn ${mastered ? 'bg-butter text-ink-fixed' : 'stamp-btn-ghost'}`}
          >
            <Check className="h-4 w-4" />
            {mastered ? '已掌握' : '标记已掌握'}
          </button>
        </div>
      </div>
    </article>
  );
}
