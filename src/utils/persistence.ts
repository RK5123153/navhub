export type PlatformKind = 'ios' | 'android' | 'desktop';

/**
 * 当前运行在哪种平台上。
 *
 * 判定失败时保守返回 `desktop`：代价不对称——
 * 漏报 iOS 只是少了一层前置提醒（还有常驻横幅兜底）；
 * 误报 iOS 会让桌面用户被强制先装 PWA 才能导入，纯属摩擦、伤害转化。
 */
export function detectPlatform(): PlatformKind {
  if (typeof navigator === 'undefined') {
    return 'desktop';
  }
  const ua = navigator.userAgent;
  // iPad 伪装成 Mac：靠触摸点数量识别，否则会被误判成桌面而漏掉 iOS 提醒。
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) {
    return 'ios';
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  return 'desktop';
}

export type SurfaceKind = 'installed' | 'browser' | 'ambiguous' | 'unknown';

/**
 * 当前是在主屏应用里还是在浏览器标签页里。
 *
 * `fullscreen` 必须判为 `ambiguous`：普通标签页调用 Fullscreen API 也会匹配
 * `display-mode: fullscreen`，误判成「已安装」会让用户以为数据受保护。
 */
export function detectSurface(): SurfaceKind {
  if (typeof window === 'undefined') {
    return 'unknown';
  }
  // iOS Safari 的私有标记：主屏应用里为 true。
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  if (standalone === true) {
    return 'installed';
  }
  if (typeof window.matchMedia !== 'function') {
    return 'unknown';
  }
  if (window.matchMedia('(display-mode: standalone)').matches) {
    return 'installed';
  }
  if (window.matchMedia('(display-mode: fullscreen)').matches) {
    return 'ambiguous';
  }
  if (window.matchMedia('(display-mode: browser)').matches) {
    return 'browser';
  }
  return 'unknown';
}

/**
 * 平台 → 是否需要在首次引导里前置安装步骤。
 *
 * 只有 iOS 需要前置：装到主屏能拿到**独立 origin** 的存储空间，
 * 与 Safari 标签页不互通——对自托管应用来说，主屏入口更像是「另一个客户端」，
 * 提示用户先装再用能避免「装完发现是空的」这种误会。
 * Android 与桌面不做前置：装不装都不影响数据（数据在服务器上），纯属摩擦。
 */
export function shouldGateInstall(platform: PlatformKind, surface: SurfaceKind): boolean {
  if (platform !== 'ios') {
    return false;
  }
  // 已经从主屏打开的用户不需要再被要求安装。
  return surface !== 'installed';
}
