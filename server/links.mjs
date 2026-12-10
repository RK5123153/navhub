import { getBookmark } from './store.mjs';

/**
 * 失效链接检测。
 *
 * ## 为什么是「疑似失效」而不是「已失效」
 *
 * 网络环境千差万别：公司内网打不开的站点在公网是好的；对方临时限流返回 503；
 * 证书刚好过期一天。这类情况下断言「这个链接已失效」是在骗用户——
 * 用户可能因此删掉一个完全正常的收藏。
 * 所以文案统一是「疑似失效」，并区分开原因，让用户自己判断。
 *
 * ## 为什么走服务端
 *
 * 浏览器直连目标站点会被 CORS 挡住（拿不到状态码），而且会暴露用户的访问足迹。
 * 服务端去探测则没有这两个问题。
 */

/** 并发上限：再多就会把本机的网络栈打满，反而拖慢整体。 */
const MAX_CONCURRENCY = 8;
/** 单站超时：超过这个时间就当「超时」，不再等。 */
const TIMEOUT_MS = 5000;

const USER_AGENT = 'NavHub/1.0 (+link-check)';

/**
 * 探测单个网址。
 *
 * 先试 HEAD：它只取响应头，最省流量。
 * 有些服务器不支持 HEAD（返回 405 / 501），这时退回 GET。
 */
async function probe(rawUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let response = await fetch(rawUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    if (response.status === 405 || response.status === 501) {
      response = await fetch(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT },
      });
    }
    return { status: response.status, error: null };
  } catch (error) {
    if (error?.name === 'AbortError') {
      return { status: -1, error: 'timeout' };
    }
    // 连接被拒 / DNS 失败 / 证书错误：都归到「连不上」。
    return { status: -2, error: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 批量检测。
 *
 * 返回每条的结果，并**同时**把状态写回数据库——用户下次打开页面
 * 就能看到上次的检测结论，不必重跑一次。
 */
export async function checkLinks(db, ids) {
  const list = Array.isArray(ids) ? ids.map((id) => String(id)) : [];
  const queue = [...list];
  const results = [];

  const update = db.prepare(
    'UPDATE bookmarks SET link_status = ?, link_checked_at = ?, updated_at = ? WHERE id = ?',
  );

  const worker = async () => {
    while (queue.length > 0) {
      const id = queue.shift();
      const bookmark = getBookmark(db, id);
      if (!bookmark) {
        continue;
      }
      const outcome = await probe(bookmark.url);
      const checkedAt = Date.now();
      update.run(outcome.status, checkedAt, checkedAt, id);
      results.push({
        id,
        name: bookmark.name,
        url: bookmark.url,
        status: outcome.status,
        error: outcome.error,
        checkedAt,
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENCY, Math.max(queue.length, 1)) }, worker),
  );

  return results;
}
