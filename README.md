# 拾页 NavHub

新粗野主义 / 印章风（stamp style）的网页收藏导航站。
把每天要用的网站收进同一个抽屉，按分类归档、随搜随开。

- 视觉：2px 实色描边 + 无模糊硬投影的「印章」质感，butter / coral 两个强调色
- 数据：全部保存在浏览器 `localStorage`，不依赖任何后端
- 首页：一页「日常」——每日一句、日历、英语单词卡片、此刻

## 技术栈

| 类别 | 选型 |
| --- | --- |
| 构建 | Vite 6 |
| 框架 | React 18 + TypeScript（strict） |
| 样式 | Tailwind CSS 3（深色模式靠 `.dark` 类切换 CSS 变量） |
| 图标 | lucide-react |

零后端、零网络请求：句子、单词、日历全部为本地数据与原生 `Date` 计算。

## 启动

```bash
npm install     # 安装依赖
npm run dev     # 本地开发（默认 http://localhost:5173）
npm run build   # 类型检查 + 生产构建，产物在 dist/
npm run preview # 预览生产构建产物
npm run typecheck # 只跑 tsc --noEmit
```

## 目录结构

```
navhub/
├─ index.html            # 入口 HTML
├─ vite.config.ts        # Vite 配置
├─ tailwind.config.js    # 设计 token：颜色 / 字体 / 印章投影
├─ postcss.config.js
├─ tsconfig.json
└─ src/
   ├─ main.tsx           # React 挂载入口
   ├─ App.tsx            # 路由分发与全局状态编排
   ├─ index.css          # CSS 变量（语义色）+ stamp-* 组件类
   ├─ constants.ts       # 常量（localStorage 键、上限、提示文案）
   ├─ types.ts           # 全局类型
   ├─ components/        # 页面与组件
   │   ├─ HomeHero.tsx     # 首页首屏：搜索框 + 统计 + 每日一句
   │   ├─ HomeSections.tsx # 首页下半部分：文艺区 + footer
   │   ├─ HomeCalendar.tsx # 日历卡片
   │   ├─ WordCard.tsx     # 英语单词学习卡片
   │   ├─ MomentCard.tsx   # 「此刻」卡片
   │   ├─ ExplorePage.tsx  # 探索页：分类树 + 搜索 + 排序
   │   ├─ RankPage.tsx     # 排行榜
   │   ├─ TagsPage.tsx     # 标签聚合
   │   └─ SettingsPage.tsx # 设置：分类管理 / 导入导出
   ├─ data/              # 本地静态数据
   │   ├─ seed.ts          # 首次访问的示例收藏
   │   ├─ quotes.ts        # 每日一句语料（40 条，中英双语）
   │   ├─ words.ts         # 单词词库（48 个，含音标 / 词性 / 释义 / 例句）
   │   ├─ moments.ts       # 「此刻」语料（6 个时段 × 3 条）
   │   └─ calendar.ts      # 公历固定节日 + 星期 / 月份名称
   ├─ store/             # 本地状态与持久化
   │   ├─ useBookmarks.ts   # 收藏 / 分类 store
   │   ├─ useTheme.ts       # 深浅色主题
   │   └─ useMasteredWords.ts # 单词「已掌握」标记
   ├─ router/useRoute.ts # URL 驱动的轻量路由
   └─ utils/             # 纯函数工具
       ├─ daily.ts         # 自然日语义（按天取模）
       ├─ parse.ts / sort.ts / url.ts / favicon.ts / id.ts
```

## 功能特性

### 首页：一页日常

- **每日一句**：中英双语 + 出处，按自然日取模——今天刷新不变、明天自动换；「换一个」在此基础上顺延。
- **日历**：当天日期、星期、月份、今年第几天与年度进度条、距离下一个公历节日 / 月末还有几天。
- **英语单词卡片**：单词 + 音标 + 词性 + 中文释义 + 英文例句（含中文翻译），
  支持「上一个 / 下一个」切换与「已掌握」标记（标记持久化在 `localStorage`）。
- **此刻**：按当前时段（清晨 / 上午 / 正午 / 午后 / 黄昏 / 夜）给一句短句与一宜一忌，可「换一个」。
- 首页不再展示分类入口与网址卡片；网址浏览交给探索页、排行榜与标签页。

### 收藏管理

- 两级分类（分类 + 子分类），支持新增 / 重命名 / 删除（删除后其下收藏移入「未分类」）
- 搜索（名称 / 描述 / 网址 / 分类 / 标签）、按访问次数排序、常用（标星）筛选
- 访问计数、favicon 自动获取与首字母降级
- 导入 / 导出 JSON 备份、一键恢复示例数据

### 体验

- 深浅色主题切换（`localStorage` 记忆，首次跟随系统）
- 全局快捷键：`/` 或 `Ctrl/Cmd + K` 聚焦搜索，`Esc` 清空搜索
- 数据损坏时自动备份原始内容并提示，绝不静默丢弃用户数据

## 数据与隐私

所有数据只存在浏览器本地：

| 键 | 内容 |
| --- | --- |
| `navhub.store.v1` | 收藏与分类 |
| `navhub.theme` | 深浅色主题 |
| `navhub.words.mastered` | 已掌握的单词列表 |

清空浏览器站点数据会一并清除，重要数据请用设置页的「导出」备份。
