import {
  extractDomain as extractDomainShared,
  formatHost as formatHostShared,
  isValidHttpUrl as isValidHttpUrlShared,
  isValidNormalizedUrl as isValidNormalizedUrlShared,
  normalizeUrl as normalizeUrlShared,
  parseScheme,
} from '../../shared/url.mjs';

/**
 * 网址工具的前端封装。
 *
 * 真正的实现在 `shared/url.mjs`：后端要用**完全相同**的规则算判重键
 * `url_norm`，两边一旦分叉，用户就会看到「保存成功但列表出现两条一样的收藏」。
 * 这里只做类型标注，不复制逻辑。
 */

/** 网址规范化：补全协议、百分号编码、协议/主机小写化。 */
export function normalizeUrl(raw: string): string {
  return normalizeUrlShared(raw);
}

/** 判断「已规范化」的字符串是否为可用的 http(s) 网址。 */
export function isValidNormalizedUrl(normalized: string): boolean {
  return isValidNormalizedUrlShared(normalized);
}

/** 校验用户输入是否为可用的 http(s) 网址。 */
export function isValidHttpUrl(raw: string): boolean {
  return isValidHttpUrlShared(raw);
}

/** 提取域名（去掉 www.），失败返回空串。 */
export function extractDomain(raw: string): string {
  return extractDomainShared(raw);
}

/** 卡片上展示用的短域名。 */
export function formatHost(raw: string): string {
  return formatHostShared(raw);
}

/** 网址被拒的原因，供 UI 给出用户看得懂的提示。 */
export type UrlIssue = 'empty' | 'unsupported-protocol' | 'email-like' | 'invalid';

/** 返回 null 表示合法；否则返回被拒原因。 */
export function getUrlIssue(raw: string): UrlIssue | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'empty';
  }
  const scheme = parseScheme(trimmed);
  if (scheme && scheme.scheme !== 'http' && scheme.scheme !== 'https') {
    return 'unsupported-protocol';
  }
  if (!scheme && !trimmed.startsWith('//') && trimmed.includes('@')) {
    return 'email-like';
  }
  return isValidHttpUrl(trimmed) ? null : 'invalid';
}
