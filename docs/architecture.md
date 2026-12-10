# 拾页 NavHub · 架构说明

本文介绍这个项目**现在**是怎么搭的：技术栈、分层、数据模型、几个关键机制、怎么跑起来。
还没做的部分见 [roadmap.md](roadmap.md)。

---

## 1. 一句话

一个自己部署的书签导航站：**收藏数据存在你自己机器上的 SQLite 文件里**，
任何能访问到这个端口的人都能浏览（读公开），但只有管理员能改数据。

```
浏览器（React 18 + Vite + Tailwind）
   │  读：公开 —— 浏览、搜索、统计、导出，全都能用
   │  写：需要管理员会话 —— 口令 / Ed25519 私钥 / 恢复码
   ▼
Node 内置 node:http（零第三方依赖）
   ├─ node:sqlite  ← 收藏、分类、标签、设置、词库进度、访问日志
   ├─ FTS5 全文检索（trigram 分词）
   ├─ 快照：1 份全量基座 + 每份快照一份增量
   └─ 管理员公钥库（私钥永远在用户自己手里）
```

---

## 2. 技术栈

| 层 | 选型 | 为什么 |
| --- | --- | --- |
| 构建 | Vite 6 | 快，产物带内容 hash（SW 缓存友好） |
| 框架 | React 18 + TypeScript（strict） | — |
| 样式 | Tailwind 3 + CSS 变量 | 深色模式靠 `.dark` 类切变量；印章风 token 全在 `index.css` |
| 图标 | lucide-react | — |
| 后端 | **Node 内置 `node:http`** | 零框架 |
| 数据库 | **Node 内置 `node:sqlite`** | 零驱动、零编译、零 ABI 风险 |
| 鉴权 | Node 内置 `node:crypto`（scrypt + Ed25519） | 零依赖 |

> **零新增第三方依赖**是项目的一条硬规矩（`package.json` 的 `dependencies` 只有 React 与 lucide）。
> 所有轮子都用 Node 内置模块自己搓：SQLite 封装、事务、快照 diff、HTTP 路由、favicon 抓取。

---

## 3. 目录分层

```
navhub/
├─ server/          后端（Node ESM，零依赖）
│  ├─ index.mjs       入口：建库 → 跑迁移 → 解析口令 → 开 HTTP
│  ├─ db.mjs          DatabaseSync 封装、PRAGMA、事务助手
│  ├─ store.mjs       数据访问层：所有 SQL 都在这里
│  ├─ routes.mjs      REST 路由 + 权限标记
│  ├─ auth.mjs        scrypt 口令、会话、CSRF 校验、登录限速
│  ├─ admin-keys.mjs  Ed25519 公钥库、挑战-签名协议、恢复码
│  ├─ snapshots.mjs   快照：增量存储（共享基座 + 独立增量）
│  ├─ bookmarks-html.mjs  导出浏览器书签（Netscape 格式）
│  ├─ links.mjs       失效链接检测（服务端发 HEAD）
│  ├─ favicon.mjs     favicon 抓取 + 缓存（含负缓存）
│  ├─ static.mjs      生产期托管 dist/
│  └─ migrations/     001_init.sql / 002_snapshot_incremental.sql
├─ shared/          前后端共用的纯逻辑
│  ├─ constants.mjs   结构版本、兜底分类 id、标签与 URL 上限、快照额度
│  └─ url.mjs         网址规范化（判重键 url_norm 的唯一来源）
├─ src/             前端
│  ├─ api/            后端调用入口（组件禁止直接 fetch）
│  ├─ store/          本地状态（写操作走 await 后端事务）
│  ├─ components/     页面与组件
│  ├─ data/           本地静态数据（示例收藏、语料、日历）
│  ├─ router/         URL 驱动的轻量路由
│  └─ utils/          纯函数工具
├─ scripts/
│  ├─ api-smoke.mjs   后端接口冒烟测试（104 项）
│  └─ admin-keygen.mjs  生成管理员密钥对 + 恢复码
└─ data/             运行期数据（gitignored）
   ├─ navhub.db         SQLite 主库
   ├─ .auth             管理员口令与 scrypt 派生值
   ├─ admin-keys.json   管理员**公钥**列表 + 恢复码哈希
   └─ backups/          快照（基座 + 增量，gzip JSON）
```

**两条边界规则**（改动时别越界）：

- **所有 SQL 收在 `server/store.mjs`**。路由层只处理 HTTP 语义（参数、状态码、错误消息），
  不写 SQL。换数据库驱动时只需要动这一个文件。
- **组件里禁止直接 `fetch`**。所有后端调用走 `src/api/client.ts`：它统一注入 CSRF 头、
  统一分类错误（`ApiError` / `AdminRequiredError` / `OfflineError`）、统一处理离线。

---

## 4. 数据模型

SQLite 单文件，WAL 模式，外键约束**显式打开**（SQLite 默认关闭，脏数据会被默认接受）。

| 表 | 装什么 | 要点 |
| --- | --- | --- |
| `bookmarks` | 收藏 | `url_norm` 用**部分唯一索引**（`WHERE deleted_at IS NULL`）——被删掉的收藏仍占着行，表级 UNIQUE 会让「删了再加同一个网址」失败 |
| `categories` | 两级分类 | `parent_id` 指向父分类；删分类时其下收藏移入兜底分类「未分类」 |
| `tags` / `bookmark_tags` | 标签与关联 | `tags.name` 用 `COLLATE NOCASE` 唯一，标签去重大小写不敏感 |
| `bookmarks_fts` | FTS5 全文索引 | 外部内容表 + 触发器同步，见 §6 |
| `settings` | 主题、单词进度、首页模块等 | key/value |
| `sessions` | 登录会话 | 落库而非内存：服务重启不该把人踢回登录页 |
| `snapshots` | 快照元信息 | `kind`（base / delta / full-db）、`chain`（manual / auto）、`base_id` |
| `visit_log` / `favicon_cache` | 访问记录、图标缓存 | 缓存类，可随时清 |

**手动顺序是全局一条序列**，不是每个分类一条。改这个会在多处受影响（拖拽排序、
导入物化、回滚），动手前先读 `server/store.mjs` 里的 `reindexAll`。

---

## 5. 访问模型：读公开，写要超管

整个应用只有**一个**超级管理员账号。

### 路由级权限

`server/routes.mjs` 的 `router.add(method, path, handler, { auth })`：

- **GET / HEAD 默认 `public`**
- **其余方法默认 `admin`**
- 只有显式标注才覆盖

用「默认 admin」而不是「public + 白名单」是有意的：新增接口时**忘了加白名单**，
后果是某个写接口对游客敞开（安全漏洞）；而忘了标 admin，最坏情况只是功能不可用。

显式标注只有四处：

| 路由 | auth | 理由 |
| --- | --- | --- |
| `POST /api/auth/login` | public | 它就是进管理的入口，自己拦自己管理员就永远登不进来 |
| `POST /api/auth/logout` | public | 没有会话时退出是无害的空操作 |
| `POST /api/auth/challenge` / `verify` / `recover` | public | 密钥登录的握手环节 |
| `GET /api/export/raw` | **admin** | 它导出的 .db 里含 `sessions` 表 = 管理员会话凭证 |

### 请求分发的顺序

```
匹配路由 → 鉴权 → CSRF → 处理器
```

鉴权放在路由匹配**之后**：读是公开的，必须先匹配出这条路由才知道它要不要管理员。
鉴权失败返回 `401 + code: 'admin-required'`，前端据此弹登录框而不是弹错误 toast。

CSRF 用自定义头 `X-NavHub-Request: 1`：跨站表单**无法**设置自定义头，
所以「能带上这个头的请求」必然来自本应用自己的页面。

### 前端闸门

`src/store/useAdmin.tsx` 提供 `requireAdmin()`，App 层用一个泛型 `guard(action)` 包住所有写回调。
**闸门在交互层而不是 store 层** —— store 是数据层，它不知道界面上有没有登录框可弹。
游客点了写按钮 → 就地弹登录框 → 登录成功后那个操作**直接继续执行**，不用再点一次。

三处有意例外：

| 操作 | 游客态行为 | 理由 |
| --- | --- | --- |
| 点开收藏链接 | 照常打开新标签页 | 浏览是核心体验，不能被登录拦住 |
| 记录访问次数 | 不记，也不提示 | 访问计数是统计噪声，游客的浏览不该污染管理员的统计 |
| 切换主题 / 单词进度 | 只落本地，不写服务端 | 这两个是「本机偏好」，不该去动服务端的共享设置 |

---

## 6. 全文检索

`bookmarks_fts` 用 FTS5，**分词器必须是 `trigram`**：

```sql
CREATE VIRTUAL TABLE bookmarks_fts USING fts5(
  name, description, notes, url,
  content='bookmarks', content_rowid='rowid',
  tokenize='trigram'
);
```

默认的 `unicode61` 会把一整串汉字当成**一个词** —— 搜「机器学习」匹配不到「机器学习很有趣」，
中文场景下基本不可用。trigram 按三字符切块，等价于子串匹配。

代价：少于 3 个字符的查询 FTS 匹配不到，搜索接口对这类查询改用 LIKE 兜底。

索引靠触发器同步，且**只在这四个列被写时同步**（`name`/`description`/`notes`/`url`）：
`sort_order` / `visits` 之类改了不该重建词条，否则每次重排序都要把整库索引重写一遍。

---

## 7. 快照：共享基座 + 独立增量

快照不是「每次存一份完整的 .db 副本」，而是**增量**。

```
data/backups/
  snap_base.json.gz          ← 全量基座（界面不显示）
  snap_<id>.json.gz          ← 每份快照一份增量
```

- 每个快照 = 相对基座的增量，**互相独立**：`恢复(快照 i) = 基座 + 增量 i`。
- 手动链 2 份、自动链 1 份，**额度分开算** —— 自动备份（导入/批量删除前存的）
  不会把用户手动存的那份挤掉。
- 增量总和超过基座时**重新锚定**：基座换成最老那份保留快照的状态，其余增量重算。
  顺序要紧：先在内存里把所有状态重建出来，再动文件 —— 基座一被覆盖，旧增量就再也算不出来。

为什么不用「线性链」（快照 2 = 相对 1 的差量）：链是线性的，**只有最老那节能直接丢**
（中间那节删不得），所以「自动备份优先被淘汰」在链式模型里根本做不到。

> ⚠️ **快照挡不住磁盘级故障**：快照文件与主库在同一个 `data/` 目录下，一起丢。
> 真正能救数据的是「导出到别的磁盘」。

---

## 8. 管理员凭证：三种登录方式

| 方式 | 怎么用 | 特点 |
| --- | --- | --- |
| **口令** | 服务端启动时打印在控制台 | 一直可用，直到你自己删 `data/.auth` |
| **私钥** | `npm run admin:keygen` 生成 `.pem`，在登录框里导入 | Ed25519 签名，**私钥从不过网** |
| **恢复码** | 生成私钥时打印的那串十六进制 | 私钥丢了时换一把新密钥 |

### 密钥登录的协议

```
POST /api/auth/challenge   → { challengeId, nonce }     nonce = 32 随机字节，用掉即废
浏览器 WebCrypto 本地签名                                64 字节 Ed25519 签名
POST /api/auth/verify      → 验签通过 → 建会话 → Set-Cookie
```

网络上**只出现签名**。明文 HTTP 下也只能截到 64 字节签名，拿它没法登录第二次
（nonce 一次性 + 2 分钟过期）。验签不可爆破，所以口令那套「同一 IP 每分钟 5 次」的
限速对密钥登录不适用。

服务端 `data/admin-keys.json` **只存公钥**。这是相对口令方案最实在的改善：
旧的 `data/.auth` 里存的是**明文口令**，磁盘被读到就等于管理员权限泄露。

### 切换顺序

```bash
npm run admin:keygen     # 生成密钥对 + 恢复码（私钥只打印一次）
# 在浏览器里试登录一次，确认能用
rm data/.auth            # 口令就此退场
```

**别先删 `data/.auth`** —— 那样一旦密钥流程有问题，你就两头都进不去了。

多设备 = 每台设备生成一对，服务端就有几把公钥；哪台不用了单独吊销那把。

---

## 9. 前端状态与持久化

- **先落盘后更新内存**：写操作 `await` 后端事务成功，才更新界面状态。
  这样界面永远与数据库一致，不会出现「提示成功但刷新后数据消失」。
- 后端是唯一真相源，前端保留一份内存镜像，只用于渲染时的排序/筛选计算。
- 组件里禁止直接 `fetch`（见 §3）。

---

## 10. 跑起来

```bash
npm install
npm run dev:server    # 终端 1：后端（默认 http://127.0.0.1:8787）
npm run dev           # 终端 2：前端（http://127.0.0.1:5173，/api 已代理到后端）
npm run build         # 类型检查 + 生产构建，产物在 dist/
npm run start         # 生产模式：后端同时托管 dist/，只需一个进程
```

### 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址。设为 `0.0.0.0` 时**必须**同时设置 `NAVHUB_PASSWORD` |
| `PORT` | `8787` | 监听端口 |
| `NAVHUB_PASSWORD` | 自动生成 | 管理员口令 |
| `NAVHUB_DATA_DIR` | `./data` | 数据目录（数据库、快照、口令文件、公钥库） |
| `NAVHUB_COOKIE_SECURE` | 关 | 设为 `1` 时给会话 Cookie 加 `Secure`（HTTPS 下用） |

绑定 `0.0.0.0` 必须显式给口令的理由：**读本来就是敞开的**，这条规则保护的是管理员权限 ——
自动生成的口令只打印一次，错过之后就没人能改数据了。
（真忘了可以删 `data/.auth` 重启，会重新生成一把新的。）

### 局域网与公网

局域网 HTTP 下口令是**明文传输**的，只请在可信网络里用；
跨不可信网络请走 Tailscale / WireGuard，或自签 HTTPS。

收藏内容对**能访问到这个端口的每个人**都是公开的（读不设防是这个模型的目的）。
要放到公网，请自己加 HTTPS 反向代理、限流与访问控制。

### 备份

- **数据安全面板**里可以导出两种格式：完整备份（JSON，NavHub 无损）与浏览器书签（HTML，
  可直接导入 Chrome / Edge / Firefox / Safari）。两者**都不需要管理员身份**。
- 「导出原始库文件（.db）」是**管理员专属**，用来把文件交给开发者分析。

### 离线降级

后端不可达时：页面进入**离线只读**（读 IndexedDB 里的缓存，写入口禁用），
横幅会说明原因；服务恢复后自动刷新。PWA 的 Service Worker 只缓存应用外壳，
**接口响应绝不进缓存**。

---

## 11. 验证

```bash
node scripts/api-smoke.mjs http://127.0.0.1:8787 <口令>
```

104 项检查，覆盖鉴权、CSRF、迁移、增删改查、搜索、快照增量与恢复、
密钥登录（挑战/签名/重放/吊销/恢复码）。**它要求指向一个空库** ——
库非空时它自己的样例数据写不进去，会有几项假失败（脚本会打印提示）。

`npm run typecheck` 跑 `tsc --noEmit`；`npm run build` 顺带做生产构建。

---

## 12. 代码约定

- 注释写**「为什么」**而不是「做了什么」；组件带中文 JSDoc 说明布局约束的来由。
- 时间一律 epoch ms；id 用 `createId(prefix)`；判重一律用 `normalizeUrl()` 的完整结果。
- 分类名比较大小写不敏感 + trim。
- 不引入状态管理库；继续 hooks + props。
- 弹窗复用 `Modal` / `ConfirmDialog`（已有弹窗栈、焦点陷阱、背景 inert），不重写。
- UI 沿用印章风 token；**不要引入别的视觉语言**。
- 后端数据访问集中在一个模块里，便于将来替换 SQLite 驱动。
