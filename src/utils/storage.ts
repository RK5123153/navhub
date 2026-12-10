/**
 * localStorage 的最小封装。
 *
 * ## 为什么还留着它
 *
 * 改造后 localStorage 里**不再有用户数据**（真相源是服务端的 SQLite 文件）。
 * 这里剩下的读写只服务于两件事：
 * 1. 主题偏好的**首屏缓存**（避免闪一下浅色再切成深色）；
 * 2. 改造前的老数据——它不删，是唯一的回滚兜底。
 *
 * ## 为什么配额估算全删了
 *
 * 以前这里有一整套「字符数 / 占用率 / 还能写多少」的逻辑，
 * 因为浏览器配额只有 5MB。数据搬进数据库后配额不再存在，
 * 留着这些函数只会让人误以为还有上限。真正需要看体积的地方
 * （库文件大小）由服务端直接给出字节数。
 */

/** 读取字符串；localStorage 不可用（隐私模式 / 被禁用）时返回 null。 */
export function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 写入字符串；失败（配额超限 / 隐私模式）返回 false，由调用方决定如何提示。 */
export function writeRaw(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** 删除键；失败返回 false。 */
export function removeRaw(key: string): boolean {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** localStorage 是否真的可写（隐私模式下能读但写入会抛错）。 */
export function isStorageAvailable(): boolean {
  const probeKey = 'navhub.storage.probe';
  try {
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

/** 把字节数格式化成用户看得懂的体积文案。 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
