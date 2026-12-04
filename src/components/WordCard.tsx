import { useState } from 'react';
import { BookOpen, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { WORDS } from '../data/words';
import { useMasteredWords } from '../store/useMasteredWords';
import { pickDailyIndex } from '../utils/daily';

/**
 * 首页「英语单词学习卡片」。
 *
 * 设计意图：首页从"网址货架"变成"一页日常"，单词卡是其中唯一带交互的一格——
 * 默认按自然日给一个词（今天刷新不变、明天自动换），「上一个 / 下一个」在此基础上顺延，
 * 「已掌握」落 localStorage，让这张卡在多天之后仍然有记忆。
 *
 * 词库来自 src/data/words.ts（48 个），全部本地渲染，不发任何网络请求。
 */
export function WordCard() {
  // 相对「今天那个词」的偏移量：上一个 = -1，下一个 = +1。
  const [offset, setOffset] = useState(0);
  const { masteredCount, isMastered, toggleMastered } = useMasteredWords();

  const index = pickDailyIndex(WORDS.length, offset);
  const item = WORDS[index];
  const mastered = isMastered(item.word);

  return (
    <article className="stamp-card flex h-full flex-col p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="stamp-tag bg-coral text-ink-fixed">
          <BookOpen className="h-3.5 w-3.5" />
          今日单词
        </span>
        <p className="font-mono text-xs tabular-nums text-ink-tertiary">
          已掌握 <span className="font-bold text-ink-secondary">{masteredCount}</span> /{' '}
          {WORDS.length}
        </p>
      </div>

      {/* 单词主体：单词 + 音标 + 词性 */}
      <div className="mt-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="text-3xl font-extrabold tracking-tight md:text-4xl">{item.word}</h3>
          <span className="font-mono text-sm text-ink-secondary">{item.phonetic}</span>
          <span className="stamp-tag bg-surface text-ink">{item.partOfSpeech}</span>
        </div>
        <p className="mt-3 text-base font-bold leading-relaxed">{item.meaning}</p>
      </div>

      {/* 例句：英文用衬线斜体，中文翻译做辅助 */}
      <div className="mt-4 rounded-lg border-2 border-ink bg-page p-3">
        <p className="font-serif text-base italic leading-relaxed">{item.example}</p>
        <p className="mt-1 text-xs text-ink-secondary">{item.exampleZh}</p>
      </div>

      {/* 交互区：上一个 / 下一个 / 已掌握 */}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink pt-4">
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

        <button
          type="button"
          onClick={() => toggleMastered(item.word)}
          aria-pressed={mastered}
          className={`stamp-btn ${mastered ? 'bg-butter text-ink-fixed' : 'stamp-btn-ghost'}`}
        >
          <Check className="h-4 w-4" />
          {mastered ? '已掌握' : '标记已掌握'}
        </button>
      </div>
    </article>
  );
}
