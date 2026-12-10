# 拾页 NavHub

新粗野主义 / 印章风（stamp style）的网页收藏导航站。
把每天要用的网站收进同一个抽屉，按分类归档、随搜随开。

**收藏存在你自己机器上的 SQLite 文件里**，不在浏览器里 ——
清浏览器数据、换浏览器、换电脑都不会让它消失。

## 功能

- **两级分类 + 标签 + 全文搜索**（服务端 FTS5，搜站名 / 描述 / 备注 / 网址 / 标签 / 分类名）
- **命令面板**（`/` 或 `Ctrl/Cmd + K`）、**快捷键速查表**（`?`）
- **拖拽排序**、批量移动 / 删除 / 设常用 / 归档
- **备注与摘录**（与描述分开）、**稍后阅读收集箱**、**回收站**（30 天自动清理）
- **失效链接检测**：只标「疑似失效」不断言已失效
- **首页模块自定义**、**单词间隔重复复习**（1/3/7/15/30 天）、**访问统计**
- **深浅色主题**、**PWA 离线只读降级**
- **导入 / 导出**：完整备份 JSON（无损）、浏览器书签 HTML（Netscape 格式）
- **访问模型**：读公开（任何人都能浏览），写要管理员（口令 / Ed25519 私钥 / 恢复码）

## 快速开始

```bash
npm install
npm run build
NAVHUB_PASSWORD=你的口令 npm start
```

打开 <http://127.0.0.1:8787>。

开发模式（前后端分开跑，前端有热更新）：

```bash
npm run dev:server   # 终端 1：后端 http://127.0.0.1:8787
npm run dev          # 终端 2：前端 http://127.0.0.1:5173
```

首次启动时后端会打印一个**管理员口令**（同时写入 `data/.auth`）。
用它登录就能改数据；不登录也能正常浏览。

### 局域网访问

```bash
NAVHUB_PASSWORD=你的口令 HOST=0.0.0.0 npm start
```

然后访问 `http://<你的局域网 IP>:8787/`。

局域网 HTTP 下口令是**明文传输**的，只请在可信网络里用；
跨不可信网络请走 Tailscale / WireGuard，或自签 HTTPS。

## 文档

| 目录 | 内容 |
| --- | --- |
| [docs/architecture/](docs/architecture/) | 架构：模块职责与边界规则、数据模型、访问模型、全文检索、快照增量模型、管理员密钥 |
| [docs/stack/](docs/stack/) | 技术栈：选了什么、**为什么选它**、代价是什么 |
| [docs/api/](docs/api/) | 接口：OpenAPI 3.1 规范与参考页 |
| [docs/manual/](docs/manual/) | 操作手册：安装、启动、配置、日常运维、故障排查 |
| [docs/roadmap/](docs/roadmap/) | 还没做的两阶段（词库扩充、多风格主题） |

**接口文档直接看**：<http://127.0.0.1:8787/api/docs>（Scalar 渲染，可直接试请求）
机器可读的 OpenAPI 规范在 <http://127.0.0.1:8787/api/openapi.json>。
两者都由 `scripts/gen-openapi.mjs` 从 `server/routes.mjs` 生成。

## 数据在哪

```
data/navhub.db          收藏、分类、标签、设置、词库进度、访问日志
data/backups/*.json.gz  快照（1 份全量基座 + 每份快照一份增量）
data/.auth              管理员口令（仅本机可读）
data/admin-keys.json    管理员公钥列表 + 恢复码哈希（私钥不在服务器上）
```

清空浏览器数据**不会**影响数据库。但服务没开、磁盘故障、或 `data/` 目录被删，
数据就没了 —— 所以请定期在设置页导出备份。

收藏内容对**能访问到这个端口的每个人**都是公开的（读不设防是这个模型的目的）。
要放到公网，请自己加 HTTPS 反向代理、限流与访问控制。

## 技术栈

Vite 6 + React 18 + TypeScript（strict）+ Tailwind 3 + lucide-react；
后端是 **Node 内置 `node:http` + `node:sqlite`，零第三方运行时依赖**
（React 与 lucide 之外没有别的运行时依赖）。选型理由见 [docs/stack/](docs/stack/)。
