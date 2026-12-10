/**
 * 前端常量。
 *
 * 前后端共用的那部分（结构版本、兜底分类 id、标签与 URL 上限）放在
 * `shared/constants.mjs`：服务端要用**完全相同**的值，
 * 两边一旦分叉就会出现「前端能建的分类，后端说不存在」这类没法排查的问题。
 */
export {
  FAVORITES_SECTION_ID,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_BOOKMARK,
  MAX_URL_LENGTH,
  STORE_VERSION,
  UNCATEGORIZED_ID,
  UNCATEGORIZED_NAME,
} from '../shared/constants.mjs';

/** localStorage 键：改造前的老数据仍留在这里，作为回滚兜底。 */
export const STORE_STORAGE_KEY = "navhub.store.v1";
/** 深浅色主题的**首屏缓存**（真相源在服务端的 settings 表里）。 */
export const THEME_STORAGE_KEY = "navhub.theme";
/** 改造前的「已掌握单词」列表，作为迁移时的兜底。 */
export const WORD_MASTERED_STORAGE_KEY = "navhub.words.mastered";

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

/**
 * 写入失败时统一给用户看的文案。
 *
 * 改造前这里说的是「超出浏览器存储上限」——那个上限已经不存在了，
 * 现在失败的原因通常是后端不可达或数据库出错，文案必须跟着改，
 * 否则用户会去找一个根本不存在的「浏览器存储上限」。
 */
export const PERSIST_ERROR_MESSAGE = "保存失败：本次修改没有生效，请稍后再试。";

/** 导入扫描的时间切片预算：每片处理这么久就让出主线程，避免大文件卡死界面。 */
export const IMPORT_SLICE_BUDGET_MS = 8;

/** 搜索输入防抖：避免每敲一个字符都对全量数据做一次过滤。 */
export const SEARCH_DEBOUNCE_MS = 150;

/** 每个区块首屏渲染的卡片数，超出部分通过「加载更多」展开。 */
export const SECTION_PAGE_SIZE = 48;

/** 排行榜展示条数。 */
export const RANK_LIMIT = 50;

/**
 * 分类层级深度上限。界面只做两级（一级分类 + 二级子分类），
 * 但数据层用它在迁移时拦住异常数据，避免造出过深的树导致渲染递归失控。
 */
export const MAX_CATEGORY_DEPTH = 2;
