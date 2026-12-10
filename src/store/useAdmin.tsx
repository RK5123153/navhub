import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import * as api from '../api/endpoints';
import { OfflineError } from '../api/client';
import { AdminLoginDialog } from '../components/AdminLoginDialog';

/**
 * 管理员身份与写操作闸门。
 *
 * ## 两种身份
 *
 * - **游客**：没有会话。能读全部收藏，不能写。
 * - **管理员**：有会话。能读能写。整个应用只有这一个超管账号，
 *   所以「有没有会话」就等于「是不是管理员」，不需要角色表。
 *
 * ## 闸门怎么用
 *
 * 写操作前先问一句：
 *
 * ```ts
 * const guard = async (action: () => void | Promise<void>) => {
 *   if (!(await requireAdmin())) return;   // 游客：弹登录框，中止
 *   await action();
 * };
 * ```
 *
 * 游客点了写按钮 → 弹登录框 → 登录成功后**直接继续执行原操作**，
 * 不用再点一次（这是「照常显示写入口，点击时弹登录框」这个交互的关键）。
 */
export interface AdminContextValue {
  /** 当前是不是管理员。 */
  isAdmin: boolean;
  /** `checking` = 还在问后端当前身份；`ready` = 已知。 */
  status: 'checking' | 'ready';
  /**
   * 要求管理员身份。
   *
   * 已是管理员 → 立刻 resolve `true`。
   * 否则弹出登录框，等结果：登录成功 `true`，取消 `false`。
   */
  requireAdmin: () => Promise<boolean>;
  /** 不检查权限，直接弹登录框（顶栏钥匙按钮用）。 */
  openLogin: () => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function AdminProvider({ children }: { children: ReactNode }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [status, setStatus] = useState<'checking' | 'ready'>('checking');
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  /**
   * 正在等登录结果的那一次 `requireAdmin`。
   *
   * 用 ref 而不是 state：resolve 函数不需要触发渲染，
   * 而放进 state 会在 StrictMode 的双调用下拿到过期闭包。
   */
  const pendingRef = useRef<((ok: boolean) => void) | null>(null);

  /**
   * 身份用 ref 存一份给回调读：回调不该因为身份变化而重建
   * （`requireAdmin` 一变，所有包着它的写回调全要重建）。
   */
  const isAdminRef = useRef(isAdmin);
  isAdminRef.current = isAdmin;

  // 首屏问一次身份。
  useEffect(() => {
    let cancelled = false;
    api
      .fetchSession()
      .then((result) => {
        if (!cancelled) {
          isAdminRef.current = result.isAdmin;
          setIsAdmin(result.isAdmin);
          setStatus('ready');
        }
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        // 后端不可达时不能报「请登录」：那是「服务没起」。
        // 界面照常进，横幅会说明现在是离线只读。
        setStatus('ready');
        if (!(error instanceof OfflineError)) {
          console.error('[NavHub] 读取身份失败：', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const settle = useCallback((ok: boolean) => {
    const resolve = pendingRef.current;
    pendingRef.current = null;
    resolve?.(ok);
  }, []);

  const requireAdmin = useCallback((): Promise<boolean> => {
    if (isAdminRef.current) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      pendingRef.current = resolve;
      setIsDialogOpen(true);
    });
  }, []);

  const openLogin = useCallback(() => {
    setIsDialogOpen(true);
  }, []);

  const handleLoggedIn = useCallback(() => {
    isAdminRef.current = true;
    setIsAdmin(true);
    setIsDialogOpen(false);
    settle(true);
  }, [settle]);

  const handleLoggedOut = useCallback(() => {
    isAdminRef.current = false;
    setIsAdmin(false);
    setIsDialogOpen(false);
    settle(false);
  }, [settle]);

  const handleClose = useCallback(() => {
    setIsDialogOpen(false);
    settle(false);
  }, [settle]);

  const value = useMemo<AdminContextValue>(
    () => ({ isAdmin, status, requireAdmin, openLogin }),
    [isAdmin, status, requireAdmin, openLogin],
  );

  return (
    <AdminContext.Provider value={value}>
      {children}
      <AdminLoginDialog
        isOpen={isDialogOpen}
        isAdmin={isAdmin}
        onLoggedIn={handleLoggedIn}
        onLoggedOut={handleLoggedOut}
        onClose={handleClose}
      />
    </AdminContext.Provider>
  );
}

/**
 * 取管理员身份与闸门。
 *
 * 必须在 `AdminProvider` 内部使用——组件树外调用会直接抛错，
 * 而不是静默返回「游客」（那会让写操作在真机上莫名失败）。
 */
export function useAdmin(): AdminContextValue {
  const value = useContext(AdminContext);
  if (!value) {
    throw new Error('useAdmin 必须在 AdminProvider 内部使用。');
  }
  return value;
}
