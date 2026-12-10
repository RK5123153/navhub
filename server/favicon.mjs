import { extractDomain } from '../shared/url.mjs';

/**
 * favicon 抓取与缓存。
 *
 * ## 为什么改到服务端
 *
 * 改造前浏览器直连 `google.com/s2/favicons` 与 `icon.horse`：国内网络下
 * 经常既不成功也不报错（请求悬挂），要等 4 秒超时才降级。
 * 改成服务端抓 + 落盘缓存之后：**第二次起是本地秒开**。
 *
 * ## 抓取顺序
 *
 * 1. 站点自己的 `/favicon.ico`（最标准，也最不依赖第三方）
 * 2. `/apple-touch-icon.png`（iOS 主屏图标，通常是 180×180 的高质量 PNG）
 * 3. 站点 manifest 里声明的图标
 * 4. 第三方兜底服务（前面都拿不到时）
 *
 * ## 三条硬约束
 *
 * - **只抓用户已经收藏的域名**：这个服务跑在用户自己的机器上，
 *   但它仍然会替用户向外部站点发请求；没收藏过的域名不该被探测。
 * - **大小上限 256KB**：图标不该有这么大，超了说明抓到的不是图标。
 * - **超时与重定向上限**：避免一个站点把请求线程吊住。
 */

/** 单次请求超时。 */
const REQUEST_TIMEOUT_MS = 5000;
/** 响应体大小上限（字节）。 */
const MAX_BYTES = 256 * 1024;
/** 最多跟随几次重定向。 */
const MAX_REDIRECTS = 3;
/** 负缓存的有效期：这段时间内不再重试抓取。 */
const NEGATIVE_TTL_MS = 6 * 60 * 60 * 1000;

const USER_AGENT =
  'Mozilla/5.0 (compatible; NavHub/1.0; +favicon-cache) AppleWebKit/537.36 Chrome/120 Safari/537.36';

/** 只接受这些图片类型：拿到 HTML 错误页当图标会让页面变成一张白图。 */
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/svg+xml', 'image/webp', 'image/ico', 'image/apng', 'image/avif']);

/**
 * 抓一个 URL，带超时、大小与重定向限制。
 *
 * 返回 null 表示失败（超时、超大、非图片类型、重定向过多）。
 */
async function fetchImage(rawUrl, redirectCount = 0) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(rawUrl, {
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'image/*' },
    });
    // 手动处理重定向：自己数次数，避免被无限重定向拖住。
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || redirectCount >= MAX_REDIRECTS) {
        return null;
      }
      return fetchImage(new URL(location, rawUrl).toString(), redirectCount + 1);
    }
    if (!response.ok) {
      return null;
    }
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_MIME.has(mime)) {
      return null;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      return null;
    }
    return { mime, bytes: buffer };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 从站点 manifest 里挑一个图标。
 *
 * manifest 里的 icons 数组没有固定顺序：优先挑尺寸最大的方形图标，
 * 再退而求其次挑第一个 png。
 */
function pickManifestIcon(manifest) {
  const icons = Array.isArray(manifest?.icons) ? manifest.icons : [];
  if (icons.length === 0) {
    return null;
  }
  const sized = icons
    .filter((icon) => typeof icon?.src === 'string' && icon.src)
    .map((icon) => ({
      src: icon.src,
      size: Number.parseInt(String(icon.sizes ?? '0').split(' ')[0] ?? '0', 10) || 0,
      type: typeof icon.type === 'string' ? icon.type : '',
    }))
    .sort((a, b) => b.size - a.size);
  return sized[0]?.src ?? null;
}

/**
 * 依次尝试各个来源，返回第一个成功的。
 */
async function probeDomain(domain) {
  const origin = `https://${domain}`;

  const direct = await fetchImage(`${origin}/favicon.ico`);
  if (direct) {
    return direct;
  }

  const apple = await fetchImage(`${origin}/apple-touch-icon.png`);
  if (apple) {
    return apple;
  }

  // manifest：常见路径都试一遍。
  for (const path of ['/manifest.json', '/site.webmanifest', '/manifest.webmanifest']) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${origin}${path}`, {
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });
      if (!response.ok) {
        continue;
      }
      const manifest = await response.json();
      const iconSrc = pickManifestIcon(manifest);
      if (!iconSrc) {
        continue;
      }
      const icon = await fetchImage(new URL(iconSrc, `${origin}${path}`).toString());
      if (icon) {
        return icon;
      }
    } catch {
      // 这个 manifest 路径不存在或超时：试下一个。
    } finally {
      clearTimeout(timer);
    }
  }

  // 第三方兜底：前面都拿不到时才用。
  const fallback = await fetchImage(
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`,
  );
  return fallback;
}

/**
 * 取某个域名的 favicon。
 *
 * 命中缓存直接返回二进制（本地秒开）；没命中就抓一次并落盘，
 * 抓不到也记一条负缓存，避免每次渲染都去重试一个拿不到的域名。
 */
export async function getFavicon(db, domain, isAllowed) {
  const key = domain.trim().toLowerCase();
  if (!key) {
    return null;
  }

  const cached = db.prepare('SELECT mime, bytes, fetched_at, failed_at FROM favicon_cache WHERE domain = ?').get(key);
  if (cached) {
    if (cached.failed_at) {
      // 负缓存还在有效期内：直接放弃，别再打一次网络请求。
      if (Date.now() - cached.failed_at < NEGATIVE_TTL_MS) {
        return null;
      }
    } else {
      return { mime: cached.mime, bytes: Buffer.from(cached.bytes) };
    }
  }

  // 只抓用户已经收藏的域名：见文件头的「三条硬约束」。
  if (!isAllowed(key)) {
    return null;
  }

  const result = await probeDomain(key);
  const now = Date.now();
  if (result) {
    db.prepare(
      `INSERT INTO favicon_cache (domain, mime, bytes, fetched_at, failed_at)
       VALUES (?, ?, ?, ?, NULL)
       ON CONFLICT(domain) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes,
                                          fetched_at = excluded.fetched_at, failed_at = NULL`,
    ).run(key, result.mime, result.bytes, now);
    return result;
  }

  db.prepare(
    `INSERT INTO favicon_cache (domain, mime, bytes, fetched_at, failed_at)
     VALUES (?, '', ?, ?, ?)
     ON CONFLICT(domain) DO UPDATE SET failed_at = excluded.failed_at`,
  ).run(key, Buffer.alloc(0), now, now);
  return null;
}

/** 该域名是否在用户的收藏里。 */
export function makeDomainChecker(bookmarks) {
  const domains = new Set();
  for (const bookmark of bookmarks) {
    const domain = extractDomain(bookmark.url);
    if (domain) {
      domains.add(domain.toLowerCase());
    }
  }
  return (domain) => domains.has(domain);
}
