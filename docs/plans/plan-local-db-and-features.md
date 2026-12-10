# 拾页 NavHub · 改造方案（定稿 · 供执行 Agent 使用）

| 项目信息 | 内容 |
| --- | --- |
| 文档类型 | **定稿方案**。所有决策已拍板，执行 Agent 不需要再向用户确认路线问题 |
| 制定日期 | 2026-12-09 |
| 现状技术栈 | Vite 6 + React 18 + TypeScript(strict) + Tailwind 3 + lucide-react，零后端 |
| 目标技术栈 | 前端不变 + **Node 后端 + 本地 SQLite（Node 内置 `node:sqlite`）** |
| 参考蓝本 | Karakeep（AGPL-3.0，**只借数据模型与功能思路，不抄代码**）+ linkding（MIT，可参考实现） |
| 状态 | 已拍板，**尚未开始编码** |

---

## 0. 给执行 Agent 的使用说明

1. **先读代码再动手**：本仓库没有 `CLAUDE.md`，项目约定写在 `docs/` 与 `.ai-memory/` 里。上手先读 `src/types.ts`、`src/store/useBookmarks.ts`、`src/utils/parse.ts`、`src/utils/snapshot.ts`、`src/App.tsx`。
2. **⚠️ `docs/` 下的 4 份旧文档（`prd-*.md`、`architecture-*.md`、两个 `.mermaid`）前提已作废**——它们建立在「零后端 + localStorage 5MB 配额」之上。本方案执行后，配额估算、压缩、快照预算淘汰等结论全部失效。**不要按旧文档实现**，旧文档保留仅作历史参考。
3. **环境坑（必读，见 §1）**：Node 不在 PATH；`docs/` 被 gitignore；Bash 里的大范围 `grep` 曾崩溃。
4. **严格按阶段推进**：阶段 0 独立可交付、可回滚。**不要跨阶段实现**，不要在阶段 0 里顺手做阶段 1 的功能。
5. **不要引入本方案未列出的依赖**（唯一例外见 §7.2 的说明——最终决定是连它也不引入）。
6. 每个阶段完成后：跑 `npm run typecheck` + 构建 + 该阶段的验收清单，并在 `.ai-memory/YYYYMMDD/daily.md` 追加一条记录（格式：动作 / 文件 / 决策（含根因）/ 验证 / 遗留）。

---

## 1. 环境事实（已实测，2026-12-09）

| 项 | 事实 |
| --- | --- |
| Node | **v26.14.0**，位于 `E:\nvm\installs\v26.14.0\node.exe`（nvm-windows）。**不在 PATH**，直接敲 `node` 会 command not found。Bash 里用 `export PATH="/e/nvm/installs/v26.14.0:$PATH"` |
| 内置 SQLite | `require('node:sqlite')` 可用，导出 `Database / DatabaseSync / Statement / StatementSync / Session / constants / backup` |
| FTS5 | 已实测：`CREATE VIRTUAL TABLE t USING fts5(body)` + `MATCH` 查询正常 |
| WAL | 已实测：`PRAGMA journal_mode=WAL` 正常 |
| 在线备份 | `backup` 导出可用（SQLite 官方在线备份 API）→ 快照直接生成独立 `.db` 文件 |
| 结论 | **不需要 better-sqlite3，不需要 node-gyp 编译，没有 ABI 风险** |
| git | 走本地代理 127.0.0.1:7897；代理没开时 push/pull 必然失败 |
| `.gitignore` | 忽略 `node_modules/ dist/ docs/ .vite/ .ai-memory/ .env* .vscode/`。**本方案文档在 `docs/` 下，不受版本控制**；若需入库需 `git add -f` 或调整 `.gitignore`（由用户决定） |
| 搜索工具 | 大范围搜索用 Grep 工具，**不要用 Bash 的 `grep`/`rg` 递归扫目录**（MSYS grep 曾崩溃并生成 stackdump 污染项目根目录） |

---

## 2. 已拍板的决策（全部定死）

| # | 决策 | 结论 | 理由 |
| --- | --- | --- | --- |
| D1 | 存储路线 | **本地 SQLite 文件 + Node 后端** | 数据落磁盘 `data/navhub.db`，不再受浏览器 5MB / 清缓存 / Safari ITP 7 天清理影响 |
| D2 | 参考蓝本 | Karakeep 为主 + linkding 为辅 | Karakeep 的 Drizzle schema 建模思路可借鉴（AGPL 只借思路）；linkding 是 MIT，实现细节可参考 |
| D3 | 改造节奏 | **先换底座（阶段 0），再补功能** | 阶段 0 完成时功能表现不变，随时可停在任意阶段 |
| D4 | 功能范围 | 四组全要：整理效率 / 数据质量 / 内容增强 / 首页与学习 | 见 §6 |
| D5 | 访问范围 | **局域网 / 自托管多设备** | 鉴权是硬要求；所有设备读写同一份数据库，**不存在同步冲突** |
| D6 | PWA | **保留 + 只读离线缓存** | 后端不可达时展示缓存数据并禁用写操作 |
| D7 | 词库 | **导入本地 SQLite**，随项目分发 | 离线可用是硬要求；必须遵守许可证并附 `THIRD_PARTY_LICENSES.md` |
| D8 | 主题系统 | **档位 1：内置 4–6 套风格 + 本地自定义 token，不做在线主题市场** | 在线下载 CSS/JS 有注入风险；先做安全的本地切换 |
| D9 | 拖拽排序 | **手写 HTML5 Drag & Drop，零新增依赖**；保留现有上移/下移按钮作为键盘/无障碍路径 | 保持项目「零新增依赖」传统 |
| D10 | 词库量级 | 英语 **1–3 万条**高频词；日语 **5 千–2 万条** | 先小后大，便于人工抽查 |
| D11 | 日语声调 | 首选 **Kanjium**（CC BY-SA 4.0）；导入前必须核实许可，核实不过则**降级为只显示假名读音**并明确告知用户 | 宁可缺，也不要来源不明的数据 |
| D12 | 后端监听 | 默认 `127.0.0.1`；仅当 `HOST=0.0.0.0` **且**已配置口令时才允许局域网访问 | 避免误把数据库暴露到局域网 |

---

## 3. 现状盘点（读代码确认的事实）

### 3.1 数据层

- 全部数据在 `localStorage`：`navhub.store.v1`（收藏+分类，结构版本 3）、`navhub.theme`、`navhub.words.mastered`、`navhub.store.v1.corrupt`，另有快照索引与快照负载键。
- 写入语义统一为 `commit`：**先写盘成功，再更新内存**；失败返回 `false`，内存不变。
- 访问计数延迟合并落盘（`VISIT_FLUSH_DEBOUNCE_MS = 2000`），避免每次点击全量序列化。
- 快照 = 全量 store 的 gzip + base64 字符串，配额预算驱动淘汰。
- 上限：软 `MAX_BOOKMARKS = 5000`、硬 `MAX_BOOKMARKS_HARD = 7000`，导入走容量校验。

### 3.2 换 DB 后必须删除的复杂度

| 模块 | 为什么存在 | 处置 |
| --- | --- | --- |
| `utils/storage.ts` 配额估算（UTF-16 计费、`usageRatio`、`canAfford`、`measureTotalChars`） | 5MB 上限 | **删除** |
| `utils/compress.ts`（gzip + 分块 base64 + FNV 校验） | 快照要压进 5MB | **删除** |
| `utils/snapshot.ts` 的预算淘汰、孤儿清理、压缩分支 | 快照与主数据抢配额 | **删除**，改用 SQLite 在线备份 |
| `constants.ts` 配额/预算常量（`STORAGE_QUOTA_CHARS`、`SNAPSHOT_BUDGET_RATIO`、`STORAGE_WARN_RATIO` 等） | 同上 | **删除** |
| 导入容量校验、条数软硬上限 | 防止写爆配额 | **删除** |
| 访问计数延迟落盘（`pendingVisitsRef` / `flushVisits` / `scheduleFlush`） | 避免每次全量序列化 | **删除**，改单行 `UPDATE` |
| `DataSafetyPanel` 占用进度条与预警分级 | 配额可见性 | **简化**为「库文件大小 + 最近备份时间 + 快照份数」 |
| 损坏数据抢救（`corrupt` 键链路） | JSON 整体解析可能失败 | **简化**为「导出原始库文件」入口 |

> ⚠️ 删除时注意：`utils/parse.ts` 的**宽容解析与字段兜底要保留**（那是前向兼容能力，不是配额产物）。`navhub-backup` 导出格式与往返不变量要保留。

### 3.3 已实现功能（改造中不得破坏）

两级分类、搜索（名称/描述/网址/分类/标签）、按访问次数排序、标星筛选、访问计数、favicon 自动获取与首字母降级、标签聚合页、排行榜、批量操作（移动分类/删除/标星）、书签 HTML 扫描+物化导入（含文件夹级选择、跳过原因报告）、合并/覆盖导入、导入预览、全量备份、快照与回滚、损坏数据抢救、数据安全面板、PWA（manifest + SW）、首次引导、首页「一页日常」四模块。

### 3.4 确认缺失的功能

失效链接检测、命令面板与快捷键体系、拖拽排序、收藏备注/摘录、稍后阅读收集箱、回收站/软删除、多条件组合筛选与全文检索、首页模块自定义、单词复习、访问统计、定时自动备份。

---

## 4. 目标架构

```
┌─────────────────────────────────────────────────────────────┐
│ 浏览器（React 18 + Vite 构建产物）                             │
│   ├─ components/（不变）                                       │
│   ├─ store/（commit 由同步改为 await 事务）                     │
│   ├─ api/（新增，唯一的后端调用入口；组件禁止直接 fetch）        │
│   └─ SW：缓存静态资源 + 收藏只读快照（离线降级）                │
└───────────────┬─────────────────────────────────────────────┘
                │ HTTP（开发期 Vite proxy，生产期同源）
┌───────────────▼─────────────────────────────────────────────┐
│ Node 后端 server/                                             │
│   ├─ node:http 路由（零新增依赖）                              │
│   ├─ 鉴权中间件（口令 → HttpOnly Cookie 会话）                 │
│   ├─ node:sqlite DatabaseSync                                  │
│   └─ 生产期静态托管 dist/                                      │
└───────────────┬─────────────────────────────────────────────┘
                │
   data/navhub.db（WAL） + data/backups/*.db + data/favicons/
```

### 4.1 目录结构

```
navhub/
├─ server/
│  ├─ index.mjs            # 入口：建库 → 迁移 → 启动 http
│  ├─ db.mjs               # DatabaseSync 封装、PRAGMA、事务助手
│  ├─ migrations/          # 001_init.sql ...（按序执行，记录在 _migrations 表）
│  ├─ routes/              # auth / bookmarks / categories / search / backup / snapshots / words / themes / favicon
│  ├─ auth.mjs             # scrypt 口令派生、会话、CSRF 头校验
│  └─ static.mjs           # 生产期托管 dist/
├─ src/
│  ├─ api/                 # 新增：client.ts + 各域模块 + offline.ts
│  └─ ...                  # 其余沿用现有结构
├─ scripts/import-dict.mjs # 词库导入（原始数据不进 git）
├─ data/                   # gitignored：navhub.db / backups/ / favicons/ / .auth
└─ THIRD_PARTY_LICENSES.md # 词库与语料的许可清单（必须随项目发布）
```

### 4.2 鉴权与安全（D5 / D12 硬要求）

- 首次启动：读 `NAVHUB_PASSWORD`；未设置则生成随机口令，打印到控制台并写入 `data/.auth`（仅本机可读）。
- `POST /api/auth/login` 用 `crypto.scrypt` 派生 + `crypto.timingSafeEqual` 比较；成功后下发 `HttpOnly; SameSite=Strict` 会话 Cookie。
- 除登录与静态资源外，所有 `/api/*` 要求会话；未登录返回 401，前端跳登录页。
- **CSRF**：前端所有写请求必须带 `X-NavHub-Request: 1` 头，服务端强制校验其存在（跨站表单无法伪造自定义头）。
- 登录失败限速（如 5 次/分钟）。
- 绑定 `0.0.0.0` 前必须已配置口令，否则启动即报错退出。
- 文档需说明：局域网 HTTP 下口令是明文传输，仅在可信网络使用；跨不可信网络请走 Tailscale/WireGuard 或自签 HTTPS。

### 4.3 PWA 与离线降级（D6）

- SW 继续缓存静态资源（沿用 `public/sw.js` 策略）。
- 每次成功 `GET /api/bootstrap` 后，把结果写进 IndexedDB 作为**只读缓存**（不是真相源）。
- 后端不可达时：顶部常驻「离线只读」横幅，读缓存，**所有写操作入口禁用**；恢复连接后自动刷新。
- SW **不缓存** `/api/*` 与 favicon（现有约定不变）。

---

## 5. 数据模型（完整 DDL 草案）

```sql
CREATE TABLE bookmarks (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  url             TEXT NOT NULL,
  url_norm        TEXT NOT NULL UNIQUE,   -- normalizeUrl 结果，沿用现有判重键
  description     TEXT NOT NULL DEFAULT '',
  notes           TEXT NOT NULL DEFAULT '',  -- 新增：备注/摘录
  category_id     TEXT NOT NULL REFERENCES categories(id),
  favorite        INTEGER NOT NULL DEFAULT 0,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  visits          INTEGER NOT NULL DEFAULT 0,
  last_visited_at INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER,                    -- 新增：回收站（软删除）
  inbox           INTEGER NOT NULL DEFAULT 0, -- 新增：稍后阅读收集箱
  link_status     INTEGER,                    -- 新增：失效检测（HTTP 状态码，NULL=未检测）
  link_checked_at INTEGER
);
CREATE INDEX idx_bm_category ON bookmarks(category_id);
CREATE INDEX idx_bm_deleted  ON bookmarks(deleted_at);
CREATE INDEX idx_bm_inbox    ON bookmarks(inbox);

CREATE TABLE categories (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  parent_id  TEXT REFERENCES categories(id)
);

-- 标签：从 JSON 数组改为多对多（Karakeep / linkding 同样建模）
CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE bookmark_tags (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  tag_id      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (bookmark_id, tag_id)
);

-- 全文检索
CREATE VIRTUAL TABLE bookmarks_fts USING fts5(
  name, description, notes, url,
  content='bookmarks', content_rowid='rowid'
);
-- 用 INSERT / UPDATE / DELETE 三个触发器同步

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- 词库与进度
CREATE TABLE words (
  id         INTEGER PRIMARY KEY,
  lang       TEXT NOT NULL,          -- 'en' | 'ja'
  word       TEXT NOT NULL,
  phonetic   TEXT,                   -- 英语 IPA；日语为假名读音
  accent     TEXT,                   -- 日语声调核（如 ①②），可为空
  pos        TEXT,
  meaning    TEXT NOT NULL,          -- 中文释义
  example    TEXT,
  example_zh TEXT,
  freq_rank  INTEGER,                -- 词频，用于按高频选词
  UNIQUE(lang, word)
);
CREATE TABLE word_progress (
  word_id          INTEGER PRIMARY KEY REFERENCES words(id),
  mastered         INTEGER NOT NULL DEFAULT 0,
  next_review_at   INTEGER,
  review_stage     INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at INTEGER
);

CREATE TABLE quotes (
  id INTEGER PRIMARY KEY, zh TEXT NOT NULL, en TEXT, source TEXT
);

CREATE TABLE favicon_cache (
  domain     TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  bytes      BLOB NOT NULL,
  fetched_at INTEGER NOT NULL,
  failed_at  INTEGER                -- 负缓存，避免反复重试失败站点
);

CREATE TABLE themes (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  builtin      INTEGER NOT NULL DEFAULT 0,
  tokens       TEXT NOT NULL,       -- JSON：设计 token
  installed_at INTEGER NOT NULL
);

CREATE TABLE snapshots (
  id             TEXT PRIMARY KEY,
  created_at     INTEGER NOT NULL,
  reason         TEXT NOT NULL,
  bookmark_count INTEGER NOT NULL,
  category_count INTEGER NOT NULL,
  file_path      TEXT NOT NULL,
  bytes          INTEGER NOT NULL
);

-- 访问统计（阶段 4 用）
CREATE TABLE visit_log (
  id          INTEGER PRIMARY KEY,
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  visited_at  INTEGER NOT NULL
);
CREATE INDEX idx_visit_time ON visit_log(visited_at);
```

### 5.1 快照的新形态

- 用 `node:sqlite` 的 `backup()` 在线备份成 `data/backups/<时间戳>-<原因>.db`，元信息写 `snapshots` 表。
- 保留策略回到简单的**份数上限（如 20 份）**，不再需要压缩与预算淘汰。
- 回滚：停写 → 用备份替换主库 → 重新打开连接。
- **JSON 导出（`navhub-backup` 格式）保持不变**，继续作为跨设备/跨版本的可移植格式。硬性不变量继续成立：**任何能导出的状态，导出后必须能原样导入成功**。

---

## 6. API 契约

统一约定：

- 请求/响应均为 JSON（favicon 除外）。错误统一 `{ error: { code, message } }`，HTTP 400 / 401 / 403 / 404 / 409 / 500。前端 toast 直接显示 `message`。
- 所有写请求必须带 `X-NavHub-Request: 1`。
- 时间一律 epoch ms（`number`），与现有 `createdAt` / `lastVisitedAt` 一致。
- 判重键唯一：`normalizeUrl(url)` 的完整结果。**不用 id、不按域名合并**。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/login` | `{password}` → 200 + Set-Cookie；失败 401 |
| POST | `/api/auth/logout` | → 204 |
| GET | `/api/auth/session` | → `{authenticated}` |
| GET | `/api/bootstrap` | 一次性拉全量：`{categories, bookmarks, settings, meta}`（个人库几千条，无需分页） |
| POST | `/api/migrate` | `{store, theme, words, onboardingSeen}` → `{migrated:{bookmarks,categories}}`。**仅在库为空时接受** |
| POST | `/api/bookmarks` | 新增 → `{bookmark}` |
| PATCH | `/api/bookmarks/:id` | 编辑 → `{bookmark}` |
| DELETE | `/api/bookmarks/:id` | 软删除进回收站 → 204 |
| POST | `/api/bookmarks/:id/restore` | 回收站还原 → `{bookmark}` |
| DELETE | `/api/bookmarks/:id/purge` | 彻底删除 → 204 |
| POST | `/api/bookmarks/:id/visit` | 访问计数 +1 → `{visits,lastVisitedAt}` |
| POST | `/api/bookmarks/bulk` | `{ids, action:'move'\|'delete'\|'favorite'\|'tag'\|'restore', payload}` → `{affected}` |
| POST | `/api/categories` | `{name,parentId}` → `{category}` |
| PATCH | `/api/categories/:id` | `{name}` → `{category}` |
| DELETE | `/api/categories/:id` | 其下收藏移入「未分类」→ `{movedBookmarks}` |
| GET | `/api/search` | `?q=&category=&tags=&favorite=&status=&inbox=&trash=&limit=&offset=` → `{items,total}`（走 FTS5） |
| GET | `/api/tags` | → `{tags:[{name,count}]}` |
| GET | `/api/backup/export` | → `navhub-backup` JSON |
| POST | `/api/backup/import` | `{backup, mode:'merge'\|'replace'}` → `{report}` |
| POST | `/api/import/scan` | 书签 HTML 扫描（**沿用现有前端 `importScan.ts`**，产物提交后端） |
| POST | `/api/import/materialize` | `{scanResult, mode, folders}` → `{report}`（沿用现有 `importMaterialize.ts` 的规则） |
| GET | `/api/snapshots` | → `{items:[{id,createdAt,reason,bookmarkCount,categoryCount,bytes}]}` |
| POST | `/api/snapshots` | `{reason}` → `{snapshot}` |
| POST | `/api/snapshots/:id/rollback` | → `{ok}` |
| DELETE | `/api/snapshots/:id` | → 204 |
| GET | `/api/words/daily` | `?lang=en\|ja&date=YYYY-MM-DD` → `{word}` |
| POST | `/api/words/:id/progress` | `{mastered?}` → `{progress}` |
| GET | `/api/words/review` | `?lang=` → `{items}` |
| GET | `/api/quotes/daily` | `?date=` → `{quote}` |
| POST | `/api/links/check` | `{ids}` → `{results:[{id,status,checkedAt}]}` |
| GET | `/api/themes` | → `{items}` |
| POST | `/api/themes` | `{id,name,tokens}`（仅本地自定义/导入，**不接受远程 URL**）→ `{theme}` |
| DELETE | `/api/themes/:id` | → 204（内置主题不可删） |
| GET | `/api/favicon` | `?domain=` → `image/*` 或 404 |

### 6.1 前端改造要点

- 新增 `src/api/client.ts`：统一 `fetch` 封装、错误转换、401 处理、CSRF 头注入。**组件禁止直接 `fetch`**。
- `src/store/useBookmarks.ts` / `useTheme.ts` / `useMasteredWords.ts` 的 `commit` 改为 `async`：先 `await` 后端事务成功，再 `setState`；失败时**内存状态保持不变**并提示。保持原有「先落盘后更新内存」语义，只是落盘对象从 localStorage 换成服务端事务。
- 删除 `flushVisits` / `pendingVisitsRef` / `scheduleFlush`：访问计数直接 `POST /api/bookmarks/:id/visit`（单行 UPDATE 很便宜）。
- 保留 `parse.ts` 的宽容解析与字段兜底；删除其中与配额/条数上限相关的分支。

---

## 7. 分阶段任务

### 阶段 0 · 换底座（功能表现不变，可独立交付）

| 任务 | 内容 |
| --- | --- |
| T0-1 | 建 `server/`：`node:http` + `node:sqlite`；`data/` 目录；WAL；迁移脚本（建表 + FTS 触发器） |
| T0-2 | 实现 §6 的 REST API（收藏/分类/标签/设置 CRUD、批量、访问计数、导入导出、快照） |
| T0-3 | 鉴权 + CSRF 防护；生产期托管 `dist/`；开发期 Vite proxy |
| T0-4 | 前端 `src/api/`；三个 store 改异步 commit |
| T0-5 | **一次性迁移**：库为空且 `localStorage` 有 `navhub.store.v1` 时，`POST /api/migrate`；**保留原 localStorage 不删**（回滚兜底），设置页显示「已迁移」标记 |
| T0-6 | 快照改用 SQLite 在线备份；`DataSafetyPanel` 改为库文件大小 + 最近备份 + 快照份数 |
| T0-7 | 删除 §3.2 全部配额/压缩/淘汰/上限相关代码与常量 |
| T0-8 | PWA 只读离线缓存（§4.3） |

**验收**：

1. 迁移前后用导出 JSON 逐字段比对：收藏、分类、标签、标星、访问计数、主题、单词进度**全部相等**。
2. 新增/编辑/删除/批量/排序/导入导出/快照回滚与改造前行为一致。
3. 断网时出现「离线只读」横幅，写入口禁用；恢复后数据刷新。
4. 局域网另一台设备登录后看到同一份数据。
5. 未登录访问 `/api/*` 一律 401；缺 `X-NavHub-Request` 头的写请求被拒。
6. `npm run typecheck` 与构建通过；`data/navhub.db` 可用 DB Browser for SQLite 正常打开。

**回滚**：删除 `server/`，前端 API 层改回 localStorage 实现；原 localStorage 数据仍在，无数据损失。

---

### 阶段 1 · 整理效率

| 功能 | 实现要点 |
| --- | --- |
| 命令面板 | 复用现有 `/` 与 `Ctrl/Cmd+K`；命令项 = 页面跳转 + 主题切换 + 新增收藏 + 导入导出 + 搜索收藏；键盘上下选择、`Enter` 执行、`Esc` 关闭；`?` 呼出快捷键速查；不得与浏览器原生快捷键冲突；现有 `/` 与 `Esc` 行为不得退化 |
| 拖拽排序 | **手写 HTML5 DnD**（D9，零依赖）；拖拽结束发一次批量 `sort_order` 更新（单事务）；**保留现有上移/下移按钮**作为键盘与无障碍路径 |
| 全文检索 + 组合筛选 | 走 `bookmarks_fts`；筛选维度：分类 × 标签 × 标星 × 链接状态 × 回收站 × 收集箱；后端分页 |

**验收**：命令面板全流程可用键盘完成；拖拽后刷新页面顺序保持；`/`、`Esc`、`Ctrl/Cmd+K` 无退化；FTS 搜索「备注里的词」能命中（阶段 3 后补充验证）。

---

### 阶段 2 · 数据质量

| 功能 | 实现要点 |
| --- | --- |
| 失效链接检测 | **后端**发真实 `HEAD`（失败降级 `GET`），记录状态码与检测时间；并发上限 8、单站超时 5s；**手动触发**为主，可选定时；结果标记为「疑似失效」并区分「超时/证书错误」，**文案不得断言「已失效」**；提供批量移除入口，操作前自动存快照 |
| 回收站 | `deleted_at` 软删除；探索页新增「回收站」筛选；支持还原与彻底删除；启动时清理超过 30 天的记录 |

**验收**：手动触发后状态码正确落库；探测不卡界面（并发受限）；误判项可一键标记为正常；删除→还原后数据逐字段一致。

---

### 阶段 3 · 内容增强

| 功能 | 实现要点 |
| --- | --- |
| 备注/摘录 | `notes` 字段，进 FTS5；卡片与表单增加备注展示/编辑 |
| 稍后阅读收集箱 | `inbox` 标记；顶栏或首页入口「收集箱 (N)」；一键归档到分类 |

**验收**：备注内容能被全文检索命中；收集箱条目在探索页不出现在正常列表里，归档后消失且分类正确。

---

### 阶段 4 · 首页与学习

| 功能 | 实现要点 |
| --- | --- |
| 首页模块自定义 | 模块开关 + 顺序调整，配置存 `settings`；**至少保留一个模块**；隐藏模块不丢数据 |
| 单词复习 | `word_progress.next_review_at` + 简单间隔重复（如 1/3/7/15/30 天）；首页显示「今日待复习 N」 |
| 访问统计 | 新增 `visit_log` 表；展示近 30 天趋势、分类分布、Top 收藏 |

**验收**：模块隐藏后其数据仍在、重新打开即恢复；复习进度落库后跨设备一致；统计数字与 `visits` 汇总一致。

---

### 阶段 5 · 词库与语料扩充（D7 / D10 / D11）

现状：英语单词 **48 个**、每日一句 **40 条**、此刻语料 6 时段 × 3 条，全部硬编码在 `src/data/`。

#### 7.5.1 已核实的数据源事实（2026-12-09 实测）

| 数据源 | 已核实事实 | 结论 |
| --- | --- | --- |
| **JMdict**（EDRDG） | 已下载实测：**219,482 条词条**，但 `xml:lang="chi"` 释义**只有 294 条**（`zho` 为 0）。主文件 `<example>` 仅 1 个；例句在独立文件 `JMdict_e_examp.gz`，实测 **36,014 条例句**，但只有日语+英语（来源 Tatoeba）。许可为 EDRDG 自有条款 | ❌ **不能作为中文释义来源**；可用于日语句形/读音/英释 |
| **Kanjium**（`mifunetoshiro/kanjium`） | README 明示 **CC BY-SA 4.0**；含声调标记；`data/kanjidb.sqlite`（37.5 MB）；底层数据来自 EDRDG（EDICT/KANJIDIC）+ Tatoeba 例句 | ✅ **日语声调首选**；必须署名 + 衍生数据同许可 |
| **UniDic**（NINJAL） | 下载页标注 `GPL v2.0 / LGPL v2.1 / 修正BSD`；FAQ 另提到站点上存在 `CC BY-NC-SA` 口径 | ⚠️ 许可依文件/版本而异，**CC BY-NC-SA 禁止商用** → 除非逐文件核实通过，否则**不用** |
| **ECDICT**（`skywind3000/ECDICT`） | **许可证已核实为 MIT**（GitHub API `license.spdx_id = MIT` + LICENSE 原文，8,748★，最近推送 2026-11-02）。下载可用：`ecdict.csv` 66 MB、`ecdict-sqlite-28.zip` 216 MB（HEAD 200）。含音标、中文释义、词频 | ✅ **英语词库首选**；MIT 要求在副本中保留版权声明 → 写进 `THIRD_PARTY_LICENSES.md` |
| **Open English WordNet** | 调研确认为 **CC BY 4.0** | ✅ 英语备选，需署名 |
| **Tatoeba** | 条款已核实：句子默认 **CC BY 2.0 FR**（要求署名）。导出：`sentences.tar.bz2` 210 MB、`links.tar.bz2` 144 MB、`sentences.csv` 728 MB；支持按语言对自定义导出 | ✅ 例句来源，需署名 |
| **Free Dictionary API** | 代码仓库 `meetDeveloper/freeDictionaryAPI` 为 GPL-3.0；数据来自 Wiktionary（CC BY-SA 4.0）；**在线 API** | ❌ 违反离线可用硬要求 |
| **kajweb/dict** | 无许可证、疑似抓取 | ❌ 不用 |
| **inakaegg/zh-ja-dict** | LLM 生成、NOASSERTION、0 star | ❌ 不可靠 |
| **日语→中文释义** | **未找到可靠的开放数据集** | ⚠️ 见 7.5.3 决策树 |

#### 7.5.2 导入前必须完成的核实（执行 Agent 必做）

1. ~~ECDICT 许可证~~ → **已核实为 MIT**（2026-12-09，GitHub API + LICENSE 原文）。导入时把版权声明原文写入 `THIRD_PARTY_LICENSES.md`。
2. **Kanjium 许可证**：确认 `data/kanjidb.sqlite` 属于 CC BY-SA 4.0 覆盖范围；记录署名文本。
3. **JMdict（若使用）**：读 `http://www.edrdg.org/edrdg/licence.html` 原文，逐条确认署名与再分发条件。
4. 任何一项核实不过 → 该数据源不进方案，走降级路径。

> 英语词库的许可风险已排除：ECDICT（MIT）可直接用；仅在导入后发现内容层面问题时，才回退到 OEWN（CC BY 4.0）。

#### 7.5.3 日语中文释义缺失的决策树

日语没有可靠的开源「日中词典」。按顺序尝试，**命中即停**：

1. **首选**：以 Kanjium/JMdict 提供词形、假名读音、声调；**中文释义由人工维护的精选词表提供**（先做 3,000–5,000 个常用词，参照现有英语词库的选词标准）。这是唯一既合法又可控的路径。
2. **次选**：使用 JMdict 英释 + 界面中文标注「英释」，不硬造中文释义。
3. **禁止**：用来源不明的抓取数据；用无许可证仓库；对英释做机器翻译后当作原创释义（那是衍生作品，需同许可，且质量不可控）。

**验收**：`SELECT COUNT(*) FROM words WHERE lang='en'` 与 `lang='ja'` 达到 D10 量级；人工抽查 20 条的音标/读音/声调/释义正确；`THIRD_PARTY_LICENSES.md` 齐全且与实际导入的数据源一一对应。

---

### 阶段 6 · 多风格主题系统（D8）

#### 7.6.1 背景事实

`https://csdjk.github.io/`（「UI 风格图鉴 / THE INTERFACE ATLAS」）实测是**风格知识库**：收录 79 种风格的设计原理、适用边界、实现建议与示例，提供「复制提示词」。**没有** CSS/JS 下载、npm 包、安装命令、组件市场或 API。所以「在线下载安装 UI 组件后无缝切换」目前**两边都不支持**，本方案也不做在线市场。

#### 7.6.2 实现要点（档位 1）

1. **参数化现有组件类**：把 `stamp-card` / `stamp-btn-*` 从固定的「2px 描边 + 硬投影」改为 CSS 变量驱动：`--border-w`、`--radius`、`--shadow-x`、`--shadow-y`、`--shadow-blur`、`--font-display` 等。现有新粗野主义作为其中一套取值，**视觉不得变化**。
2. **切换方式**：`<html data-theme="xxx">` + 注入该主题的 CSS 变量集。因为只改变量，**无需刷新页面即可无缝切换**。
3. **存储**：`themes` 表（内置主题 `builtin=1`）+ `settings.themeId` 记录当前主题。
4. **首批内置风格**（从该图鉴的 79 种中挑选 token 层可覆盖的）：新粗野主义（现有）、极简瑞士风、OLED 纯黑、便当盒网格、玻璃拟态、电子墨水与纸。
5. **本地自定义**：设置页提供 token 调色板（改色/圆角/投影/字体），保存为自定义主题；可导出/导入主题 JSON 文件（**仅本地文件，不接受远程 URL**）。

#### 7.6.3 诚实的覆盖边界

- **token 换肤能覆盖**：配色、圆角、阴影、描边、字体、间距密度。
- **覆盖不了**：结构性风格——3D 超写实、视差叙事、空间叠层、语音优先、动效驱动、零界面等。这些需要改组件结构与交互，属于重写而非换肤。**不要承诺做不到的风格。**

**验收**：切换主题不刷新页面、不闪烁；切回新粗野主义后与改造前逐像素一致（至少截图比对首页与探索页）；自定义主题导出再导入后等效。

---

## 8. favicon 加载慢

**根因（已读代码）**：`src/utils/favicon.ts` 让浏览器直连 `https://www.google.com/s2/favicons` 与 `https://icon.horse/icon/`，国内网络经常既慢又挂起；现有 4 秒超时降级（`FAVICON_TIMEOUT_MS`）+ 首字母色块兜底。

**改法**：

1. 前端改请求 `/api/favicon?domain=xxx`。
2. 后端依次尝试：站点 `/favicon.ico` → `/apple-touch-icon.png` → 站点 manifest 图标 → 兜底第三方服务；抓到写 `favicon_cache`（含负缓存 `failed_at`）。
3. 命中缓存直接返回二进制，**第二次起永久本地秒开**；前端保留首字母色块兜底。
4. 约束：超时上限、响应大小上限（256KB）、重定向次数上限；**只在用户已收藏该域名时才抓取**。

**验收**：清空缓存后首次加载有超时兜底；二次加载走本地缓存且明显更快（用 `performance.now()` 实测对比改造前）。

---

## 9. 编码约定（沿用现有风格）

- 注释写**「为什么」**而不是「做了什么」；组件带中文 JSDoc 说明布局约束的来由。
- 时间一律 epoch ms；id 继续用 `createId(prefix)`；判重一律用 `normalizeUrl` 完整结果。
- 分类名比较大小写不敏感 + trim（复用 `isSameName` 语义）。
- 不引入状态管理库；继续 hooks + props。
- 弹窗复用现有 `Modal` / `ConfirmDialog`（已有弹窗栈、焦点陷阱、背景 inert），不重写。
- UI 沿用印章风 token；**不要引入别的视觉语言**（主题系统是例外，但它是同一套变量体系）。
- 后端数据访问集中在一个模块内（`server/db.mjs`），便于将来替换 SQLite 驱动。

---

## 10. 明确不做

| 项 | 原因 |
| --- | --- |
| 账号体系 / 多用户 | 单人自托管，单口令足够 |
| 云同步 | D5 已是自托管单库，多设备读同一份数据，无需同步与冲突解决 |
| 网页存档 / 截图 | 需对象存储与抓取管线，成本远超收益 |
| 浏览器扩展 | 独立交付物与审核流程；书签 HTML 导入已覆盖迁移需求 |
| 语义搜索 / AI 打标签 | 需向量库与模型 |
| 词库联网 API | 离线可用是硬要求 |
| 在线主题市场 | CSS/JS 注入风险（D8 定为档位 1） |
| `@dnd-kit` 等拖拽库 | D9 定为手写 DnD |

---

## 11. 风险与回滚

| # | 风险 | 影响 | 缓解 |
| --- | --- | --- | --- |
| R1 | store 由同步 commit 改异步后出现「点了没反应」窗口 | 中 | 统一「await 成功再 setState」，失败 toast；高频操作可乐观更新 + 失败回滚 |
| R2 | 局域网暴露后被未授权访问 | **高** | 鉴权为硬要求；未配口令不允许绑定 `0.0.0.0`；登录限速 |
| R3 | 局域网 HTTP 下口令明文传输 | 中 | 文档明示只在可信网络使用；建议 Tailscale/WireGuard 或自签 HTTPS |
| R4 | 迁移后数据不一致 | 高 | 迁移前后导出 JSON 逐字段比对；保留原 localStorage；提供「回退到 localStorage」开关 |
| R5 | 词库许可证踩坑（尤其 JMdict / UniDic / Kanjium） | **高** | 导入前逐个核实许可原文（§7.5.2）；核实不过就走降级；`THIRD_PARTY_LICENSES.md` 随项目发布。英语侧 ECDICT 已核实为 MIT，风险已排除 |
| R6 | 日语中文释义无合法数据源 | 中 | 走 §7.5.3 决策树；宁可人工精选小词库，也不要来源不明的数据 |
| R7 | `node:sqlite` API 未来变动 | 低 | 数据访问集中在一个模块；README 注明 Node 版本要求 |
| R8 | 改造范围过大 | 中 | 阶段 0 可独立交付；每阶段单独提交，可停在任意阶段 |
| R9 | 误删旧文档里的有效结论 | 低 | 旧文档前提作废，但 `parse.ts` 宽容解析、`commit` 语义、往返不变量等**非配额产物必须保留** |

---

## 附录 A · 参考项目实测（2026-12-09，GitHub API）

| 项目 | Stars | 许可证 | 技术 | 借鉴点 |
| --- | --- | --- | --- | --- |
| karakeep-app/karakeep | 31,138 | AGPL-3.0 | TypeScript，Drizzle（`packages/db/drizzle/*.sql`） | 数据模型（列表/标签多对多、搜索、批量、规则）、功能清单。**只借思路，不抄代码** |
| linkwarden/linkwarden | 20,648 | AGPL-3.0 | TypeScript，Prisma（`packages/prisma/migrations`） | 存档/截图（本项目不做） |
| sissbruecker/linkding | 11,502 | **MIT** | Python，Django + SQLite | 书签+标签+集合的极简模型、失效链接检测思路。**可参考实现** |
| shaarli/Shaarli | 3,927 | 非标准（NOASSERTION） | PHP | 单文件自托管的极简形态 |

## 附录 B · 决策来源（已与用户确认）

- 存储路线：四选一（IndexedDB / SQLite+后端 / 浏览器内 SQLite / 桌面壳）→ 选 **SQLite + Node 后端**
- 参考蓝本：选 **Karakeep 为主 + linkding 为辅**
- 节奏：选 **先换底座再补功能**
- 功能范围：四组**全选**
- 访问范围 / PWA / 词库引入方式：分别选 **局域网自托管** / **保留 PWA + 只读离线缓存** / **导入本地 SQLite**
- 用户追加需求：英语词库扩充、新增日语单词学习（含读音/声调）、每日一句语料扩充、favicon 加载慢、多风格主题切换
- 本文档新增决策（由我补齐并写入）：D8 主题档位 1、D9 手写 DnD、D10 词库量级、D11 日语声调选型与降级、D12 监听地址

*文档结束 · 拾页 NavHub · 改造方案定稿*
