/**
 * 网址规范化与校验。
 *
 * ## 为什么放在 shared/ 而不是只留一份
 *
 * 前后端都要用同一套规则，但它们跑在不同的运行时里（浏览器 ESM / Node ESM）。
 * 判重键 `url_norm` 由后端写入，而前端表单也用它做实时校验——两边只要有一处
 * 行为不同，用户就会看到「保存成功了，但列表里出现两条一模一样的收藏」。
 * 所以规则只写一份：前端 `src/utils/url.ts` 薄封装它，后端直接 import 它。
 *
 * 这里的实现逻辑与改造前的 `src/utils/url.ts` 完全一致，迁移时逐条比对过行为。
 */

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

/**
 * 解析输入是否带显式协议；`host:port` 形态返回 null（视为无协议）。
 *
 * 导出给前端：`getUrlIssue` 需要它来做协议判定，
 * 不能在前端另写一份，否则两边的协议识别会分叉。
 */
export function parseScheme(trimmed) {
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
function finalizeUrl(candidate) {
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
 *
 * 关键约束：**显式非 http(s) 协议绝不补 `https://`**。
 */
export function normalizeUrl(raw) {
  const trimmed = String(raw ?? '').trim();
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
 */
export function isValidNormalizedUrl(normalized) {
  if (!normalized) {
    return false;
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname;
    // 浏览器会把主机名里的空格编码成 %20 塞进 hostname，那是一个永远打不开的坏链接。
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
export function isValidHttpUrl(raw) {
  return isValidNormalizedUrl(normalizeUrl(raw));
}

/**
 * 提取域名（去掉 www.），失败返回空串。
 */
export function extractDomain(raw) {
  try {
    const parsed = new URL(normalizeUrl(raw));
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/** 卡片上展示用的短域名。 */
export function formatHost(raw) {
  return extractDomain(raw) || raw;
}
