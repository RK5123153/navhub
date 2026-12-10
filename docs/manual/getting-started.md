<!-- summary: 安装、启动、环境变量与首次使用 -->

# 开始使用

## 安装

```bash
npm install
```

**前置条件**：Node 26 或更高（需要内置的 `node:sqlite`）。

## 启动

```bash
npm run dev:server    # 终端 1：后端（默认 http://127.0.0.1:8787）
npm run dev           # 终端 2：前端（http://127.0.0.1:5173，/api 已代理到后端）
```

生产模式（后端同时托管前端产物，只需一个进程）：

```bash
npm run build         # 类型检查 + 生产构建，产物在 dist/
npm run start
```

其它脚本：

| 命令 | 作用 |
| --- | --- |
| `npm run typecheck` | 只跑 `tsc --noEmit` |
| `npm run admin:keygen` | 生成管理员密钥对 + 恢复码 |
| `npm run gen:api` | 从路由表重新生成 OpenAPI 规范与接口参考页 |
| `npm run docs:check` | 校验 API 生成物是不是最新的（CI 用） |

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址。设为 `0.0.0.0` 时**必须**同时设置 `NAVHUB_PASSWORD` |
| `PORT` | `8787` | 监听端口 |
| `NAVHUB_PASSWORD` | 自动生成 | 管理员口令 |
| `NAVHUB_DATA_DIR` | `./data` | 数据目录（数据库、快照、口令文件、公钥库） |
| `NAVHUB_COOKIE_SECURE` | 关 | 设为 `1` 时给会话 Cookie 加 `Secure`（HTTPS 下用） |
| `NAVHUB_DOCS_DIR` | `./docs` | 接口文档目录（参考页与 OpenAPI 规范） |
| `NAVHUB_DIST_DIR` | `./dist` | 前端构建产物目录 |

## 首次使用

1. 启动后端，控制台会打印一行**管理员口令**（同时写入 `data/.auth`）。
2. 打开前端页面 —— **不需要登录**，任何人都能浏览收藏。
3. 要改动数据时，点顶栏的钥匙图标，输入口令。
4. 想把自己的书签搬进来：设置 → 导入 / 导出 → 导入浏览器书签。

空库第一次访问时，前端会把示例数据搬进数据库 —— 这是**写操作**，
所以游客看不到示例数据，管理员登录后才会出现。

## 绑定局域网

```bash
NAVHUB_PASSWORD=你的口令 HOST=0.0.0.0 npm start
```

- 绑定 `0.0.0.0` **必须**显式给口令。读本来就是敞开的，这条规则保护的是
  **管理员权限** —— 自动生成的口令只打印一次，错过之后就没人能改数据了。
  （真忘了可以删 `data/.auth` 重启，会重新生成一把新的。）
- 局域网 HTTP 下口令是**明文传输**的，只请在可信网络里用。
- 访问入口：`http://<你的局域网 IP>:8787/`。

## 相关文档

- [operations.md](operations.md) —— 备份、离线降级、管理员密钥的日常操作
- [troubleshooting.md](troubleshooting.md) —— 出问题了怎么查
- [../architecture/overview.md](../architecture/overview.md) —— 系统怎么搭的
