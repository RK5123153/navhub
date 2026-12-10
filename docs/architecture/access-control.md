<!-- summary: 读公开、写要超管是怎么在路由层与前端闸门实现的 -->

# 访问模型：读公开，写要超管

整个应用只有**一个**超级管理员账号。

## 路由级权限

`server/routes.mjs` 的 `router.add(method, path, handler, { auth })`：

- **GET / HEAD 默认 `public`**
- **其余方法默认 `admin`**
- 只有显式标注才覆盖

用「默认 admin」而不是「public + 白名单」是有意的：新增接口时**忘了加白名单**，
后果是某个写接口对游客敞开（安全漏洞）；而忘了标 admin，最坏情况只是功能不可用。

显式标注只有这几处：

| 路由 | auth | 理由 |
| --- | --- | --- |
| `POST /api/auth/login` | public | 它就是进管理的入口，自己拦自己管理员就永远登不进来 |
| `POST /api/auth/logout` | public | 没有会话时退出是无害的空操作 |
| `POST /api/auth/challenge` / `verify` / `recover` | public | 密钥登录的握手环节 |
| `GET /api/export/raw` | **admin** | 它导出的 .db 里含 `sessions` 表 = 管理员会话凭证 |

## 请求分发的顺序

```
匹配路由 → 鉴权 → CSRF → 处理器
```

鉴权放在路由匹配**之后**：读是公开的，必须先匹配出这条路由才知道它要不要管理员。

鉴权失败返回 `401 + code: 'admin-required'`，前端据此弹登录框而不是弹错误 toast。

CSRF 用自定义头 `X-NavHub-Request: 1`：跨站表单**无法**设置自定义头，
所以「能带上这个头的请求」必然来自本应用自己的页面。

## 前端闸门

`src/store/useAdmin.tsx` 提供 `requireAdmin()`，App 层用一个泛型 `guard(action)` 包住所有写回调。

**闸门在交互层而不是 store 层** —— store 是数据层，它不知道界面上有没有登录框可弹。
游客点了写按钮 → 就地弹登录框 → 登录成功后那个操作**直接继续执行**，不用再点一次。

## 三处有意例外

| 操作 | 游客态行为 | 理由 |
| --- | --- | --- |
| 点开收藏链接 | 照常打开新标签页 | 浏览是核心体验，不能被登录拦住 |
| 记录访问次数 | 不记，也不提示 | 访问计数是统计噪声，游客的浏览不该污染管理员的统计 |
| 切换主题 / 单词进度 | 只落本地，不写服务端 | 这两个是「本机偏好」，不该去动服务端的共享设置 |

## 导出为什么对游客开放

导出是**只读**操作，而且它是「把这份收藏复制一份到自己的浏览器」的路子。
`GET /api/backup/export`（完整备份 JSON）与 `GET /api/backup/export-html`（浏览器书签）都不需要管理员身份。

唯一的例外是 `GET /api/export/raw` —— 它导出的数据库文件里含管理员的会话凭证。

## 相关文档

- [admin-auth.md](admin-auth.md) —— 管理员怎么登录
- [接口清单](../api/generated/openapi.json) —— 接口清单与参考页地址
