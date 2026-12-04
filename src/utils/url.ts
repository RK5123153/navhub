/**
 * 显式 scheme：`mailto:` / `javascript:` / `https:` 等。
 * 冒号前的字符集按 RFC 3986 收敛，避免把路径里的冒号误判成协议。
 */
const SCHEME_PATTERN = /^([a-z][a-z0-9+.-]*):(.*)$/i;

/** `host:port` 形态：冒号后是纯数字端口（含可选路径），不能误判成协议。 */
const HOST_PORT_PATTERN = /^\d+([/?#]|$)/;

/**
 * 常见非 http(s) 协议白名单。
 * 有了它，`tel:13800138000` 这类"协议名 + 纯数字"的输入仍能被识别为协议，
 * 否则会被 HOST_PORT_PATTERN 当成 host:port 补成 https://。
 *
 * 维护责任：新增浏览器 / 系统级协议方案时**必须**同步登记到本集合。
 * 漏登记的后果是：若该协议的 rest 恰为纯数字（如 `xxx:123`），会被 HOST_PORT_PATTERN
 * 误判成 host:port 并补成 `https://xxx:123` —— 仍然是 http(s)、不构成脚本执行风险，
 * 但会静默存成一个打不开的地址。因此宁可多登记；
 * 未登记且 rest 非纯数字的协议一律原样返回，由 isValidNormalizedUrl 拒绝。
 */
const KNOWN_NON_HTTP_SCHEMES = new Set([
  'mailto', 'tel', 'sms', 'callto', 'fax', 'ftp', 'ftps', 'sftp', 'ssh', 'telnet',
  'gopher', 'ldap', 'ldaps', 'news', 'nntp', 'irc', 'ircs', 'rtsp', 'mms', 'git',
  'javascript', 'vbscript', 'data', 'blob', 'file', 'about', 'chrome', 'chrome-extension',
  'edge', 'view-source', 'ws', 'wss', 'intent', 'magnet', 'geo', 'market', 'itms-apps',
  'steam', 'spotify', 'slack', 'tg', 'whatsapp', 'weixin', 'wechat', 'alipays', 'zoommtg',
]);

/** 合法主机名允许的字符：字母、数字、点、连字符，以及 IPv6 字面量的方括号与冒号。 */
const VALID_HOSTNAME = /^[a-z0-9.\-[\]:]+$/i;

interface SchemeInfo {
  scheme: string;
  rest: string;
}

/** 解析输入是否带显式协议；`host:port` 形态返回 null（视为无协议）。 */
function parseScheme(trimmed: string): SchemeInfo | null {
  const match = SCHEME_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }
  const scheme = match[1].toLowerCase();
  const rest = match[2];
  const isHttp = scheme === 'http' || scheme === 'https';
  if (!isHttp && !KNOWN_NON_HTTP_SCHEMES.has(scheme) && HOST_PORT_PATTERN.test(rest)) {
    return null;
  }
  return { scheme, rest };
}

/** 解析候选串为 http(s) 网址并剥离凭据；解析失败时原样返回，交给校验层拒绝。 */
function finalizeUrl(candidate: string): string {
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return candidate;
    }
    // 剥离内嵌凭据：否则导出备份会把 user:pass 一起带走。
    parsed.username = '';
    parsed.password = '';
    return parsed.href;
  } catch {
    return candidate;
  }
}

/**
 * 网址规范化：用户经常只输入 "github.com"，这里统一补全 https://，
 * 并用 URL 解析器做百分号编码与协议/主机小写化。
 * 返回空串表示输入为空；协议合法性由 isValidHttpUrl 负责。
 *
 * 关键约束：**显式非 http(s) 协议绝不补 `https://`**。
 * 补完之后 `new URL()` 往往又能成功解析（例如 `mailto:a@b.com` 会变成 `https://b.com/`），
 * 结果是用户想存邮件链接、却静默存成了一个无关网站。危险协议同理，必须由设计拒绝而不是靠运气。
 */
export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }

  const scheme = parseScheme(trimmed);
  if (scheme) {
    if (scheme.scheme === 'http' || scheme.scheme === 'https') {
      return finalizeUrl(trimmed);
    }
    // 显式非 http(s) 协议：原样返回，交由 isValidNormalizedUrl 判定为非法。
    return trimmed;
  }

  if (trimmed.startsWith('//')) {
    return finalizeUrl(`https:${trimmed}`);
  }
  // 无协议且含 @：多半是邮箱。补 https:// 后 @ 会被解析成 userinfo，
  // 前缀被静默丢弃（`a@b.com` → `https://b.com/`），因此直接判非法。
  if (trimmed.includes('@')) {
    return trimmed;
  }
  return finalizeUrl(`https://${trimmed}`);
}

/**
 * 判断「已规范化」的字符串是否为可用的 http(s) 网址。
 * 单独导出是为了让批量导入路径只构造一次 URL 对象（normalizeUrl 已经构造过一次）。
 */
export function isValidNormalizedUrl(normalized: string): boolean {
  if (!normalized) {
    return false;
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname;
    // 浏览器会把主机名里的空格编码成 %20 塞进 hostname（如 `https://exa mple.com`
    // → `exa%20mple.com`），那是一个永远打不开的坏链接，必须拒绝。
    if (!VALID_HOSTNAME.test(host)) {
      return false;
    }
    // 要求带点的域名（排除 "abc" 这类误输入），同时放行 localhost 以便收藏本地开发地址。
    return host === 'localhost' || host.includes('.');
  } catch {
    return false;
  }
}

/** 校验用户输入是否为可用的 http(s) 网址。 */
export function isValidHttpUrl(raw: string): boolean {
  return isValidNormalizedUrl(normalizeUrl(raw));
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

/** 提取域名（去掉 www.），失败返回空串。 */
export function extractDomain(raw: string): string {
  try {
    const parsed = new URL(normalizeUrl(raw));
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/** 卡片上展示用的短域名。 */
export function formatHost(raw: string): string {
  return extractDomain(raw) || raw;
}
