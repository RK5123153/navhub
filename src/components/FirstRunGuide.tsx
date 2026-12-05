import { useEffect, useState } from 'react';
import { Download, FileText, Share, Smartphone, X } from 'lucide-react';
import {
  detectPlatform,
  detectSurface,
  shouldGateInstall,
  type PlatformKind,
  type SurfaceKind,
} from '../utils/persistence';

const ONBOARDING_KEY = 'navhub.onboarding.done';

interface FirstRunGuideProps {
  /** 当前数据是否仍是内置示例。示例数据存在时引导才有意义。 */
  isPristineSeed: boolean;
  /** 当前收藏条数：文案里的数字必须来自真实数据，不能硬编码。 */
  bookmarkCount: number;
  onOpenImport: () => void;
  onDismiss: () => void;
}

/**
 * 首次使用引导。
 *
 * 解决三个问题：
 * 1. 陌生人不知道「眼前这些是示例数据」，会以为这就是产品内容；
 * 2. 导入入口原本埋在设置页 4 层深处，新用户找不到；
 * 3. iOS 用户不知道装到主屏会造成数据隔离，可能误以为数据丢了。
 *
 * 文案里的条数**必须**由 `bookmarkCount` 动态给出：早期实现硬编码了「48 个网站」，
 * 而种子实际只有 46 条，用户会以为产品连自己有几条示例都算不清。
 * 种子数据增删后硬编码必然再次对不上，所以改成读真实数据。
 *
 * ## 为什么 iOS 必须前置安装引导
 *
 * WebKit bug 181849：主屏应用是**独立 origin**，不与浏览器共享状态。
 * Safari 17.2 公告确认添加主屏时只复制 Cookie，
 * 「No other kind of local storage is copied over」。
 *
 * 如果先让用户在 Safari 导入书签、再引导装主屏，他装完打开会看到空应用，
 * 会认定「照产品建议做把我的书签弄丢了」——而此时 Safari 数据其实还在，
 * 但他可能去清 Safari 缓存，那就真的丢了。
 *
 * 所以顺序必须是：先装主屏 → 从主屏打开 → 再导入。
 *
 * Android 与桌面**不前置**：Android 的 PWA 与浏览器共享同一 origin，
 * 装了没有丢失风险，不该制造无谓恐慌；桌面没有 ITP 7 天问题，强制装 PWA 是纯摩擦。
 */
export function FirstRunGuide({
  isPristineSeed,
  bookmarkCount,
  onOpenImport,
  onDismiss,
}: FirstRunGuideProps) {
  const [platform, setPlatform] = useState<PlatformKind>('desktop');
  const [surface, setSurface] = useState<SurfaceKind>('unknown');

  useEffect(() => {
    setPlatform(detectPlatform());
    setSurface(detectSurface());
  }, []);

  const needsInstallFirst = shouldGateInstall(platform, surface);

  return (
    <section className="stamp-card mx-auto mb-5 max-w-3xl border-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold">
            {isPristineSeed ? '欢迎使用拾页 NavHub' : '把你的书签搬进来'}
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">
            {isPristineSeed
              ? `现在看到的 ${bookmarkCount} 个网站是内置示例，用来展示分类、搜索和标签怎么用。你的真实收藏要自己导入。`
              : '数据只保存在当前浏览器里。换设备或清缓存前请先导出备份。'}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="关闭引导"
          className="stamp-icon-btn shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {needsInstallFirst && (
        <div className="mt-4 rounded-lg border-2 border-ink bg-coral p-4">
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-ink-fixed">
            <Smartphone className="h-4 w-4" />
            先做这一步：装到主屏幕
          </h3>
          <p className="mt-1.5 text-sm text-ink-fixed">
            在 iPhone / iPad 上，Safari 会在连续 7 个使用日没有交互后清空本站数据，
            且<strong>没有任何提示</strong>。装到主屏幕可以避免这个问题。
          </p>
          <ol className="mt-3 flex flex-col gap-1.5 text-sm text-ink-fixed">
            <li className="flex items-start gap-2">
              <span className="font-mono font-extrabold">1.</span>
              <span>
                点 Safari 底部的「分享」按钮 <Share className="inline h-3.5 w-3.5" />
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-mono font-extrabold">2.</span>
              <span>选「添加到主屏幕」</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-mono font-extrabold">3.</span>
              <span>
                <strong>从主屏幕图标打开本站</strong>，再导入书签
              </span>
            </li>
          </ol>
          <p className="mt-3 rounded-lg border-2 border-ink bg-page p-2.5 text-xs font-bold text-ink">
            重要：主屏幕应用是一个<strong>独立的存储空间</strong>，
            你在 Safari 里已有的数据不会跟过来。这是 Apple 的设计，不是 bug。
            所以必须先装、再从主屏打开、最后才导入。
          </p>
        </div>
      )}

      <div className="mt-4 rounded-lg border-2 border-ink bg-page p-4">
        <h3 className="flex items-center gap-2 text-sm font-extrabold">
          <FileText className="h-4 w-4" />
          从浏览器导入书签
        </h3>
        <ol className="mt-2 flex flex-col gap-1 text-sm text-ink-secondary">
          <li>
            <strong className="text-ink">Chrome / Edge</strong>：书签管理器（Ctrl+Shift+O）→ 右上角 ⋮ → 导出书签
          </li>
          <li>
            <strong className="text-ink">Firefox</strong>：书签 → 管理书签 → 导入和备份 → 导出书签为 HTML
          </li>
          <li>
            <strong className="text-ink">Safari</strong>：文件 → 导出 → 书签
          </li>
        </ol>
        <button type="button" className="stamp-btn stamp-btn-primary mt-3" onClick={onOpenImport}>
          <FileText className="h-4 w-4" />
          选择书签文件
        </button>
      </div>

      <div className="mt-4 flex items-start gap-2 rounded-lg border-2 border-ink bg-butter p-3 text-xs font-bold text-ink-fixed">
        <Download className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          数据只存在当前浏览器里，不会上传到任何服务器。
          换电脑、换浏览器、清理浏览数据都会丢，<strong>不会有任何提示</strong>——
          所以请定期在「设置」里导出备份。
        </span>
      </div>
    </section>
  );
}

/** 引导是否已经看过。 */
export function hasSeenOnboarding(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    // 存储不可用时每次都显示引导：宁可多看一次，也不要让新用户找不到导入入口。
    return false;
  }
}

/** 标记引导已看过。 */
export function markOnboardingSeen(): void {
  setOnboardingSeen(true);
}

/**
 * 写入 / 清除「已看过引导」标记。
 *
 * 备份恢复时用：备份里带了这个偏好（见 NavHubBackup.onboardingSeen），
 * 恢复后就必须按备份里的值写回，否则用户换设备后会被重新塞一遍新手引导。
 */
export function setOnboardingSeen(seen: boolean): void {
  try {
    if (seen) {
      window.localStorage.setItem(ONBOARDING_KEY, '1');
    } else {
      window.localStorage.removeItem(ONBOARDING_KEY);
    }
  } catch {
    // 写不进去也无妨：下次还会显示一次引导。
  }
}
