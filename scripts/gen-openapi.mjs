/**
 * 生成 OpenAPI 规范与可读的接口参考页。
 *
 * ## 为什么是这个做法
 *
 * NavHub 的后端是手写的 `node:http`，没有框架也没有注解层，
 * 所以**没有现成的生成器**。而「用 AI 扫一遍全项目生成 API 文档」这条路更糟：
 * 既不完整也不准，而且**必然腐烂**——没人会为了改文档去重扫代码。
 *
 * 所以接口说明**写在代码里**：每个路由上方有一组机器可读的注释
 * （`// @api` / `// @param` / `// @body`），本脚本把它们连同路由表一起抽出来。
 *
 * **代码是唯一的真相源**：接口清单和中文说明永远待在一起，改一处就够了。
 * 不另设一份手写的描述文件——那种文件必然会与代码漂移。
 *
 * 产出：
 * - `docs/api/generated/openapi.json` —— OpenAPI 3.1 规范（机器可读）
 * - `docs/api/generated/index.html` —— 接口参考页（零依赖、可离线）
 *
 * ## 跑法
 *
 *   node scripts/gen-openapi.mjs
 *   node scripts/gen-openapi.mjs --check    # 只校验，不写盘（CI 用）
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const ROUTES_FILE = join(ROOT, 'server', 'routes.mjs');
const SPEC_FILE = join(ROOT, 'docs', 'api', 'generated', 'openapi.json');
const PAGE_FILE = join(ROOT, 'docs', 'api', 'generated', 'index.html');

/** 分组：路径前缀 → 展示用的分组名。 */
const GROUPS = [
  ['/api/auth', '身份'],
  ['/api/bookmarks', '收藏'],
  ['/api/categories', '分类'],
  ['/api/tags', '标签'],
  ['/api/search', '检索'],
  ['/api/snapshots', '快照'],
  ['/api/backup', '备份与导入'],
  ['/api/settings', '设置'],
  ['/api/stats', '统计'],
  ['/api/favicon', '图标'],
  ['/api/links', '链接检测'],
  ['/api/migrate', '迁移'],
  ['/api/store', '整库'],
  ['/api/export', '原始库导出'],
];

/**
 * 从 `server/routes.mjs` 里提取路由表**与它的说明**。
 *
 * 说明写在代码里（`// @api` / `// @param` / `// @body` 注释），
 * 所以**代码是唯一的真相源**：接口清单和中文说明永远待在一起，改一处就够了。
 * 不另设一份手写的描述文件——那种文件必然会与代码漂移。
 *
 * 权限标记在同一次调用的最后一个参数里，所以往后看到**下一个**
 * `router.add(` 之前的 `auth: 'xxx'` 就是它的。
 *
 * 用正则而不是 AST：路由注册是声明式的、格式固定，
 * 正则足够且不需要任何解析依赖（项目零新增依赖）。
 */
export function extractRoutes(source) {
  const routes = [];
  const lines = source.split('\n');
  const callPattern = /^(\s*)router\.add\(\s*'([A-Z]+)'\s*,\s*'([^']+)'/;

  for (let index = 0; index < lines.length; index += 1) {
    const match = callPattern.exec(lines[index]);
    if (!match) {
      continue;
    }
    const method = match[2];
    const path = match[3];

    // 说明在注册语句**上方**：往上收集连续的 @api / @param / @body 注释。
    let summary = '';
    let description = '';
    const params = {};
    const body = {};
    for (let up = index - 1; up >= 0; up -= 1) {
      const line = lines[up].trim();
      if (line.startsWith('// @param ')) {
        const rest = line.slice('// @param '.length);
        const cut = rest.indexOf(':');
        params[rest.slice(0, cut).trim()] = rest.slice(cut + 1).trim();
        continue;
      }
      if (line.startsWith('// @body ')) {
        const rest = line.slice('// @body '.length);
        const cut = rest.indexOf(':');
        body[rest.slice(0, cut).trim()] = rest.slice(cut + 1).trim();
        continue;
      }
      if (line.startsWith('// @api ')) {
        const rest = line.slice('// @api '.length);
        const cut = rest.indexOf('|');
        summary = cut >= 0 ? rest.slice(0, cut).trim() : rest.trim();
        description = cut >= 0 ? rest.slice(cut + 1).trim() : '';
        continue;
      }
      break;
    }

    // 权限标记往后找：它总是这次调用的最后一个参数。
    let auth = method === 'GET' || method === 'HEAD' ? 'public' : 'admin';
    for (let down = index + 1; down < lines.length; down += 1) {
      const authMatch = lines[down].match(/auth:\s*'(public|admin)'/);
      if (authMatch) {
        auth = authMatch[1];
        break;
      }
      if (callPattern.test(lines[down])) {
        break;
      }
    }

    routes.push({ method, path, auth, summary, description, params, body });
  }
  return routes;
}

/** 从路径里取出路径参数：/api/bookmarks/:id → ['id']。 */
function pathParams(path) {
  return [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]);
}

/** 路径 → 分组名。 */
function groupOf(path) {
  for (const [prefix, name] of GROUPS) {
    if (path.startsWith(prefix)) {
      return name;
    }
  }
  return '其它';
}

function sha16(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
}

/** 构造 OpenAPI 3.1 文档。 */
export function buildSpec(routes, meta) {
  const paths = {};
  for (const route of routes) {
    const key = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    const parameters = pathParams(route.path).map((name) => ({
      name,
      in: 'path',
      required: true,
      description: route.params?.[name] ?? `路径参数 ${name}`,
      schema: { type: 'string' },
    }));

    const bodyProperties = Object.fromEntries(
      Object.entries(route.body ?? {}).map(([name, description]) => [
        name,
        { type: 'string', description },
      ]),
    );

    paths[key] ??= {};
    paths[key][route.method.toLowerCase()] = {
      tags: [groupOf(route.path)],
      summary: route.summary || '（还没写说明）',
      description: route.description || '',
      security: route.auth === 'admin' ? [{ sessionCookie: [] }] : [],
      parameters,
      requestBody:
        Object.keys(bodyProperties).length > 0
          ? {
              required: true,
              content: {
                'application/json': { schema: { type: 'object', properties: bodyProperties } },
              },
            }
          : undefined,
      responses: {
        200: { description: '成功' },
        401: { description: '需要管理员登录（code: admin-required）' },
      },
    };
  }

  return {
    'x-generated': {
      by: 'scripts/gen-openapi.mjs',
      sources: ['server/routes.mjs'],
      sourceHash: meta.sourceHash,
    },
    openapi: '3.1.0',
    info: {
      title: '拾页 NavHub API',
      version: '1.0.0',
      description:
        'NavHub 的后端接口。**读公开**：不登录也能调用所有 GET 接口（浏览、搜索、统计、导出）。' +
        '**写要管理员**：其余接口需要管理员会话（Cookie `navhub_session`）。' +
        '\n\n本文件由 `scripts/gen-openapi.mjs` 从 `server/routes.mjs` 生成 —— 代码是唯一真相源。',
    },
    servers: [{ url: 'http://127.0.0.1:8787', description: '本机' }],
    tags: GROUPS.map(([, name]) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'navhub_session',
          description: '管理员会话 Cookie。登录（口令 / 私钥 / 恢复码）后由服务端下发。',
        },
      },
    },
  };
}

/**
 * 渲染接口参考页。
 *
 * 用 **Scalar**（社区最活跃的 OpenAPI 参考实现之一）来渲染，
 * 不自己写表格页 —— 渲染器是别人优化过很多轮的东西，
 * 自己搓一份只会又慢又难用。
 *
 * Scalar 的前端 bundle 由**服务端从 node_modules 里发出来**
 * （`/api/docs/scalar.js`），不引 CDN：局域网部署常在到不了
 * jsdelivr 的网络里。本地文件不在时退回 CDN。
 *
 * 这里只生成一个十几行的页面外壳：脚本标签 + 一个数据属性，
 * Scalar 自己去拉规范并接管页面。
 */
export function buildPage(spec) {
  return `<!DOCTYPE html>
<!-- generated-by: scripts/gen-openapi.mjs -->
<!-- sources: server/routes.mjs -->
<!-- source-hash: ${spec['x-generated'].sourceHash} -->
<!-- 本文件由脚本生成，请勿手改。要改内容请改源文件后重新生成。 -->
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>拾页 NavHub · API 参考</title>
<style>
  body { margin:0; font:15px/1.7 "PingFang SC","Microsoft YaHei",system-ui,sans-serif; }
  .fallback { display:none; max-width:42rem; margin:4rem auto; padding:1.5rem 1.75rem;
              border:2px solid #1c1917; border-radius:.6rem; background:#faf7f0; color:#1c1917; }
  .fallback code { background:#efece4; padding:.1rem .35rem; border-radius:.25rem; }
</style>
</head>
<body>
<div id="fallback" class="fallback">
  <h1>接口参考没能加载出来</h1>
  <p>Scalar 的前端文件没取到（本地没装 <code>@scalar/api-reference</code>，CDN 也不通）。
     规范文件本身在本地，直接打开就行：</p>
  <p><a href="/api/openapi.json">/api/openapi.json</a></p>
</div>
<script id="api-reference" data-url="/api/openapi.json"></script>
<script src="/api/docs/scalar.js"
        onerror="this.onerror=null;this.src='https://cdn.jsdelivr.net/npm/@scalar/api-reference'"></script>
<script>
  // Scalar 加载成功后 window.Scalar 才会存在；没加载出来就把兜底提示显示出来。
  setTimeout(function () {
    if (typeof window.Scalar === 'undefined') {
      document.getElementById('fallback').style.display = 'block';
    }
  }, 8000);
</script>
</body>
</html>
`;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const routes = extractRoutes(readFileSync(ROUTES_FILE, 'utf8'));

  const sourceHash = sha16(ROUTES_FILE);
  const spec = buildSpec(routes, { sourceHash });
  const page = buildPage(spec);

  const specText = `${JSON.stringify(spec, null, 2)}\n`;
  const existingSpec = (() => {
    try {
      return readFileSync(SPEC_FILE, 'utf8');
    } catch {
      return null;
    }
  })();
  const existingPage = (() => {
    try {
      return readFileSync(PAGE_FILE, 'utf8');
    } catch {
      return null;
    }
  })();

  if (checkOnly) {
    const stale = [];
    if (existingSpec !== specText) {
      stale.push('docs/api/generated/openapi.json');
    }
    if (existingPage !== page) {
      stale.push('docs/api/generated/index.html');
    }
    if (stale.length) {
      console.error(`✗ 生成物已过期，请重新运行 node scripts/gen-openapi.mjs：${stale.join('、')}`);
      process.exit(1);
    }
    console.log('✓ API 规范与参考页都是最新的。');
    return;
  }

  mkdirSync(dirname(SPEC_FILE), { recursive: true });
  mkdirSync(dirname(PAGE_FILE), { recursive: true });
  writeFileSync(SPEC_FILE, specText, 'utf8');
  writeFileSync(PAGE_FILE, page, 'utf8');
  const total = Object.values(spec.paths).reduce((sum, m) => sum + Object.keys(m).length, 0);
  console.log(`✓ 已生成 docs/api/generated/openapi.json（${total} 个接口）与 docs/api/generated/index.html`);
}

main();
