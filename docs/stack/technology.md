<!-- summary: 用了什么技术、为什么选它、代价是什么 -->

# 技术栈

## 一览

| 类别 | 选型 | 版本 |
| --- | --- | --- |
| 构建 | Vite | 6 |
| 框架 | React + TypeScript（strict） | 18 / 5.6 |
| 样式 | Tailwind CSS | 3.4 |
| 图标 | lucide-react | 0.468 |
| 后端 | Node 内置 `node:http` | Node 26 |
| 数据库 | Node 内置 `node:sqlite` | 同上 |
| 鉴权 | Node 内置 `node:crypto`（scrypt + Ed25519） | 同上 |

**运行时依赖只有三个**：`react`、`react-dom`、`lucide-react`。

## 逐项说明

### Node 内置 `node:sqlite`

**为什么选它**：数据要落在一台机器的硬盘上，而不是浏览器的 5MB 配额里。
Node 26 内置了 SQLite，**不需要驱动、不需要编译、没有 ABI 风险**——
`better-sqlite3` 那条路要过 node-gyp，在 Windows 上是常见的翻车点。

**代价是什么**：`node:sqlite` 是实验性 API，接口比成熟驱动窄
（没有自定义聚合函数、没有备份钩子）。本项目用到的都在它支持范围内。

**替代方案**：`better-sqlite3`（要编译）、`sql.js`（WASM，全内存，
数据量大了就扛不住）、PostgreSQL（对这个体量是杀鸡用牛刀）。

### Node 内置 `node:http`

**为什么选它**：后端只需要几十个接口和静态文件托管，一个框架带来的
「约定优于配置」在这里没有抵消它的学习成本和依赖体积。

**代价是什么**：路由匹配、参数解析、错误处理都要自己写。
本项目在 `server/routes.mjs` 里用了一个约 20 行的正则路由器解决。

**替代方案**：Express / Fastify（省掉几百行，但引入依赖与一层抽象）。

### 内置 `node:crypto` 做鉴权

**为什么选它**：scrypt（口令派生）、Ed25519（密钥签名）、随机数、会话令牌
全部内置，没有第三方密码学依赖。

**代价是什么**：Node 没有内置「会话管理」，所以会话表与 Cookie 的活儿要自己写
（`server/auth.mjs`）。

### Tailwind + CSS 变量

**为什么选它**：深色模式靠 `.dark` 类切换一组 CSS 变量，语义色（`--surface`、
`--ink`）写在 `index.css`，Tailwind 负责原子类。

**代价是什么**：印章风的「2px 描边 + 硬投影」需要在 `index.css` 里额外写
`stamp-*` 组件类，Tailwind 本身表达不了硬投影。

**替代方案**：纯 CSS Modules、UnoCSS、CSS-in-JS（都各有代价）。

### 零新增依赖这条硬规矩

项目从一开始就定死了「不引入任何新的第三方依赖」。所有轮子用 Node 内置模块自己搓：
SQLite 封装、事务助手、路由、FTS5 索引、快照差量、favicon 抓取、OpenAPI 生成。

**代价是什么**：有些轮子要自己写（快照的差量算法就是其中之一），
而且自己写的轮子要自己测。

## 依赖清单

运行时依赖只有三个，见 `package.json`。开发依赖是 Vite / TypeScript / Tailwind /
PostCSS 这套前端工具链。

> 依赖清单本身**应该生成**（`npm ls --json`），这里只写**选择理由**。
