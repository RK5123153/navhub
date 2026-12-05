import { STORE_STORAGE_KEY } from '../constants';
import { isStorageAvailable, readRaw } from './storage';

/**
 * 存储持久性探针：告诉用户「你的数据可能会丢」，并给出准确的边界。
 *
 * ## 为什么必须显式告知
 *
 * 有三类**完全静默**的数据丢失场景，用户事后只会看到示例数据，
 * 会以为「我记错了」而不会想到是产品丢了他的数据：
 *
 * 1. **Safari / iOS 的 ITP 7 天清理**（WebKit 官方《Tracking Prevention》）：
 *    用户与网站无交互满 7 天后，删除所有脚本可写存储（LocalStorage /
 *    IndexedDB / SW 缓存）。注意计时口径是「连续七个 Safari 使用日」而非
 *    七个日历日，且**滚动不算交互**（只认 click/tap/keyboard）——
 *    所以「打开扫一眼就走」不会重置计时器。
 *    **iOS 上所有浏览器都是 WebKit**（Chrome/Edge/夸克/UC 底层全是 Safari），
 *    这不是「Safari 用户的问题」，是所有 iOS 用户的问题。
 *
 * 2. **隐私 / 无痕模式**：写入直接抛错，刷新即丢。
 *
 * 3. **手动清浏览器数据 / 换设备**：没有任何提示。
 *
 * `navigator.storage.persist()` **不能**当作保障：WebKit 依据「站点是否作为
 * 主屏幕 Web App 打开」这类启发式规则决定是否授予，不可依赖。
 * 这里只把它当作**运行时状态探针**：返回值决定 UI 提示的强度。
 *
 * ## 装到主屏的真相（必须告知，否则会害用户）
 *
 * WebKit bug 181849（Apple 2022 年定性为「有意设计」）：主屏应用是
 * **独立 origin**，不与浏览器共享状态。Safari 17.2 公告：添加主屏时
 * 只复制 Cookie，「No other kind of local storage is copied over」。
 *
 * 因此「装到主屏防 7 天清空」这个建议有一个致命陷阱：用户先在 Safari 导入
 * 书签，再装主屏，打开会看到**空应用**——他会认定「照产品建议做把我的书签
 * 弄丢了」，此时 Safari 数据其实还在，但他可能去清 Safari 缓存，那就真的丢了。
 *
 * 所以安装引导必须**前置到导入之前**（先装主屏 → 从主屏打开 → 再导入），
 * 并且明确写明「装完是全新空应用，Safari 里的数据不会跟过来」。
 */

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

export interface StorageHealth {
  /** localStorage 是否可写。false 说明在隐私模式或被禁用。 */
  writable: boolean;
  platform: PlatformKind;
  surface: SurfaceKind;
  /** 是否已获得持久化存储许可（只是探针，不是保证）。 */
  persisted: boolean | null;
  /**
   * 是否处于「装到主屏但本 origin 数据为空」的状态。
   *
   * 这是独立 origin 的典型症状：用户可能在别处有数据，但这里看不到。
   * 技术上无法检测其他 origin，只能诚实告知。
   */
  isIsolatedEmpty: boolean;
  /** 风险等级：none = 已获持久化许可；warn = 正常风险；critical = 隐私模式。 */
  risk: 'none' | 'warn' | 'critical';
}

/** 探测存储健康状况。 */
export async function probeStorageHealth(): Promise<StorageHealth> {
  const writable = isStorageAvailable();
  const platform = detectPlatform();
  const surface = detectSurface();

  let persisted: boolean | null = null;
  try {
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // 部分浏览器在非安全上下文下不暴露这个 API。
    persisted = null;
  }

  const isIsolatedEmpty = surface === 'installed' && readRaw(STORE_STORAGE_KEY) === null;

  let risk: StorageHealth['risk'] = 'warn';
  if (!writable) {
    risk = 'critical';
  } else if (persisted === true) {
    // 获得许可后风险确实降低，但绝不能显示「绝对安全」：
    // ITP 豁免与配额/系统存储驱逐是两件事，用户仍然需要定期导出。
    risk = 'none';
  }

  return { writable, platform, surface, persisted, isIsolatedEmpty, risk };
}

/** 平台 → 是否需要在首次引导里前置安装步骤。 */
export function shouldGateInstall(platform: PlatformKind, surface: SurfaceKind): boolean {
  // 只有 iOS 需要前置：它有 ITP 7 天问题，且主屏是独立 origin（装了会丢数据）。
  // Android 的 PWA 与浏览器共享同一 origin，装了没有丢失风险，不该制造恐慌。
  // 桌面没有 ITP 7 天问题，强制装 PWA 是纯摩擦。
  if (platform !== 'ios') {
    return false;
  }
  // 已经从主屏打开的用户不需要再被要求安装。
  return surface !== 'installed';
}
