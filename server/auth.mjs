import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { clientIp, readCookie } from './http.mjs';

const scryptAsync = promisify(scrypt);

const SESSION_COOKIE = 'navhub_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;

/** 登录失败限速：同一 IP 每分钟最多 5 次。 */
const MAX_LOGIN_FAILURES = 5;
const LOGIN_WINDOW_MS = 60 * 1000;

/**
 * 登录失败计数：ip → { fails, firstAt }。
 *
 * 放内存：这是**临时**状态，重启后清零是想要的行为（换一批使用者了）。
 */
const loginFailures = new Map();

/**
 * 取出口令：优先环境变量，其次 data/.auth 里的既有口令，最后生成一个新的。
 *
 * 这个口令现在的身份是**管理员口令**（读已经公开，写才要它）。
 * 生成时把**明文口令**一并写进 data/.auth：用户只有一次机会看到控制台输出，
 * 而忘记口令就等于没人能改数据了。
 * （真忘了可以删掉 data/.auth 重启，会重新生成一把新的——口令文件与库文件是分开的。）
 * 文件权限收紧到仅本机可读。
 */
export async function resolvePassword(authFile) {
  const fromEnv = process.env.NAVHUB_PASSWORD;
  if (fromEnv) {
    return { password: fromEnv, generated: false, salt: null, hash: null };
  }

  if (existsSync(authFile)) {
    try {
      const saved = JSON.parse(readFileSync(authFile, 'utf8'));
      if (typeof saved.password === 'string' && saved.password) {
        return {
          password: saved.password,
          generated: Boolean(saved.generated),
          salt: saved.salt ?? null,
          hash: saved.hash ?? null,
        };
      }
    } catch {
      // 文件损坏：按「没有口令」处理，重新生成一把。
    }
  }

  const password = randomBytes(12).toString('base64url');
  const salt = randomBytes(SCRYPT_SALT_BYTES).toString('hex');
  const hash = await derive(password, salt);
  mkdirSync(dirname(authFile), { recursive: true });
  writeFileSync(
    authFile,
    `${JSON.stringify({ password, salt, hash, generated: true }, null, 2)}\n`,
    { mode: 0o600 },
  );
  try {
    chmodSync(authFile, 0o600);
  } catch {
    // Windows 上 chmod 的语义与 POSIX 不同，失败不致命：目录本身是本机的。
  }
  return { password, generated: true, salt, hash };
}

/** 用 scrypt 派生口令哈希。 */
export async function derive(password, salt) {
  const key = await scryptAsync(password, salt, SCRYPT_KEYLEN);
  return key.toString('hex');
}

/** 常量时间比较两个等长十六进制串。 */
function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/**
 * 校验口令。
 *
 * 比较用 timingSafeEqual：常规的字符串比较会在第一个不同的字符处提前返回，
 * 攻击者可以靠响应时间差一个字节一个字节地试出正确口令。
 */
export async function verifyPassword(candidate, record) {
  if (!candidate || typeof candidate !== 'string') {
    return false;
  }
  if (!record.salt || !record.hash) {
    // 只有明文口令（例如来自环境变量）时直接比。
    return safeEqualHex(
      Buffer.from(candidate).toString('hex'),
      Buffer.from(record.password).toString('hex'),
    );
  }
  const hash = await derive(candidate, record.salt);
  return safeEqualHex(hash, record.hash);
}

/** 登录限速检查：超限返回还需等待的秒数，没超限返回 0。 */
export function loginRateLimit(ip) {
  const entry = loginFailures.get(ip);
  if (!entry) {
    return 0;
  }
  if (Date.now() - entry.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.delete(ip);
    return 0;
  }
  if (entry.fails < MAX_LOGIN_FAILURES) {
    return 0;
  }
  const waitMs = LOGIN_WINDOW_MS - (Date.now() - entry.firstAt);
  return Math.ceil(waitMs / 1000);
}

/** 记一次登录失败。 */
export function recordLoginFailure(ip) {
  const entry = loginFailures.get(ip);
  if (!entry || Date.now() - entry.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.set(ip, { fails: 1, firstAt: Date.now() });
    return;
  }
  entry.fails += 1;
}

/** 登录成功后清掉计数。 */
export function clearLoginFailures(ip) {
  loginFailures.delete(ip);
}

/**
 * 新建会话，返回 token。会话落库，服务重启后仍然有效。
 *
 * 有会话 = 是管理员：整个应用只有一个超级管理员账号，不需要角色表。
 */
export function createSession(db) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token, created_at, expires_at) VALUES (?, ?, ?)').run(
    token,
    now,
    now + SESSION_TTL_MS,
  );
  return token;
}

/**
 * 取会话对应的口令记录；无效或过期返回 null。
 *
 * 过期会话顺手删掉：sessions 表会随着每次登录不断增长，
 * 而这些行已经没有任何用处。
 */
export function readSession(db, req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) {
    return null;
  }
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token = ?').get(token);
  if (!row) {
    return null;
  }
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return { expiresAt: row.expires_at };
}

/** 销毁会话（登出）。 */
export function destroySession(db, req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
}

/** 下发会话 Cookie。 */
export function sessionCookie(token, secure) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/** 清除会话 Cookie。 */
export function clearSessionCookie(secure) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * CSRF 校验：所有写请求必须带 `X-NavHub-Request: 1`。
 *
 * 为什么这个头能防 CSRF：跨站表单与图片请求**无法**自定义请求头——
 * 浏览器只在同源时或通过 CORS 预检后才允许设置自定义头，而本服务不开放 CORS。
 * 因此「能带上这个头的请求」必然来自本应用自己的页面。
 */
export function hasCsrfHeader(req) {
  return req.headers['x-navhub-request'] === '1';
}

/** 登录失败计数用的 IP。 */
export function requestIp(req) {
  return clientIp(req);
}
