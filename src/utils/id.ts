/**
 * 生成带前缀的本地唯一 id。
 * 用时间戳 + 随机串而非 crypto.randomUUID，兼容非 HTTPS 环境（局域网访问时 crypto.randomUUID 不可用）。
 */
export function createId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}
