import { setOffline } from './offline';

/**
 * 后端接口的统一入口。
 *
 * ## 规矩：组件里禁止直接 fetch
 *
 * 所有后端调用都必须走这里。原因不是洁癖：
 * 1. CSRF 头必须每次都带上，漏一次整个写接口就 403；
 * 2. 401 要统一分类（见下），让「需要管理员」和普通错误走不同的路；
 * 3. 离线要统一识别成 OfflineError，否则每个调用点都要重写一遍错误分类；
 * 4. 错误消息统一从 `error.message` 取，前端 toast 直接显示它。
 *
 * ## 错误分类
 *
 * - `ApiError`：服务端明确答复了（400/401/409/500…）。message 是用户看得懂的中文。
 * - `AdminRequiredError`：写操作被拒，因为当前不是管理员。
 *   它是 `ApiError` 的子类，但**单独一类**：前端要弹登录框，而不是弹错误 toast。
 * - `OfflineError`：网络层失败，后端根本没能应答。
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * 「这个操作需要管理员登录」。
 *
 * 服务端对所有写接口统一用 `401 + code: 'admin-required'` 拒绝游客。
 * 前端识别到它就该弹管理员登录框——而不是把「你不是管理员」当成
 * 一个技术错误弹个 toast 了事。
 */
export class AdminRequiredError extends ApiError {
  constructor(message = '这个操作需要管理员登录。') {
    super(401, 'admin-required', message);
    this.name = 'AdminRequiredError';
  }
}

/** 后端不可达。 */
export class OfflineError extends Error {
  constructor(message = '连不上后端服务。') {
    super(message);
    this.name = 'OfflineError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
}

/**
 * 发一个请求并解析 JSON 响应。
 *
 * 写请求一律带上 `X-NavHub-Request: 1`：服务端用它做 CSRF 校验，
 * 缺了这个头会被直接拒绝（跨站表单伪造不了自定义头）。
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { 'X-NavHub-Request': '1' };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      // 同源：会话 Cookie 才能带上。局域网访问时前后端同源，不存在跨域问题。
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    // fetch 抛错 = 网络层失败：后端没应答（或根本没起来）。
    setOffline(true);
    throw new OfflineError();
  }

  // 通了就恢复在线状态：横幅必须自动消失，不能要用户手动刷新。
  setOffline(false);

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } } | null)?.error;
    const code = error?.code ?? 'error';
    const message = error?.message ?? `请求失败（HTTP ${response.status}）。`;
    if (response.status === 401 && code === 'admin-required') {
      throw new AdminRequiredError(message);
    }
    throw new ApiError(response.status, code, message);
  }

  return payload as T;
}
