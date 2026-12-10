import { useCallback, useEffect, useRef, useState } from 'react';
import { THEME_STORAGE_KEY } from '../constants';
import { saveSettings } from '../api/endpoints';
import { ApiError, OfflineError } from '../api/client';
import { useAdmin } from './useAdmin';

type Theme = 'light' | 'dark';

/**
 * 深浅色主题。
 *
 * ## 真相源在服务端，本地只留一份「首屏缓存」
 *
 * 主题偏好存在服务端的 settings 表里（多设备共享）。但首屏渲染发生在
 * 读库完成之前，如果完全不等服务端，页面会先闪一下浅色再切成深色。
 * 所以 localStorage 里留一份缓存**只用于首屏**，读库完成后以服务端为准。
 *
 * 这份缓存不是真相源：用户换设备时，服务端的值会覆盖它。
 *
 * ## 游客改主题只落本地
 *
 * 写设置是要管理员权限的，但主题是「本机偏好」——游客切了深色就该立刻看到深色，
 * 而不是弹一个登录框把浏览打断。所以游客态**不往服务端写**，
 * 只更新界面与 localStorage 缓存。
 */

function readCachedTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
  } catch {
    // 读不到就按系统偏好走。
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function writeCachedTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // 缓存写不进去只影响首屏观感，不影响功能。
  }
}

/** 落盘失败时给用户看的文案。 */
export interface ThemeNotice {
  message: string;
  tone: 'error' | 'info';
  seq: number;
}

let themeSeq = 0;

/**
 * 深浅色主题：状态落到 <html> 的 .dark 类上，CSS 变量随之切换。
 *
 * 界面**立即**响应：主题切换不该因为后端写不进去而卡住。
 * 落盘失败时仍然切换界面（用户点了就该看到变化），但会提示保存失败。
 */
export function useTheme() {
  /** 游客态不往服务端写主题（只落本地）。 */
  const { isAdmin } = useAdmin();
  const [theme, setTheme] = useState<Theme>(readCachedTheme);
  /** 已生效的主题；导出备份读的就是它。 */
  const themeRef = useRef<Theme>(theme);
  const [persistError, setPersistError] = useState<ThemeNotice | null>(null);

  const applyTheme = useCallback(
    (next: Theme): boolean => {
      document.documentElement.classList.toggle('dark', next === 'dark');
      setTheme(next);
      themeRef.current = next;
      writeCachedTheme(next);
      // 游客：主题只在本机生效，不去动服务端那份共享设置。
      if (!isAdmin) {
        return true;
      }
      void saveSettings({ theme: next }).catch((error: unknown) => {
        themeSeq += 1;
        setPersistError({
          message:
            error instanceof OfflineError
              ? '连不上后端服务，主题只在本机生效。'
              : error instanceof ApiError
                ? error.message
                : '主题没能保存到服务器。',
          tone: 'error',
          seq: themeSeq,
        });
      });
      return true;
    },
    [isAdmin],
  );

  /**
   * 切换方向必须读界面状态 `theme`。
   */
  const toggleTheme = useCallback(() => {
    applyTheme(theme === 'dark' ? 'light' : 'dark');
  }, [applyTheme, theme]);

  /** 首次挂载时把类名同步到 <html>（读盘阶段不会自动加类）。 */
  useEffect(() => {
    document.documentElement.classList.toggle('dark', themeRef.current === 'dark');
  }, []);

  /**
   * 以服务端为准同步一次。
   *
   * 读库完成后调用：此时才知道真正的偏好是什么。
   * 服务端的值与本地缓存不同时，**服务端赢**。
   */
  const syncTheme = useCallback((next: Theme) => {
    if (next === themeRef.current) {
      return;
    }
    document.documentElement.classList.toggle('dark', next === 'dark');
    setTheme(next);
    themeRef.current = next;
    writeCachedTheme(next);
  }, []);

  /** 供备份读取当前主题。 */
  const getTheme = useCallback(() => themeRef.current, []);

  return { theme, toggleTheme, getTheme, applyTheme, syncTheme, persistError };
}
