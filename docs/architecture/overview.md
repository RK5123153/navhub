<!-- summary: 系统由哪些部分组成、怎么协作、边界规则是什么 -->

# 架构总览

## 一句话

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

## 分层与模块职责

| 模块 | 职责 | 不该做 |
| --- | --- | --- |
| `server/index.mjs` | 进程入口：建库 → 跑迁移 → 解析口令 → 开 HTTP | 写业务逻辑 |
| `server/routes.mjs` | HTTP 语义：参数、状态码、错误消息、权限标记 | 写 SQL |
| `server/store.mjs` | 数据访问：所有 SQL 都在这里 | 处理 HTTP |
| `server/db.mjs` | 连接、PRAGMA、事务助手 | 知道业务概念 |
| `server/auth.mjs` | 口令校验、会话、CSRF、登录限速 | 知道收藏是什么 |
| `server/admin-keys.mjs` | Ed25519 公钥库、挑战-签名、恢复码 | — |
| `server/snapshots.mjs` | 快照的增量存储与恢复 | 决定快照给不给管理员 |
| `src/api/` | 后端调用入口 | 组件绕过它直接 fetch |
| `src/store/` | 界面状态，写操作走 await 后端事务 | 自己算业务规则 |

## 两条边界规则

**所有 SQL 收在 `server/store.mjs`。** 路由层只处理 HTTP 语义，不写 SQL。
换数据库驱动时只需要动这一个文件。

**组件里禁止直接 `fetch`。** 所有后端调用走 `src/api/client.ts`：它统一注入 CSRF 头、
统一分类错误（`ApiError` / `AdminRequiredError` / `OfflineError`）、统一处理离线。

## 相关文档

| 文档 | 讲什么 |
| --- | --- |
| [data-model.md](data-model.md) | 有哪些表、装什么、关键约束 |
| [access-control.md](access-control.md) | 读公开 / 写要超管是怎么实现的 |
| [search.md](search.md) | FTS5 全文检索与 trigram 分词 |
| [snapshots.md](snapshots.md) | 快照的增量模型与恢复 |
| [admin-auth.md](admin-auth.md) | 三种管理员登录方式与密钥协议 |
| [../stack/technology.md](../stack/technology.md) | 用了什么技术、为什么选它 |
| [../manual/getting-started.md](../manual/getting-started.md) | 怎么装、怎么跑起来 |
