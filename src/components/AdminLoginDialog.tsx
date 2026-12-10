import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound, LifeBuoy, Lock, ShieldCheck, Upload } from 'lucide-react';
import * as api from '../api/endpoints';
import { ApiError, OfflineError } from '../api/client';
import {
  clearPrivateKeyPem,
  importPrivateKey,
  isEd25519Supported,
  loadPrivateKeyPem,
  savePrivateKeyPem,
  signChallenge,
} from '../utils/adminKey';
import { Modal } from './Modal';

interface AdminLoginDialogProps {
  isOpen: boolean;
  /** 当前是否已是管理员：决定弹窗显示「登录」还是「已登录」。 */
  isAdmin: boolean;
  /** 登录成功。 */
  onLoggedIn: () => void;
  /** 退出管理。 */
  onLoggedOut: () => void;
  /** 关闭弹窗（不改变身份）。 */
  onClose: () => void;
}

/** 三种进入管理的方式。 */
type LoginTab = 'password' | 'key' | 'recovery';

const TABS: { id: LoginTab; label: string }[] = [
  { id: 'password', label: '口令' },
  { id: 'key', label: '私钥' },
  { id: 'recovery', label: '恢复码' },
];

/**
 * 管理员登录弹窗。
 *
 * ## 为什么是弹窗而不是整页登录
 *
 * 读现在是公开的：游客直接进应用，只有在**点写操作**时才需要管理员身份。
 * 所以登录框必须出现在「他正要做的操作」旁边，而不是把他先赶去一个登录页——
 * 那样游客会以为自己没资格用这个站。
 *
 * ## 三条路
 *
 * - **口令**：服务端启动时打印的那个。一直可用，直到用户自己删掉 `data/.auth`。
 * - **私钥**：Ed25519 私钥签名。**私钥从不过网**，明文 HTTP 下也拿不到。
 * - **恢复码**：私钥丢了时的救命通道，能换出一把新密钥。
 *
 * 局域网 HTTP 下口令是**明文传输**的——这一点必须在界面上说清楚，
 * 否则用户会以为密码在网络上也是加密的。
 */
export function AdminLoginDialog({
  isOpen,
  isAdmin,
  onLoggedIn,
  onLoggedOut,
  onClose,
}: AdminLoginDialogProps) {
  const [tab, setTab] = useState<LoginTab>('password');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  /** 浏览器里已保存的私钥（PEM）。 */
  const [storedKeyPem, setStoredKeyPem] = useState<string | null>(null);
  /** 手动粘贴的私钥。 */
  const [pastedPem, setPastedPem] = useState('');
  /** 恢复码。 */
  const [recoveryCode, setRecoveryCode] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const keySupported = isEd25519Supported();

  // 每次打开都清掉上一次的输入与报错：残留的半截口令比没有更糟。
  useEffect(() => {
    if (isOpen) {
      setPassword('');
      setError('');
      setPastedPem('');
      setRecoveryCode('');
      void loadPrivateKeyPem().then(setStoredKeyPem);
    }
  }, [isOpen]);

  /**
   * 用一把私钥登录：挑战 → 签名 → 换会话。
   *
   * 私钥全程留在浏览器里，网络上只出现 64 字节签名。
   */
  const signInWithKey = async (pem: string): Promise<void> => {
    const challenge = await api.fetchAuthChallenge();
    const privateKey = await importPrivateKey(pem);
    const signature = await signChallenge(privateKey, challenge.nonce);
    await api.verifyAuthSignature({ challengeId: challenge.challengeId, signature });
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password) {
      setError('请输入管理员口令。');
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      await api.login(password);
      setPassword('');
      onLoggedIn();
    } catch (submitError) {
      if (submitError instanceof OfflineError) {
        setError('连不上后端服务，请确认服务已经启动。');
      } else if (submitError instanceof ApiError) {
        setError(submitError.message);
      } else {
        setError('登录失败，请稍后再试。');
      }
    } finally {
      setIsBusy(false);
    }
  };

  /** 用已保存的私钥登录。 */
  const handleUseStoredKey = async () => {
    if (!storedKeyPem) {
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      await signInWithKey(storedKeyPem);
      onLoggedIn();
    } catch (submitError) {
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : submitError instanceof OfflineError
            ? '连不上后端服务，请确认服务已经启动。'
            : '私钥登录失败，请重试。',
      );
    } finally {
      setIsBusy(false);
    }
  };

  /** 导入新私钥：先验签登录，成功后存进浏览器。 */
  const handleImportKey = async (pem: string) => {
    const trimmed = pem.trim();
    if (!trimmed.includes('PRIVATE KEY')) {
      setError('这看起来不是私钥文件（应以 -----BEGIN PRIVATE KEY----- 开头）。');
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      await signInWithKey(trimmed);
      await savePrivateKeyPem(trimmed);
      setStoredKeyPem(trimmed);
      setPastedPem('');
      onLoggedIn();
    } catch (submitError) {
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : submitError instanceof OfflineError
            ? '连不上后端服务，请确认服务已经启动。'
            : '这把私钥登录失败，请确认它是不是这台服务器生成的那把。',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    try {
      await handleImportKey(await file.text());
    } catch {
      setError('这个文件读不出来，请确认它是 .pem 私钥文件。');
    }
  };

  /** 用恢复码换一把新密钥，然后直接用它登录。 */
  const handleRecover = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!recoveryCode.trim()) {
      setError('请输入恢复码。');
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      const result = await api.recoverAdminKey(recoveryCode.trim());
      await savePrivateKeyPem(result.privateKeyPem);
      setStoredKeyPem(result.privateKeyPem);
      setRecoveryCode('');
      await signInWithKey(result.privateKeyPem);
      onLoggedIn();
    } catch (submitError) {
      setError(
        submitError instanceof ApiError
          ? submitError.message
          : submitError instanceof OfflineError
            ? '连不上后端服务，请确认服务已经启动。'
            : '恢复失败，请检查恢复码。',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleLogout = async () => {
    setIsBusy(true);
    try {
      await api.logout();
      onLoggedOut();
    } catch {
      // 退不掉也不要卡住界面：本地先退回游客态，刷新页面也会退掉。
      onLoggedOut();
    } finally {
      setIsBusy(false);
    }
  };

  const handleForgetKey = async () => {
    await clearPrivateKeyPem();
    setStoredKeyPem(null);
  };

  if (isAdmin) {
    return (
      <Modal
        isOpen={isOpen}
        title="管理员身份"
        onClose={onClose}
        maxWidthClass="max-w-sm"
      >
        <div>
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-ink-fixed">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-extrabold">当前身份：管理员</p>
              <p className="text-xs text-ink-secondary">可以新增、编辑、删除与导入数据。</p>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onClose}>
              关闭
            </button>
            <button
              type="button"
              className="stamp-btn stamp-btn-primary"
              onClick={() => void handleLogout()}
              disabled={isBusy}
            >
              退出管理
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal isOpen={isOpen} title="管理员登录" onClose={onClose} maxWidthClass="max-w-sm">
      {/* 三条路：口令 / 私钥 / 恢复码 */}
      <div className="flex gap-1 border-b-2 border-ink">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setError('');
            }}
            className={`-mb-0.5 border-b-2 px-3 py-1.5 text-sm font-bold transition-colors ${
              tab === item.id
                ? 'border-ink bg-butter text-ink-fixed'
                : 'border-transparent text-ink-secondary hover:text-ink'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'password' && (
        <form onSubmit={handlePasswordSubmit} className="mt-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-ink-fixed">
              <KeyRound className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-extrabold">用管理员口令登录</p>
              <p className="text-xs text-ink-secondary">服务端启动时打印在控制台的那个口令。</p>
            </div>
          </div>

          <div className="mt-4">
            <label htmlFor="navhub-admin-password" className="stamp-label">
              管理员口令
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-tertiary" />
              <input
                id="navhub-admin-password"
                type="password"
                autoFocus
                autoComplete="current-password"
                className="stamp-input pl-9"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError('');
                }}
                placeholder="服务端启动时打印的口令"
              />
            </div>
          </div>

          {error && (
            <p className="mt-3 rounded-lg border-2 border-ink bg-coral p-2.5 text-sm font-bold text-ink-fixed">
              {error}
            </p>
          )}

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onClose}>
              取消
            </button>
            <button type="submit" disabled={isBusy} className="stamp-btn stamp-btn-primary">
              {isBusy ? '正在登录…' : '进入管理'}
            </button>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-ink-tertiary">
            局域网内 HTTP 传输的口令是<strong>明文</strong>的，只请在可信网络里使用。
            跨不可信网络请走 Tailscale / WireGuard，或自签 HTTPS。
          </p>
        </form>
      )}

      {tab === 'key' && (
        <div className="mt-4">
          {!keySupported ? (
            <div className="rounded-lg border-2 border-ink bg-butter p-3 text-sm">
              <p className="font-extrabold text-ink-fixed">这个浏览器不支持私钥登录</p>
              <p className="mt-1 text-xs text-ink-fixed">
                私钥登录需要浏览器支持 WebCrypto 的 Ed25519
                （Chrome 137+ / Safari 17+ / Firefox 129+）。请改用「口令」或「恢复码」。
              </p>
            </div>
          ) : storedKeyPem ? (
            <div>
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-ink-fixed">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-extrabold">这台浏览器已保存一把私钥</p>
                  <p className="text-xs text-ink-secondary">签名在本地完成，私钥不会离开这台设备。</p>
                </div>
              </div>
              {error && (
                <p className="mt-3 rounded-lg border-2 border-ink bg-coral p-2.5 text-sm font-bold text-ink-fixed">
                  {error}
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="stamp-btn stamp-btn-primary"
                  onClick={() => void handleUseStoredKey()}
                  disabled={isBusy}
                >
                  {isBusy ? '正在签名…' : '用这把私钥登录'}
                </button>
                <button
                  type="button"
                  className="stamp-btn stamp-btn-ghost"
                  onClick={() => {
                    setStoredKeyPem(null);
                    setError('');
                  }}
                >
                  换一把
                </button>
                <button
                  type="button"
                  className="stamp-btn stamp-btn-ghost"
                  onClick={() => void handleForgetKey()}
                >
                  删除已保存的
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-ink-fixed">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-extrabold">用私钥登录</p>
                  <p className="text-xs text-ink-secondary">
                    私钥只在你自己的机器上，服务端只存公钥。签名在本地完成。
                  </p>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".pem,text/plain"
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                className="stamp-btn stamp-btn-primary mt-4"
                onClick={() => fileInputRef.current?.click()}
                disabled={isBusy}
              >
                <Upload className="h-4 w-4" />
                选择 .pem 私钥文件
              </button>

              <div className="mt-3">
                <label htmlFor="navhub-admin-pem" className="stamp-label">
                  或直接粘贴私钥内容
                </label>
                <textarea
                  id="navhub-admin-pem"
                  rows={4}
                  className="stamp-input font-mono text-xs"
                  value={pastedPem}
                  onChange={(event) => {
                    setPastedPem(event.target.value);
                    setError('');
                  }}
                  placeholder={'-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----'}
                />
              </div>

              {error && (
                <p className="mt-3 rounded-lg border-2 border-ink bg-coral p-2.5 text-sm font-bold text-ink-fixed">
                  {error}
                </p>
              )}

              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="stamp-btn stamp-btn-primary"
                  onClick={() => void handleImportKey(pastedPem)}
                  disabled={isBusy || !pastedPem.trim()}
                >
                  {isBusy ? '正在验证…' : '导入并登录'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'recovery' && (
        <form onSubmit={handleRecover} className="mt-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-butter text-ink-fixed">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-extrabold">用恢复码换一把新密钥</p>
              <p className="text-xs text-ink-secondary">
                私钥丢了的时候用这个。旧的密钥会全部作废。
              </p>
            </div>
          </div>

          <div className="mt-4">
            <label htmlFor="navhub-recovery-code" className="stamp-label">
              恢复码
            </label>
            <input
              id="navhub-recovery-code"
              type="text"
              autoComplete="off"
              spellCheck={false}
              className="stamp-input font-mono"
              value={recoveryCode}
              onChange={(event) => {
                setRecoveryCode(event.target.value);
                setError('');
              }}
              placeholder="生成密钥时打印的那串十六进制"
            />
          </div>

          {error && (
            <p className="mt-3 rounded-lg border-2 border-ink bg-coral p-2.5 text-sm font-bold text-ink-fixed">
              {error}
            </p>
          )}

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onClose}>
              取消
            </button>
            <button type="submit" disabled={isBusy} className="stamp-btn stamp-btn-primary">
              {isBusy ? '正在处理…' : '换一把新密钥'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
