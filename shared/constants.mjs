/**
 * 前后端共用的常量。
 *
 * 为什么单独放 shared/：这些值**必须**在两端一致——「未分类」的 id、
 * 标签数量上限、URL 长度上限一旦分叉，用户就会看到「前端能建的分类，
 * 后端说不存在」这类无法排查的问题。
 */

/** 数据结构版本号：结构升级时可用于迁移判断。 */
export const STORE_VERSION = 3;

/**
 * 「未分类」是兜底分类：删除其他分类时，其下收藏会移到这里，
 * 因此它不允许被删除或重命名。
 */
export const UNCATEGORIZED_ID = 'uncategorized';
export const UNCATEGORIZED_NAME = '未分类';

/**
 * 「已收藏」伪分类 id：写进 URL 的 `category` 参数，
 * 用于探索页侧栏顶部的「已收藏」筛选项。它不是真实分类。
 */
export const FAVORITES_SECTION_ID = '__favorites__';

/** 单条收藏的标签数上限。 */
export const MAX_TAGS_PER_BOOKMARK = 8;
export const MAX_TAG_LENGTH = 20;

/**
 * URL 长度上限。
 *
 * 保留它的理由不是配额（换库之后配额没了），而是**数据卫生**：
 * 过长的 URL 几乎一定是解析错误的产物，且会让 FTS 索引与导出文件异常膨胀。
 */
export const MAX_URL_LENGTH = 2048;

/**
 * 快照保留份数（服务端落盘版，超出后淘汰最旧的）。
 *
 * 快照改成增量存储后，磁盘上是「1 份全量基座 + N 份差量」，
 * 所以 3 份的代价远小于旧版的 3 份全量副本。
 */
export const MAX_SNAPSHOT_COUNT = 3;

/**
 * 手动快照的份数上限（用户主动点「立即存一份」存下来的）。
 *
 * 与自动快照**分开计数**：手动备份是用户明确想要的那一份，
 * 不应该被导入/批量删除时自动存的备份挤掉。
 */
export const SNAPSHOT_MANUAL_LIMIT = 2;

/**
 * 自动快照的份数上限（导入覆盖、批量删除之前自动存的那份）。
 *
 * 自动快照是「手滑了」的兜底，1 份就够；手动备份才是用户自己安排的。
 */
export const SNAPSHOT_AUTO_LIMIT = 1;

/**
 * 链接检测结果里的两个特殊值。
 *
 * 正常的 HTTP 状态码都是三位正数，所以负数可以安全地表示「根本没拿到状态码」。
 * 之所以要区分两种，是因为它们的成因完全不同：
 * 超时往往是对方慢或网络差，连不上往往是 DNS / 证书 / 对方已下线。
 */
export const LINK_STATUS_TIMEOUT = -1;
export const LINK_STATUS_UNREACHABLE = -2;

/**
 * 把检测结果翻译成用户看得懂的结论。
 *
 * **只说「疑似失效」，不说「已失效」**：内网打不开、临时限流、证书过期一天，
 * 这些情况下断言失效是在骗用户，可能让人删掉完全正常的收藏。
 */
export function describeLinkStatus(status) {
  if (status === null || status === undefined) {
    return { tone: 'unknown', label: '未检测' };
  }
  if (status === LINK_STATUS_TIMEOUT) {
    return { tone: 'broken', label: '疑似失效（超时）' };
  }
  if (status === LINK_STATUS_UNREACHABLE) {
    return { tone: 'broken', label: '疑似失效（连不上）' };
  }
  if (status >= 200 && status < 400) {
    return { tone: 'ok', label: '正常' };
  }
  return { tone: 'broken', label: `疑似失效（${status}）` };
}
