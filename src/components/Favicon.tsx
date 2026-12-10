import { useEffect, useState } from 'react';
import { FAVICON_TIMEOUT_MS } from '../constants';
import { getInitial, pickAccent } from '../utils/favicon';
import { extractDomain } from '../utils/url';

interface FaviconProps {
  url: string;
  name: string;
  size?: number;
}

/**
 * 网站图标。
 *
 * 改造前是浏览器直连第三方 favicon 服务：国内网络下经常既不成功也不报错
 * （请求悬挂），要等超时才降级，而且每次打开页面都要重新请求一遍。
 *
 * 现在改成请求本服务的 `/api/favicon?domain=xxx`：抓取、缓存、负缓存
 * 都在服务端完成，**第二次起是本地秒开**。
 *
 * 首次请求可能比较慢（服务端要现抓），这时前端超时后先显示首字母色块，
 * 不让界面空着等。
 */
export function Favicon({ url, name, size = 40 }: FaviconProps) {
  const domain = extractDomain(url);
  const [hasFailed, setHasFailed] = useState(false);

  // 网址变化时重置状态，重新尝试加载。
  useEffect(() => {
    setHasFailed(false);
  }, [url]);

  const src = domain ? `/api/favicon?domain=${encodeURIComponent(domain)}` : null;

  // 请求悬挂（既不 onLoad 也不 onError）时，超时后直接走降级。
  useEffect(() => {
    if (!src || hasFailed) {
      return;
    }
    const timer = window.setTimeout(() => setHasFailed(true), FAVICON_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [src, hasFailed]);

  const style = { width: size, height: size };

  if (!src || hasFailed) {
    const accent = pickAccent(name || url);
    return (
      <span
        style={style}
        aria-hidden="true"
        className={`inline-flex shrink-0 select-none items-center justify-center rounded-lg border-2 border-ink font-mono text-lg font-semibold ${accent.backgroundClass} ${accent.textClass}`}
      >
        {getInitial(name)}
      </span>
    );
  }

  return (
    <span
      style={style}
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 border-ink bg-white"
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        className="h-full w-full object-contain"
        onError={() => setHasFailed(true)}
      />
    </span>
  );
}
