/**
 * 数据结构版本号：结构升级时可用于迁移判断。
 *
 * v1 → v2：Bookmark 新增 tags / lastVisitedAt。
 * v2 → v3：Category 新增 parentId（支持两级分类）；移除 platforms 字段。
 * 迁移在 parseStoreJson 里完成：缺失字段用默认值补齐，旧数据无需任何手工处理。
 */
export const STORE_VERSION = 3;

/** localStorage 键。保持 v1 不变：这样老用户的数据能被新版本直接读到并迁移。 */
export const STORE_STORAGE_KEY = "navhub.store.v1";
/** 本地数据损坏时，原始字符串备份到这里，绝不直接丢弃用户数据。 */
export const CORRUPT_STORAGE_KEY = "navhub.store.v1.corrupt";
export const THEME_STORAGE_KEY = "navhub.theme";

/**
 * 「未分类」是兜底分类：删除其他分类时，其下收藏会移到这里，
 * 因此它不允许被删除或重命名。
 */
export const UNCATEGORIZED_ID = "uncategorized";
export const UNCATEGORIZED_NAME = "未分类";

/**
 * 「已收藏」伪分类 id。
 *
 * 写进 URL 的 `category` 参数（`?category=__favorites__`），用于探索页侧栏顶部的
 * 「已收藏」筛选项：选中后跨全部分类只展示 favorite === true 的收藏。
 * 它不是真实分类，store 里查不到这个 id，渲染时要单独分支处理。
 */
export const FAVORITES_SECTION_ID = "__favorites__";

/**
 * 顶栏 GitHub 图标指向的仓库地址。
 * 目前是占位值：项目开源后改成真实仓库地址。
 */
export const GITHUB_REPO_URL = "https://github.com/RK5123153/navhub";

/** 搜索框快捷键提示文案。 */
export const SEARCH_SHORTCUT_HINT = "/";

/**
 * 图标加载超时：国内网络下 favicon 服务可能既不成功也不报错（请求悬挂），
 * 超时后直接降级为首字母色块，避免卡片上长期留一个空白方块。
 */
export const FAVICON_TIMEOUT_MS = 4000;

/** 写入 localStorage 失败（多为超出配额）时统一给用户看的文案。 */
export const PERSIST_ERROR_MESSAGE =
  "保存失败：超出浏览器存储上限，本次修改未生效。请先导出备份并清理浏览器存储。";

/**
 * 收藏条数软上限：界面上手动新增到这个数就拒绝。
 *
 * 导入不受它限制（导入走 MAX_BOOKMARKS_HARD 与容量校验），
 * 这样「已经导入 6000 条的用户」不会因为手点一条就被永久锁死。
 */
export const MAX_BOOKMARKS = 5000;
/**
 * 收藏条数硬上限：导入时超过它必须选择文件夹或只导入前 N 条，不允许「仍然全部导入」。
 *
 * 依据实测：7000 条纯导入态主数据占 59.5%，仍能留出 30% 快照预算；
 * 8000 条占 68.1%，快照预算被压到 22%，且真实书签的 URL 长度方差极大
 * （带跟踪参数的可达 2000+ 字符），容量必须按最坏形态防御而非按典型形态赌。
 */
export const MAX_BOOKMARKS_HARD = 7000;
export const MAX_URL_LENGTH = 2048;
/** 单条收藏的标签数上限。 */
export const MAX_TAGS_PER_BOOKMARK = 8;
export const MAX_TAG_LENGTH = 20;

/**
 * localStorage 配额估算（单位：字符）。
 *
 * 浏览器配额是 5 MiB，但 JS 字符串按 UTF-16 存储，1 字符 = 2 字节，
 * 因此可用字符数约为 5 MiB / 2 = 2,621,440。
 * **不能用 Blob.size 估算**：那是 UTF-8 口径，中文算 3 字节，会严重高估占用。
 */
export const STORAGE_QUOTA_CHARS = Math.floor((5 * 1024 * 1024) / 2);

/** 占用率达到这个比例时在设置页提示用户导出备份。 */
export const STORAGE_WARN_RATIO = 0.8;

/**
 * 快照可占用的配额比例上限。
 *
 * 快照与主数据同在 localStorage，存储被清空时同生共死——它只能防误操作
 * （误导入覆盖、误批量删除），防不了清缓存 / Safari ITP / 换设备。
 * 真正能救数据的只有「导出到本地文件系统」，因此快照不需要做重。
 */
export const SNAPSHOT_BUDGET_RATIO = 0.4;

/** 快照保留份数：超出后淘汰最旧的（破坏性操作前创建的快照优先保留）。 */
export const MAX_SNAPSHOT_COUNT = 3;

/** 快照键前缀：后面跟时间戳 + 随机串。 */
export const SNAPSHOT_KEY_PREFIX = "navhub.snapshot.";
/** 快照索引键：记录当前有哪些快照，按时间倒序。 */
export const SNAPSHOT_INDEX_KEY = "navhub.snapshots.index";

/**
 * 访问计数的延迟落盘时间。
 *
 * 每次点击都全量序列化写盘在 5000 条库下要 15-35ms（JSON.stringify 约 4ms +
 * setItem 1MB 写入约 10-30ms），低端机更糟。访问计数是「丢了也无所谓」的数据，
 * 合并写入后既不卡顿，也不会因为写盘失败打扰用户。
 */
export const VISIT_FLUSH_DEBOUNCE_MS = 2000;

/** 导入扫描的时间切片预算：每片处理这么久就让出主线程，避免 5000 条卡死界面。 */
export const IMPORT_SLICE_BUDGET_MS = 8;

/** 搜索输入防抖：避免每敲一个字符都对全量数据做一次过滤。 */
export const SEARCH_DEBOUNCE_MS = 150;

/** 每个区块首屏渲染的卡片数，超出部分通过「加载更多」展开。 */
export const SECTION_PAGE_SIZE = 48;

/** 单词卡片「已掌握」状态的 localStorage 键。 */
export const WORD_MASTERED_STORAGE_KEY = "navhub.words.mastered";

/** 排行榜展示条数。 */
export const RANK_LIMIT = 50;

/**
 * 分类层级深度上限。界面只做两级（一级分类 + 二级子分类），
 * 但数据层用它在迁移时拦住异常数据，避免造出过深的树导致渲染递归失控。
 */
export const MAX_CATEGORY_DEPTH = 2;
