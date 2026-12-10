# 拾页 NavHub · 文档

这个目录是 NavHub 的设计文档。**只介绍当前项目**：它是怎么搭的、怎么用、还有什么没做。
变更计划与执行记录不在这里（那是 git 与 AI 工作日志的活）。

日常使用（启动、环境变量、局域网部署、备份）看仓库根目录的 [README.md](../README.md)。

## 目录说明

- **architecture/** —— 架构：模块划分与边界规则、数据模型、访问模型（读公开 / 写要超管）、
  全文检索、快照的增量模型、管理员的三种登录方式。
  **不放**：命令怎么敲（→ `manual/`）、用了什么库（→ `stack/`）、接口参数表（→ `api/`）。
- **stack/** —— 技术栈：选了什么、**为什么选它**、代价是什么、有哪些替代方案。
  **不放**：模块怎么划分（→ `architecture/`）、环境变量怎么配（→ `manual/`）。
- **api/** —— 接口：`generated/` 下是脚本产出的 OpenAPI 规范与参考页。
  **接口说明写在代码里**（`server/routes.mjs` 里每个路由上方的 `// @api` 注释），
  脚本从代码里抽取，所以代码是唯一真相源，没有第二份要维护的描述文件。
  **不放**：接口的业务语义（→ `architecture/`）、登录步骤（→ `manual/`）。
- **manual/** —— 操作手册：安装、启动、配置、日常运维、故障排查。读者照着做就能完成。
  **不放**：架构与设计（→ `architecture/`）、选型理由（→ `stack/`）。
- **roadmap/** —— 还没做的事。**做完就删** —— 它一旦过期就会误导读者。

## 接口文档在哪

| 地址 | 内容 |
| --- | --- |
| `http://127.0.0.1:8787/api/docs` | 接口参考页（Scalar 渲染，可直接试请求） |
| `http://127.0.0.1:8787/api/openapi.json` | OpenAPI 3.1 规范（机器可读） |

两者都是**生成物**：改了接口后跑 `npm run gen:api` 重新生成，
`npm run docs:check` 校验它们是不是最新的。

参考页由 **Scalar**（社区最活跃的 OpenAPI 参考实现）渲染，
它的前端文件由服务端从 `node_modules/@scalar/api-reference` 直接发出来（`/api/docs/scalar.js`），
**不依赖任何 CDN** —— 局域网部署常在到不了 jsdelivr 的网络里。

**接口说明写在代码里** —— `server/routes.mjs` 里每个路由上方有一行机器可读的注释：

```js
// @api 编辑一条收藏 | 字段按传入的更新，未传的保持原样。
// @param id: 收藏 id
// @body name: 站名
router.add('PATCH', '/api/bookmarks/:id', (req, res) => { ... });
```

生成脚本把路由表与这些注释一起抽出来，所以**代码是唯一真相源**——
不存在第二份「接口说明」文件要跟着代码一起改。

## 一张图看完架构

```
浏览器（React 18 + Vite + Tailwind）
   │  读：公开 —— 浏览、搜索、统计、导出
   │  写：需要管理员会话 —— 口令 / Ed25519 私钥 / 恢复码
   ▼
Node 内置 node:http（零第三方依赖）
   ├─ node:sqlite  ← 收藏、分类、标签、设置、词库进度、访问日志
   ├─ FTS5 全文检索（trigram 分词）
   ├─ 快照：1 份全量基座 + 每份快照一份增量
   └─ 管理员公钥库（私钥永远在用户自己手里）
```

<!-- index:start -->
| 文件 | 内容 |
| --- | --- |
| [architecture/access-control.md](architecture/access-control.md) | 读公开、写要超管是怎么在路由层与前端闸门实现的 |
| [architecture/admin-auth.md](architecture/admin-auth.md) | 口令、私钥、恢复码三种登录方式与 Ed25519 签名协议 |
| [architecture/data-model.md](architecture/data-model.md) | 有哪些表、装什么、关键约束与容易踩的坑 |
| [architecture/overview.md](architecture/overview.md) | 系统由哪些部分组成、怎么协作、边界规则是什么 |
| [architecture/search.md](architecture/search.md) | FTS5 全文索引怎么建的、为什么用 trigram 分词 |
| [architecture/snapshots.md](architecture/snapshots.md) | 快照为什么是增量、怎么存、怎么恢复、什么时候会坏 |
| [manual/getting-started.md](manual/getting-started.md) | 安装、启动、环境变量与首次使用 |
| [manual/operations.md](manual/operations.md) | 备份与恢复、管理员密钥的日常操作、离线降级 |
| [manual/troubleshooting.md](manual/troubleshooting.md) | 常见故障的现象、原因与处理方法 |
| [roadmap/pending-phases.md](roadmap/pending-phases.md) | 还没做的两阶段：词库扩充的数据源许可与日语释义决策树、多风格主题的 token 参数化 |
| [stack/technology.md](stack/technology.md) | 用了什么技术、为什么选它、代价是什么 |
<!-- index:end -->
