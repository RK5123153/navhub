import { STORAGE_QUOTA_CHARS, STORAGE_WARN_RATIO } from '../constants';

/**
 * localStorage 存取的统一入口。
 *
 * 浏览器配额按字节算，但 JS 字符串按 UTF-16 存储（1 字符 = 2 字节），
 * 因此这里一律用**字符数**作为占用口径。绝不能用 Blob.size 估算：
 * 那是 UTF-8 口径，中文算 3 字节，会把占用高估近一倍，导致误报「存储已满」。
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

/** 单个键占用的字符数（key + value，localStorage 按两者之和计费）。 */
export function measureKeyChars(key: string): number {
  const value = readRaw(key);
  return value === null ? 0 : key.length + value.length;
}

/**
 * 全部键占用的字符数。
 *
 * 逐键遍历而非假设固定总量：快照数量会变，且未来可能新增键。
 * 遍历失败（隐私模式）时返回 0，调用方应结合 isStorageAvailable 判断是否可信。
 */
export function measureTotalChars(): number {
  try {
    let total = 0;
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key === null) {
        continue;
      }
      total += key.length + (window.localStorage.getItem(key)?.length ?? 0);
    }
    return total;
  } catch {
    return 0;
  }
}

/** 占用率（0~1）。超出 1 表示已经超过估算配额。 */
export function usageRatio(chars = measureTotalChars()): number {
  return chars / STORAGE_QUOTA_CHARS;
}

/** 剩余可用字符数（可能为负）。 */
export function remainingChars(chars = measureTotalChars()): number {
  return STORAGE_QUOTA_CHARS - chars;
}

/** 是否已到该提示用户导出备份的程度。 */
export function isNearQuota(chars = measureTotalChars()): boolean {
  return usageRatio(chars) >= STORAGE_WARN_RATIO;
}

/**
 * 写入一份内容前先判断会不会超配额。
 *
 * deltaChars 是「这次写入会让占用变化多少」：新增时为正，删除时为负。
 * 留出 5% 余量而不是写满：写满之后连「删除一条」这种减小占用的操作都可能失败
 * （部分浏览器在配额边缘的行为不稳定），用户会被彻底锁死。
 */
export function canAfford(deltaChars: number, currentChars = measureTotalChars()): boolean {
  if (deltaChars <= 0) {
    return true;
  }
  return currentChars + deltaChars <= STORAGE_QUOTA_CHARS * 0.95;
}

/** 把字符数格式化成用户看得懂的体积文案。 */
export function formatChars(chars: number): string {
  const bytes = chars * 2;
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
