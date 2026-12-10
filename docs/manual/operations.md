<!-- summary: 备份与恢复、管理员密钥的日常操作、离线降级 -->

# 日常运维

## 备份

数据在 `data/navhub.db`（SQLite，WAL 模式）里，就在跑着这个应用的机器上，
**不会上传到任何第三方服务**。

| 位置 | 内容 |
| --- | --- |
| `data/navhub.db` | 收藏、分类、标签、设置、词库进度、访问日志 |
| `data/backups/*.json.gz` | 快照（1 份全量基座 + 每份快照一份增量，保留最近 3 份） |
| `data/.auth` | 管理员口令与 scrypt 派生值（仅本机可读） |
| `data/admin-keys.json` | 管理员**公钥**列表 + 恢复码哈希（私钥不在服务器上） |

### 两种导出格式

设置 → 导入 / 导出 里都有，**都不需要管理员身份**：

| 格式 | 用途 | 装得下什么 |
| --- | --- | --- |
| 完整备份（JSON） | NavHub 自己的无损备份，恢复后一模一样 | 收藏、分类层级、备注、标签、常用标记、访问次数、主题、单词进度 |
| 浏览器书签（HTML） | 搬进自己的浏览器 | 分类变成文件夹、收藏带上描述与标签 |

**建议定期把完整备份导出到另一块磁盘上** —— 快照与主库在同一个 `data/` 目录里，
磁盘损坏或误删目录时会一起没。

## 快照

设置 → 数据安全 里有两段：

- **快照备份**：立即存一份当前状态。导入覆盖、批量删除之前也会自动存一份。
- **恢复历史快照**：最多 3 份（手动 2 + 自动 1）。恢复会把收藏、分类、标签、
  访问次数一起还原到那一刻。

快照存的是**增量**，所以占用很小（实测几 KB 一份）。
细节见 [../architecture/snapshots.md](../architecture/snapshots.md)。

## 管理员密钥

### 生成

```bash
npm run admin:keygen
```

会生成一对 Ed25519 密钥，把**私钥**写成 `navhub-admin-key-<日期>.pem`（权限 600，只打印一次），
把**公钥**登记进 `data/admin-keys.json`，并打印一串**恢复码**（也只打印一次）。

私钥丢了的处理顺序：

1. 用恢复码换一把新密钥（设置 → 管理员登录 → 恢复码页签，或
   `POST /api/auth/recover`）。旧的公钥会全部吊销，已有会话同时作废。
2. 恢复码也丢了：删掉 `data/admin-keys.json` 重启后端，重新 `npm run admin:keygen`。

### 多设备

每台设备各生成一对，服务器上就有几把公钥，哪台不用了单独吊销。

### 退出管理员身份

点顶栏的钥匙图标 → 退出管理。

## 离线降级

后端不可达时：页面进入**离线只读**（读 IndexedDB 里的缓存，写入口禁用），
横幅会说明原因；服务恢复后自动刷新。

PWA 的 Service Worker 只缓存应用外壳，**接口响应绝不进缓存**。

## 接口文档

| 地址 | 内容 |
| --- | --- |
| `http://127.0.0.1:8787/api/docs` | 接口参考页（Scalar 渲染，可直接试请求） |
| `http://127.0.0.1:8787/api/openapi.json` | OpenAPI 3.1 规范（机器可读） |

两者都是**生成物**，来源是 `server/routes.mjs` 里的路由与注释：

```js
// @api 编辑一条收藏 | 字段按传入的更新，未传的保持原样。
// @param id: 收藏 id
router.add('PATCH', '/api/bookmarks/:id', (req, res) => { ... });
```

改了接口或说明后跑 `npm run gen:api` 重新生成，
`npm run docs:check` 可以校验它们是不是最新的。

## 相关文档

- [getting-started.md](getting-started.md) —— 装与跑
- [troubleshooting.md](troubleshooting.md) —— 出问题了怎么查
- [../architecture/admin-auth.md](../architecture/admin-auth.md) —— 密钥协议细节
