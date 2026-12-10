# 拾页 NavHub · 文档索引

本目录是项目的设计文档。分四类，每类一个二级目录。

| 目录 | 放什么 | 状态 |
| --- | --- | --- |
| [`plans/`](plans/) | **实施方案**：定稿的方案与逐阶段任务 | ✅ 当前有效 |
| [`product/`](product/) | 产品需求（PRD） | ⚠️ 已作废，仅作历史参考 |
| [`architecture/`](architecture/) | 架构方案 | ⚠️ 已作废，仅作历史参考 |
| [`diagrams/`](diagrams/) | 类图 / 时序图（Mermaid） | ⚠️ 已作废，仅作历史参考 |

> ⚠️ **`product/`、`architecture/`、`diagrams/` 里的文档都建立在「零后端 + 数据躺在
> localStorage 的 5MB 配额里」这个前提上**，那些结论（配额估算、压缩、快照预算淘汰、
> 剪贴板迁移码）在换成服务端 SQLite 之后**全部失效**。它们保留下来是为了记录需求演进，
> **不要按它们实现**。每份文件顶部都有同样的作废横幅。

## 当前有效：plans/

按时间顺序读，能看出这个项目是怎么一步步变成现在这样的。

| 文档 | 日期 | 内容 | 状态 |
| --- | --- | --- | --- |
| [plan-local-db-and-features.md](plans/plan-local-db-and-features.md) | 2026-12-09 | 从 localStorage 搬到本地 SQLite（Node 内置 `node:sqlite`，零新增依赖），并补齐命令面板、拖拽排序、失效链接检测、回收站、备注、收集箱、首页模块、单词 SRS、访问统计、favicon 缓存 | 阶段 0–4 + favicon 已落地；**阶段 5（词库）/ 阶段 6（多风格主题）待做** |
| [plan-guest-read-admin-write.md](plans/plan-guest-read-admin-write.md) | 2026-12-10 | 访问模型改成「**读公开 / 写要超管**」：路由按粒度标权限，前端写入口用闸门弹登录框；导出对游客开放，并新增浏览器书签 HTML 格式 | 已落地 |
| [plan-snapshot-incremental-and-admin-key.md](plans/plan-snapshot-incremental-and-admin-key.md) | 2026-12-10 | 快照改**增量存储**（共享基座 + 独立增量，手动 2 份 / 自动 1 份分开计数）；管理员凭证改用 **Ed25519 私钥**（浏览器内签名，私钥从不过网）+ 恢复码 | 已落地 |

## 当前架构一句话版

```
浏览器（React 18 + Vite + Tailwind）
   │  读：公开，任何人可读全部收藏、搜索、统计、导出
   │  写：需要管理员会话（口令 / Ed25519 私钥 / 恢复码）
   ▼
Node 内置 node:http（零第三方依赖）
   ├─ node:sqlite  ← 收藏、分类、标签、设置、词库进度、访问日志
   ├─ FTS5 全文检索（trigram 分词，否则中文搜不到）
   ├─ 快照：1 份全量基座 + 每份快照一份增量（gzip JSON）
   └─ 管理密钥：只存公钥（data/admin-keys.json），私钥在用户自己手里
```

更细的说明看仓库根目录的 [README.md](../README.md)。

## 还没做的

- **阶段 5 · 词库**：英语用 ECDICT（MIT，需下载并写 `THIRD_PARTY_LICENSES.md`）；
  日语的**中文释义没有可靠的开放数据集** —— 只能人工精选 3,000–5,000 条常用词，
  或降级为「只显示假名读音」。
- **阶段 6 · 多风格主题**：`--border-w` / `--radius` 若要参数化，必须同时改 Tailwind 的
  `borderWidth` / `borderRadius` 标度（内联 `border-2`、`rounded-lg` 有几十处），
  否则主题会「半截生效」，比不做更糟。

两者的确切做法写在 `plans/plan-local-db-and-features.md` 的 §7 / §8。
