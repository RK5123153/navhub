/**
 * 数据结构版本号：结构升级时可用于迁移判断。
 *
 * v1 → v2：Bookmark 新增 tags / lastVisitedAt。
 * v2 → v3：Category 新增 parentId（支持两级分类）；移除 platforms 字段。
 * 迁移在 parseStoreJson 里完成：缺失字段用默认值补齐，旧数据无需任何手工处理。
 */
export const STORE_VERSION = 3;

/** localStorage 键。保持 v1 不变：这样老用户的数据能被新版本直接读到并迁移。 */
export const STORE_STORAGE_KEY = 'navhub.store.v1';
/** 本地数据损坏时，原始字符串备份到这里，绝不直接丢弃用户数据。 */
export const CORRUPT_STORAGE_KEY = 'navhub.store.v1.corrupt';
export const THEME_STORAGE_KEY = 'navhub.theme';

/**
 * 「未分类」是兜底分类：删除其他分类时，其下收藏会移到这里，
 * 因此它不允许被删除或重命名。
 */
export const UNCATEGORIZED_ID = 'uncategorized';
export const UNCATEGORIZED_NAME = '未分类';

/**
 * 「已收藏」伪分类 id。
 *
 * 写进 URL 的 `category` 参数（`?category=__favorites__`），用于探索页侧栏顶部的
 * 「已收藏」筛选项：选中后跨全部分类只展示 favorite === true 的收藏。
 * 它不是真实分类，store 里查不到这个 id，渲染时要单独分支处理。
 */
export const FAVORITES_SECTION_ID = '__favorites__';

/**
 * 顶栏 GitHub 图标指向的仓库地址。
 * 目前是占位值：项目开源后改成真实仓库地址。
 */
export const GITHUB_REPO_URL = 'https://github.com/your-name/navhub';

/** 搜索框快捷键提示文案。 */
export const SEARCH_SHORTCUT_HINT = '/';

/**
 * 图标加载超时：国内网络下 favicon 服务可能既不成功也不报错（请求悬挂），
 * 超时后直接降级为首字母色块，避免卡片上长期留一个空白方块。
 */
export const FAVICON_TIMEOUT_MS = 4000;

/** 写入 localStorage 失败（多为超出配额）时统一给用户看的文案。 */
export const PERSIST_ERROR_MESSAGE =
  '保存失败：超出浏览器存储上限，本次修改未生效。请先导出备份并清理浏览器存储。';

/** 导入上限：防止一次性塞入过多数据把 localStorage 撑爆。 */
export const MAX_BOOKMARKS = 2000;
export const MAX_URL_LENGTH = 2048;
/** 单条收藏的标签数上限。 */
export const MAX_TAGS_PER_BOOKMARK = 8;
export const MAX_TAG_LENGTH = 20;

/** 搜索输入防抖：避免每敲一个字符都对全量数据做一次过滤。 */
export const SEARCH_DEBOUNCE_MS = 150;

/** 每个区块首屏渲染的卡片数，超出部分通过「加载更多」展开。 */
export const SECTION_PAGE_SIZE = 48;

/** 单词卡片「已掌握」状态的 localStorage 键。 */
export const WORD_MASTERED_STORAGE_KEY = 'navhub.words.mastered';

/** 排行榜展示条数。 */
export const RANK_LIMIT = 50;

/**
 * 分类层级深度上限。界面只做两级（一级分类 + 二级子分类），
 * 但数据层用它在迁移时拦住异常数据，避免造出过深的树导致渲染递归失控。
 */
export const MAX_CATEGORY_DEPTH = 2;
