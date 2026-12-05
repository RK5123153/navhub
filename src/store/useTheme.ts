import { useCallback, useEffect, useRef, useState } from 'react';
import { THEME_STORAGE_KEY } from '../constants';
import { readRaw, writeRaw } from '../utils/storage';

type Theme = 'light' | 'dark';

function readInitialTheme(): Theme {
  const saved = readRaw(THEME_STORAGE_KEY);
  if (saved === 'dark' || saved === 'light') {
    return saved;
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * 深浅色主题：状态落到 <html> 的 .dark 类上，CSS 变量随之切换。
 *
 * 落盘与 useBookmarks 的 commit 语义一致：先写成功再认为「已保存」。
 * 主题偏好丢失不致命（会退回系统偏好），因此落盘失败时**仍然切换界面**——
 * 用户点了就该看到变化，顶栏图标也必须跟着变，不该因为存储写不进去而卡住。
 *
 * 但 `themeRef` 只在落盘成功时更新：它代表「已经存下来的值」，导出备份读的
 * 就是它。若落盘失败也更新它，备份文件里就会写进一个从未真正保存过的主题，
 * 用户拿到一份与实际状态不符的备份。
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  /** 已落盘的主题；落盘失败时保持旧值，供备份读取。 */
  const themeRef = useRef<Theme>(theme);

  const applyTheme = useCallback((next: Theme): boolean => {
    const saved = writeRaw(THEME_STORAGE_KEY, next);
    // 界面立即响应：主题切换不该因为存储写不进去而卡住。
    document.documentElement.classList.toggle('dark', next === 'dark');
    // 界面状态照常更新：顶栏图标必须与用户实际看到的主题一致。
    setTheme(next);
    if (saved) {
      themeRef.current = next;
    }
    return saved;
  }, []);

  /**
   * 切换方向必须读界面状态 `theme`，不能读 `themeRef`：
   * 写盘失败时 themeRef 仍是旧值，用它算方向会让用户点两次切回原样
   * （界面看着没反应）。
   */
  const toggleTheme = useCallback(() => {
    applyTheme(theme === 'dark' ? 'light' : 'dark');
  }, [applyTheme, theme]);

  // 首次挂载时把类名同步到 <html>（读盘阶段不会自动加类）。
  useEffect(() => {
    document.documentElement.classList.toggle('dark', themeRef.current === 'dark');
  }, []);

  /** 供备份读取当前**已落盘**的主题。 */
  const getTheme = useCallback(() => themeRef.current, []);

  return { theme, toggleTheme, getTheme, applyTheme };
}
