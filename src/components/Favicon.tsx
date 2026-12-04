import { useEffect, useState } from 'react';
import { FAVICON_TIMEOUT_MS } from '../constants';
import { getFaviconSources, getInitial, pickAccent } from '../utils/favicon';

interface FaviconProps {
  url: string;
  name: string;
  size?: number;
}

/**
 * 网站图标：依次尝试 favicon 服务，全部失败或超时后降级为首字母色块。
 * 外层固定尺寸 + overflow-hidden，保证图标加载失败/慢加载都不会撑破布局。
 */
export function Favicon({ url, name, size = 40 }: FaviconProps) {
  const sources = getFaviconSources(url);
  const [failedCount, setFailedCount] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);

  // 网址变化时重置状态，重新尝试加载。
  useEffect(() => {
    setFailedCount(0);
    setIsLoaded(false);
  }, [url]);

  // 请求悬挂（既不 onLoad 也不 onError）时，超时后直接走降级。
  useEffect(() => {
    if (isLoaded || failedCount >= sources.length) {
      return;
    }
    const timer = window.setTimeout(() => {
      setFailedCount(sources.length);
    }, FAVICON_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [failedCount, isLoaded, sources.length]);

  const style = { width: size, height: size };

  if (failedCount >= sources.length) {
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
        src={sources[failedCount]}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        className="h-full w-full object-contain"
        onLoad={() => setIsLoaded(true)}
        onError={() => setFailedCount((prev) => prev + 1)}
      />
    </span>
  );
}
