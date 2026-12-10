/**
 * HTTP 层的通用助手。
 *
 * 所有 API 约定集中在这一处：错误体统一 `{ error: { code, message } }`，
 * 前端 toast 直接显示 message，所以 message 必须是**用户看得懂的中文**。
 */

/** 请求体大小上限：备份文件可能很大，但也不能无限制收。 */
const MAX_BODY_BYTES = 64 * 1024 * 1024;

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function sendNoContent(res) {
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

export function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

/**
 * 读取并解析 JSON 请求体。
 *
 * 失败抛错而不是返回 null：调用方统一用一个 try/catch 包住，
 * 错误信息会原样变成 400 的 message，用户能看到「文件格式不对」而不是 500。
 */
export async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw Object.assign(new Error('请求体过大'), { status: 413, code: 'payload-too-large' });
    }
    chunks.push(chunk);
  }
  if (size === 0) {
    return {};
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('顶层必须是对象');
    }
    return parsed;
  } catch (error) {
    throw Object.assign(new Error(`请求体不是合法的 JSON：${error.message}`), {
      status: 400,
      code: 'invalid-json',
    });
  }
}

/** 从请求里取 Cookie 里的某个值。 */
export function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) {
    return null;
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) {
      continue;
    }
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

/** 客户端 IP：局域网自托管没有反向代理，直接取 socket 地址。 */
export function clientIp(req) {
  return req.socket?.remoteAddress ?? 'unknown';
}
