import { UNCATEGORIZED_ID } from '../shared/constants.mjs';

/**
 * 导出为浏览器书签 HTML（Netscape Bookmark File Format）。
 *
 * ## 为什么要有这个格式
 *
 * 完整备份（JSON）是 NavHub 自己的格式，无损但只有 NavHub 能读。
 * 而「把收藏搬进浏览器」这件事的通用载体是书签 HTML：
 * Chrome / Edge / Firefox / Safari 都能直接导入。
 * 游客拿它就能复制一份属于自己的收藏夹库。
 *
 * ## 格式要点
 *
 * - 一级分类 = 文件夹（`<H3>`），二级分类 = 文件夹里再套文件夹。
 * - 书签 = `<A HREF=...>`，描述走 `<DD>`（Chrome 导出的书签就是这么写的）。
 * - `ADD_DATE` / `LAST_MODIFIED` 是 **Unix 秒**，不是毫秒。
 * - `TAGS` 是逗号分隔的标签名，Chrome 的导入器认这个属性。
 * - Netscape 的老传统：`<DL><p>` 开、`</DL><p>` 闭。少那个 `<p>` 某些浏览器会解析错。
 */

/** HTML 实体转义。收藏名与描述都是用户输入，必须转义后再拼进 HTML。 */
const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/** epoch ms → Unix 秒（Netscape 的时间戳单位）。 */
function toUnixSeconds(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value / 1000);
}

/** 收集箱里的条目在导出时单独成组，不混进「未分类」。 */
const INBOX_FOLDER_NAME = '收集箱';
/** 分类已不存在时的兜底文件夹名（与兜底分类同名）。 */
const FALLBACK_FOLDER_NAME = '未分类';

/**
 * 把 store 渲染成浏览器书签 HTML。
 *
 * @param {{ categories: Array, bookmarks: Array }} store
 * @returns {string} 完整的 HTML 文本
 */
export function buildBookmarksHtml(store) {
  const categories = [...(store?.categories ?? [])].sort((a, b) => a.order - b.order);
  const bookmarks = store?.bookmarks ?? [];

  const rootCategories = categories.filter((category) => category.parentId === null);
  const childrenByParentId = new Map();
  for (const category of categories) {
    if (category.parentId === null) {
      continue;
    }
    const siblings = childrenByParentId.get(category.parentId) ?? [];
    siblings.push(category);
    childrenByParentId.set(category.parentId, siblings);
  }

  const knownCategoryIds = new Set(categories.map((category) => category.id));

  /** 分类 id → 该分类下的收藏。 */
  const bookmarksByCategoryId = new Map();
  /** 分类已经被删掉、没地方可归的收藏。 */
  const orphans = [];
  /** 收集箱里的收藏。 */
  const inboxBookmarks = [];

  for (const bookmark of bookmarks) {
    if (bookmark.inbox) {
      inboxBookmarks.push(bookmark);
      continue;
    }
    if (!knownCategoryIds.has(bookmark.categoryId)) {
      orphans.push(bookmark);
      continue;
    }
    const list = bookmarksByCategoryId.get(bookmark.categoryId) ?? [];
    list.push(bookmark);
    bookmarksByCategoryId.set(bookmark.categoryId, list);
  }

  /** 生成一个文件夹节点。 */
  const folder = (name, children) => ({
    kind: 'folder',
    name,
    addDate: 0,
    children,
  });

  /**
   * 一级分类 → 文件夹节点（内含二级分类文件夹 + 直接挂在本分类下的收藏）。
   */
  const buildCategoryFolder = (category) => {
    const children = [];
    for (const child of childrenByParentId.get(category.id) ?? []) {
      children.push(buildCategoryFolder(child));
    }
    const own = bookmarksByCategoryId.get(category.id) ?? [];
    // 收藏排在子文件夹前面：导入浏览器后先看到列表，再看到下级分类。
    children.unshift(...own.map((bookmark) => ({ kind: 'bookmark', bookmark })));
    return folder(category.name, children);
  };

  // 兜底分类单独处理：它不是一个正经分类，要排在最后，
  // 而且只有真有内容时才生成文件夹（空文件夹在浏览器里很碍眼）。
  const uncategorized = categories.find((category) => category.id === UNCATEGORIZED_ID);
  const roots = rootCategories
    .filter((category) => category.id !== UNCATEGORIZED_ID)
    .map(buildCategoryFolder);

  const fallback = [
    ...orphans,
    ...(bookmarksByCategoryId.get(UNCATEGORIZED_ID) ?? []),
  ];
  if (fallback.length > 0) {
    roots.push(
      folder(
        uncategorized?.name ?? FALLBACK_FOLDER_NAME,
        fallback.map((bookmark) => ({ kind: 'bookmark', bookmark })),
      ),
    );
  }

  if (inboxBookmarks.length > 0) {
    roots.push(
      folder(
        INBOX_FOLDER_NAME,
        inboxBookmarks.map((bookmark) => ({ kind: 'bookmark', bookmark })),
      ),
    );
  }

  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file by NavHub. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    ...renderNodes(roots, 4),
    '</DL><p>',
    '',
  ];

  return lines.join('\n');
}

/** 渲染文件夹树。 */
function renderNodes(nodes, indent) {
  const pad = ' '.repeat(indent);
  const lines = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      // H3 与 A 都写成单行：Chrome 导出的书签就是单行，
      // 某些解析器对跨行的标签不宽容。
      lines.push(
        `${pad}<DT><H3 ADD_DATE="${node.addDate}" LAST_MODIFIED="${node.addDate}">${escapeHtml(
          node.name,
        )}</H3>`,
      );
      lines.push(`${pad}<DL><p>`);
      lines.push(...renderNodes(node.children, indent + 4));
      lines.push(`${pad}</DL><p>`);
      continue;
    }
    const bookmark = node.bookmark;
    const tags = (bookmark.tags ?? []).join(',');
    const tagsAttribute = tags ? ` TAGS="${escapeHtml(tags)}"` : '';
    lines.push(
      `${pad}<DT><A HREF="${escapeHtml(bookmark.url)}" ADD_DATE="${toUnixSeconds(
        bookmark.createdAt,
      )}"${tagsAttribute}>${escapeHtml(bookmark.name)}</A>`,
    );
    const description = (bookmark.description ?? '').trim();
    if (description) {
      lines.push(`${pad}<DD>${escapeHtml(description)}`);
    }
  }
  return lines;
}
