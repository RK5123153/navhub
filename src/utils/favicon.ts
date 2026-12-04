import { extractDomain } from './url';

/** favicon 服务的候选列表：按顺序尝试，全部失败后由 Favicon 组件降级为首字母色块。 */
export function getFaviconSources(rawUrl: string): string[] {
  const domain = extractDomain(rawUrl);
  if (!domain) {
    return [];
  }
  return [
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`,
    `https://icon.horse/icon/${encodeURIComponent(domain)}`,
  ];
}

/** 取站点名首字符（兼容 emoji / 中文等多码点字符）。 */
export function getInitial(name: string): string {
  const chars = Array.from(name.trim());
  const first = chars[0] ?? '?';
  return /[a-z0-9]/i.test(first) ? first.toUpperCase() : first;
}

/** 首字母色块的配色：文字色随底色深浅变化，保证对比度。 */
export interface AccentStyle {
  backgroundClass: string;
  textClass: string;
}

const ACCENTS: AccentStyle[] = [
  { backgroundClass: 'bg-butter', textClass: 'text-ink-fixed' },
  { backgroundClass: 'bg-coral', textClass: 'text-ink-fixed' },
  { backgroundClass: 'bg-orange', textClass: 'text-ink-fixed' },
  { backgroundClass: 'bg-teal', textClass: 'text-cream-fixed' },
];

/** 同一个站点名永远得到同一个颜色，避免列表里色块颜色乱跳。 */
export function pickAccent(seed: string): AccentStyle {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 100003;
  }
  return ACCENTS[hash % ACCENTS.length];
}
