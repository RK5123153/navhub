import { STORE_VERSION, UNCATEGORIZED_ID, UNCATEGORIZED_NAME } from '../constants';
import type { Bookmark, BookmarkStore, Category } from '../types';

/**
 * 预置种子数据。
 * 想换成自己的收藏：直接改这个文件里的 SEED_TREE 即可，
 * 然后在「设置 → 导入 / 导出」里导入自己的书签文件（覆盖模式）。
 */

interface SeedBookmark {
  name: string;
  url: string;
  description: string;
  favorite?: boolean;
  tags?: string[];
}

interface SeedCategory {
  id: string;
  name: string;
  bookmarks?: SeedBookmark[];
  children?: SeedCategory[];
}

/**
 * 两级分类树。
 *
 * 第一个一级分类固定是「AI 工具」：探索页默认选中第一个分类，
 * 刷新后看到的必须是它。
 */
const SEED_TREE: SeedCategory[] = [
  {
    id: 'cat-ai',
    name: 'AI 工具',
    children: [
      {
        id: 'cat-ai-chat',
        name: '对话助手',
        bookmarks: [
          {
            name: 'ChatGPT',
            url: 'https://chatgpt.com',
            description: 'OpenAI 的通用对话助手，写代码、写作、头脑风暴都靠它。',
            favorite: true,
            tags: ['对话', '免费'],
          },
          {
            name: 'Claude',
            url: 'https://claude.ai',
            description: 'Anthropic 出品，长文档理解与代码质量口碑很好。',
            favorite: true,
            tags: ['对话', '长文本'],
          },
          {
            name: 'DeepSeek',
            url: 'https://chat.deepseek.com',
            description: '国产大模型，推理链清晰，性价比高。',
            tags: ['对话', '国产'],
          },
          {
            name: 'Kimi',
            url: 'https://kimi.moonshot.cn',
            description: '月之暗面出品，支持超长上下文，适合读长报告。',
            tags: ['对话', '长文本', '国产'],
          },
          {
            name: 'Gemini',
            url: 'https://gemini.google.com',
            description: 'Google 的多模态助手，与搜索生态结合紧密。',
            tags: ['对话', '多模态'],
          },
        ],
      },
      {
        id: 'cat-ai-search',
        name: '搜索与检索',
        bookmarks: [
          {
            name: 'Perplexity',
            url: 'https://www.perplexity.ai',
            description: '带引用来源的 AI 搜索引擎，适合快速查证事实。',
            tags: ['搜索', '引用'],
          },
          {
            name: '秘塔 AI 搜索',
            url: 'https://metaso.cn',
            description: '国产 AI 搜索，直接给出结构化答案与来源。',
            tags: ['搜索', '国产'],
          },
        ],
      },
      {
        id: 'cat-ai-image',
        name: '图像生成',
        bookmarks: [
          {
            name: 'Midjourney',
            url: 'https://www.midjourney.com',
            description: '高质量 AI 图像生成，风格控制细腻。',
            tags: ['绘图', '付费'],
          },
          {
            name: '即梦 AI',
            url: 'https://jimeng.jianying.com',
            description: '字节跳动的一站式 AI 视频、图片、数字人创作工具。',
            tags: ['绘图', '视频', '国产'],
          },
        ],
      },
      {
        id: 'cat-ai-code',
        name: '编程助手',
        bookmarks: [
          {
            name: 'Cursor',
            url: 'https://www.cursor.com',
            description: 'AI 原生的代码编辑器，理解整个代码库后补全与重构。',
            tags: ['编程', '编辑器'],
          },
          {
            name: 'v0',
            url: 'https://v0.dev',
            description: 'Vercel 出品，用自然语言生成 React 组件与页面。',
            tags: ['编程', '前端'],
          },
        ],
      },
    ],
  },
  {
    id: 'cat-dev',
    name: '开发',
    children: [
      {
        id: 'cat-dev-host',
        name: '代码托管',
        bookmarks: [
          {
            name: 'GitHub',
            url: 'https://github.com',
            description: '全球最大的代码托管平台，开源项目与协作都在这里。',
            favorite: true,
            tags: ['代码托管', '开源'],
          },
          {
            name: 'GitLab',
            url: 'https://gitlab.com',
            description: '自带 CI/CD 的代码托管，可私有部署。',
            tags: ['代码托管', '开源'],
          },
        ],
      },
      {
        id: 'cat-dev-docs',
        name: '文档与问答',
        bookmarks: [
          {
            name: 'MDN Web Docs',
            url: 'https://developer.mozilla.org',
            description: 'Web 标准的权威文档，查 HTML/CSS/JS API 首选。',
            tags: ['文档', '免费'],
          },
          {
            name: 'Stack Overflow',
            url: 'https://stackoverflow.com',
            description: '报错信息基本都能在这里搜到答案。',
            tags: ['问答', '免费'],
          },
          {
            name: 'DevDocs',
            url: 'https://devdocs.io',
            description: '把上百种语言与框架的文档聚合在一个离线可用的界面里。',
            tags: ['文档', '免费', '开源'],
          },
        ],
      },
      {
        id: 'cat-dev-fe',
        name: '前端',
        bookmarks: [
          {
            name: 'Vite',
            url: 'https://vite.dev',
            description: '下一代前端构建工具，开发启动极快。',
            tags: ['构建', '开源'],
          },
          {
            name: 'React',
            url: 'https://react.dev',
            description: 'React 官方文档，新版教程对新手很友好。',
            tags: ['框架', '开源'],
          },
          {
            name: 'TypeScript',
            url: 'https://www.typescriptlang.org',
            description: '类型系统手册与在线 Playground，写类型时随手查。',
            tags: ['语言', '开源'],
          },
          {
            name: 'Tailwind CSS',
            url: 'https://tailwindcss.com',
            description: '原子化 CSS 框架，靠类名拼出界面。',
            tags: ['样式', '开源'],
          },
        ],
      },
      {
        id: 'cat-dev-pkg',
        name: '包管理',
        bookmarks: [
          {
            name: 'npm',
            url: 'https://www.npmjs.com',
            description: 'JavaScript 包仓库，找轮子、看依赖体积与下载量。',
            tags: ['包管理', '开源'],
          },
          {
            name: 'pnpm',
            url: 'https://pnpm.io',
            description: '硬链接省磁盘的包管理器，装依赖快且不重复。',
            tags: ['包管理', '开源'],
          },
        ],
      },
    ],
  },
  {
    id: 'cat-design',
    name: '设计',
    children: [
      {
        id: 'cat-design-tool',
        name: '设计工具',
        bookmarks: [
          {
            name: 'Figma',
            url: 'https://www.figma.com',
            description: '浏览器里的协作设计工具，UI 与原型一站搞定。',
            favorite: true,
            tags: ['协作', '免费'],
          },
          {
            name: 'Excalidraw',
            url: 'https://excalidraw.com',
            description: '手绘风白板，画架构图与流程图非常顺手。',
            tags: ['白板', '开源', '免费'],
          },
        ],
      },
      {
        id: 'cat-design-inspire',
        name: '灵感与作品',
        bookmarks: [
          {
            name: 'Dribbble',
            url: 'https://dribbble.com',
            description: '设计师作品社区，找视觉灵感与配色参考。',
            tags: ['灵感', '免费'],
          },
          {
            name: 'Behance',
            url: 'https://www.behance.net',
            description: 'Adobe 旗下作品集平台，偏完整项目与品牌案例。',
            tags: ['作品集', '免费'],
          },
        ],
      },
      {
        id: 'cat-design-asset',
        name: '素材与字体',
        bookmarks: [
          {
            name: 'Unsplash',
            url: 'https://unsplash.com',
            description: '可免费商用的高清图库，配图不再发愁。',
            tags: ['图库', '免费', '可商用'],
          },
          {
            name: 'Coolors',
            url: 'https://coolors.co',
            description: '按空格就能滚出配色方案，做主题色时很好用。',
            tags: ['配色', '免费'],
          },
          {
            name: 'Google Fonts',
            url: 'https://fonts.google.com',
            description: '开源字体库，中英文字体搭配与预览。',
            tags: ['字体', '开源', '免费'],
          },
        ],
      },
    ],
  },
  {
    id: 'cat-productivity',
    name: '效率',
    children: [
      {
        id: 'cat-prod-note',
        name: '笔记与文档',
        bookmarks: [
          {
            name: 'Notion',
            url: 'https://www.notion.so',
            description: '文档、知识库、看板合一的协作空间。',
            tags: ['笔记', '协作'],
          },
          {
            name: 'Obsidian',
            url: 'https://obsidian.md',
            description: '本地优先的双链笔记，数据完全掌握在自己手里。',
            tags: ['笔记', '本地优先', '免费'],
          },
          {
            name: '飞书',
            url: 'https://www.feishu.cn',
            description: '字节跳动的办公套件，文档、会议、日历一体化。',
            tags: ['协作', '国产'],
          },
        ],
      },
      {
        id: 'cat-prod-task',
        name: '待办与启动',
        bookmarks: [
          {
            name: 'Todoist',
            url: 'https://todoist.com',
            description: '轻量待办管理，自然语言输入任务时间。',
            tags: ['待办', '免费'],
          },
          {
            name: 'Raycast',
            url: 'https://www.raycast.com',
            description: 'macOS 启动器，剪贴板历史、窗口管理一应俱全。',
            tags: ['启动器', 'macOS'],
          },
        ],
      },
    ],
  },
  {
    id: 'cat-learning',
    name: '学习',
    children: [
      {
        id: 'cat-learn-code',
        name: '编程学习',
        bookmarks: [
          {
            name: 'freeCodeCamp',
            url: 'https://www.freecodecamp.org',
            description: '免费交互式编程教程，从零到能做出完整项目。',
            tags: ['教程', '免费', '开源'],
          },
          {
            name: 'LeetCode',
            url: 'https://leetcode.cn',
            description: '算法与面试题练习，题解社区活跃。',
            tags: ['算法', '刷题'],
          },
        ],
      },
      {
        id: 'cat-learn-course',
        name: '公开课',
        bookmarks: [
          {
            name: 'Coursera',
            url: 'https://www.coursera.org',
            description: '名校在线课程平台，可旁听大量高质量课程。',
            tags: ['课程', '免费旁听'],
          },
          {
            name: 'MIT OpenCourseWare',
            url: 'https://ocw.mit.edu',
            description: '麻省理工公开课，讲义与习题全部免费。',
            tags: ['课程', '免费', '公开课'],
          },
          {
            name: 'Khan Academy',
            url: 'https://www.khanacademy.org',
            description: '从小学到大学的免费基础学科课程。',
            tags: ['课程', '免费'],
          },
        ],
      },
      {
        id: 'cat-learn-lang',
        name: '语言学习',
        bookmarks: [
          {
            name: 'Duolingo',
            url: 'https://www.duolingo.com',
            description: '每天几分钟的游戏化外语学习。',
            tags: ['语言学习', '免费'],
          },
        ],
      },
    ],
  },
  {
    id: 'cat-news',
    name: '资讯',
    children: [
      {
        id: 'cat-news-tech',
        name: '技术资讯',
        bookmarks: [
          {
            name: 'Hacker News',
            url: 'https://news.ycombinator.com',
            description: '技术圈风向标，评论区常有高质量讨论。',
            favorite: true,
            tags: ['技术资讯', '免费'],
          },
          {
            name: 'V2EX',
            url: 'https://www.v2ex.com',
            description: '开发者主题社区，话题接地气。',
            tags: ['社区', '国产'],
          },
        ],
      },
      {
        id: 'cat-news-biz',
        name: '科技与商业',
        bookmarks: [
          {
            name: '36氪',
            url: 'https://36kr.com',
            description: '国内创投与科技商业资讯，融资动态更新快。',
            tags: ['科技资讯', '国产'],
          },
          {
            name: '少数派',
            url: 'https://sspai.com',
            description: '数字生活与效率工具内容，质量稳定。',
            tags: ['数字生活', '国产'],
          },
          {
            name: 'The Verge',
            url: 'https://www.theverge.com',
            description: '英文科技媒体，覆盖消费电子与行业趋势。',
            tags: ['科技资讯', '英文'],
          },
        ],
      },
      {
        id: 'cat-news-qa',
        name: '问答社区',
        bookmarks: [
          {
            name: '知乎',
            url: 'https://www.zhihu.com',
            description: '中文问答社区，查行业背景与经验分享。',
            tags: ['问答', '国产'],
          },
        ],
      },
    ],
  },
];

/** 生成一份全新的种子 store（每次调用返回新对象，避免多处共享引用）。 */
export function createSeedStore(): BookmarkStore {
  const baseTime = Date.now();
  const categories: Category[] = [];
  const bookmarks: Bookmark[] = [];

  const walk = (nodes: SeedCategory[], parentId: string | null) => {
    nodes.forEach((node, index) => {
      // order 只在同层级内连续：二级分类从 0 开始排。
      categories.push({ id: node.id, name: node.name, order: index, parentId });

      // 常用项与非常用项分别编号，保证两个分组内部顺序连续。
      let favoriteOrder = 0;
      let normalOrder = 0;
      (node.bookmarks ?? []).forEach((item, itemIndex) => {
        const favorite = item.favorite ?? false;
        bookmarks.push({
          id: `seed_${node.id}_${itemIndex}`,
          name: item.name,
          url: item.url,
          description: item.description,
          categoryId: node.id,
          favorite,
          order: favorite ? favoriteOrder++ : normalOrder++,
          visits: 0,
          lastVisitedAt: 0,
          createdAt: baseTime + bookmarks.length,
          tags: item.tags ?? [],
          notes: '',
          inbox: false,
          deletedAt: null,
          linkStatus: null,
          linkCheckedAt: null,
        });
      });

      if (node.children) {
        walk(node.children, node.id);
      }
    });
  };

  walk(SEED_TREE, null);

  // 兜底分类固定排在一级分类的最后。
  const rootCount = categories.filter((category) => category.parentId === null).length;
  categories.push({
    id: UNCATEGORIZED_ID,
    name: UNCATEGORIZED_NAME,
    order: rootCount,
    parentId: null,
  });

  return { version: STORE_VERSION, categories, bookmarks };
}
