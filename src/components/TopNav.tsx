import { Compass, Flame, Github, Home, KeyRound, Moon, Settings, ShieldCheck, Sun, Tags } from 'lucide-react';
import { GITHUB_REPO_URL } from '../constants';
import type { RouteName } from '../types';

interface TopNavProps {
  activeRoute: RouteName;
  onNavigate: (route: RouteName) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  /** 当前是不是管理员：决定钥匙按钮显示成「登录」还是「管理员」。 */
  isAdmin: boolean;
  /** 点钥匙按钮：弹管理员登录框（已登录时弹身份框）。 */
  onAdminClick: () => void;
}

const NAV_ITEMS: { route: RouteName; label: string; icon: typeof Home }[] = [
  { route: 'home', label: '首页', icon: Home },
  { route: 'explore', label: '探索', icon: Compass },
  { route: 'rank', label: '排行榜', icon: Flame },
  { route: 'tags', label: '标签', icon: Tags },
  { route: 'settings', label: '设置', icon: Settings },
];

/**
 * 顶部导航栏（参考站 mmh1.top 的顶栏布局）。
 *
 * 布局三段式：左侧 logo（圆形徽章 + 站名）｜中间导航项水平居中｜右侧纯图标按钮组。
 * 与参考站的差异：这里用新粗野主义的实色描边 + 硬投影，
 * 选中项用 butter 底 + 硬投影，而不是参考站的淡紫圆角底。
 *
 * 「新增」按钮已移出顶栏（改为探索页排序行里的主按钮），
 * 「我的收藏」标签页已移除（改为探索页侧栏顶部的「已收藏」筛选项）。
 */
export function TopNav({
  activeRoute,
  onNavigate,
  theme,
  onToggleTheme,
  isAdmin,
  onAdminClick,
}: TopNavProps) {
  return (
    <header className="sticky top-0 z-40 border-b-2 border-ink bg-page/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-2.5 md:gap-3 md:px-5 lg:px-8">
        {/* 左侧 logo：圆形 butter 徽章（单字「拾」）+ 站名文字 */}
        <button
          type="button"
          data-testid="topnav-logo"
          onClick={() => onNavigate('home')}
          aria-label="拾页 NavHub，回到首页"
          className="flex shrink-0 items-center gap-2 text-left"
        >
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-butter text-sm font-extrabold leading-none text-ink-fixed shadow-stamp-sm">
            拾
          </span>
          <span className="text-sm font-extrabold sm:text-base">NavHub</span>
        </button>

        {/*
          主导航：整块占满中间剩余空间（flex-1），内部用 mx-auto 居中。
          用 mx-auto 而不是 justify-center：窄屏下内容溢出时，
          justify-center 会把左侧第一项推到不可滚动到的负坐标，
          mx-auto 在没有富余空间时自动归零，滚动条从最左边开始，行为更稳。
        */}
        <nav
          aria-label="主导航"
          data-testid="topnav-nav"
          className="no-scrollbar flex min-w-0 flex-1 items-center overflow-x-auto"
        >
          <div className="mx-auto flex w-max items-center gap-1 lg:gap-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.route === activeRoute;
              return (
                <button
                  key={item.route}
                  type="button"
                  onClick={() => onNavigate(item.route)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex shrink-0 items-center gap-1.5 rounded-lg border-2 px-2 py-1.5 text-sm font-bold transition-[transform,box-shadow,background-color] duration-150 lg:px-3 ${
                    active
                      ? 'border-ink bg-butter text-ink-fixed shadow-stamp-sm'
                      : 'border-transparent text-ink hover:border-ink hover:bg-surface'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </nav>

        {/* 右侧操作：皮肤模式 + 管理员入口 + GitHub */}
        <div data-testid="topnav-actions" className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="stamp-btn stamp-btn-ghost px-2.5 py-1.5"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {/*
            管理员入口：读是公开的，只有写才需要管理员身份。
            游客看到钥匙（点一下登录），管理员看到盾牌徽章（点一下看身份 / 退出）。
          */}
          <button
            type="button"
            data-testid="topnav-admin"
            className={
              isAdmin
                ? 'stamp-btn stamp-btn-primary gap-1.5 px-2.5 py-1.5'
                : 'stamp-btn stamp-btn-ghost px-2.5 py-1.5'
            }
            onClick={onAdminClick}
            aria-label={isAdmin ? '当前身份：管理员' : '管理员登录'}
            title={isAdmin ? '当前身份：管理员（点击可退出）' : '管理员登录：只有改动数据才需要'}
          >
            {isAdmin ? (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span className="hidden text-xs font-extrabold sm:inline">管理员</span>
              </>
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
          </button>
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub 仓库"
            title="GitHub 仓库"
            className="stamp-btn stamp-btn-ghost px-2.5 py-1.5"
          >
            <Github className="h-4 w-4" />
          </a>
        </div>
      </div>
    </header>
  );
}
