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

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

/** 渲染零依赖的接口参考页（可离线看，不需要任何前端库）。 */
export function buildPage(spec) {
  const byTag = new Map();
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const tag = operation.tags?.[0] ?? '其它';
      if (!byTag.has(tag)) {
        byTag.set(tag, []);
      }
      byTag.get(tag).push({ path, method, operation });
    }
  }

  const sections = [...byTag.entries()]
    .map(([tag, items]) => {
      const rows = items
        .map((item) => {
          const admin = item.operation.security?.length ? '管理员' : '公开';
          const params = (item.operation.parameters ?? [])
            .map((p) => `<code>${escapeHtml(p.name)}</code>`)
            .join('、');
          return `<tr>
  <td><span class="m ${item.method}">${item.method.toUpperCase()}</span></td>
  <td class="p"><code>${escapeHtml(item.path)}</code></td>
  <td>${escapeHtml(item.operation.summary ?? '')}${
            item.operation.description
              ? `<br><span class="d">${escapeHtml(item.operation.description)}</span>`
              : ''
          }${params ? `<br><span class="d">路径参数：${params}</span>` : ''}</td>
  <td><span class="a ${admin === '管理员' ? 'admin' : 'pub'}">${admin}</span></td>
</tr>`;
        })
        .join('\n');
      return `<h2>${escapeHtml(tag)}</h2>
<table>
<thead><tr><th>方法</th><th>路径</th><th>说明</th><th>权限</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
    })
    .join('\n');

  const counts = {
    total: Object.values(spec.paths).reduce((sum, methods) => sum + Object.keys(methods).length, 0),
    admin: Object.values(spec.paths)
      .flatMap((methods) => Object.values(methods))
      .filter((op) => op.security?.length).length,
  };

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
  :root { --bd:#1c1917; --bg:#faf7f0; --card:#fff; --muted:#78716c; --butter:#fde68a; --coral:#fb7185; }
  @media (prefers-color-scheme: dark) { :root { --bd:#e7e5e4; --bg:#1c1917; --card:#292524; --muted:#a8a29e; --butter:#fbbf24; --coral:#f43f5e; } }
  * { box-sizing: border-box; }
  body { margin:0; padding:2rem 1rem 4rem; background:var(--bg); color:var(--bd);
         font:15px/1.7 "PingFang SC","Microsoft YaHei",system-ui,sans-serif; }
  main { max-width:60rem; margin:0 auto; }
  h1 { font-size:1.9rem; margin:0 0 .4rem; }
  .lead { color:var(--muted); margin:0 0 1.6rem; }
  .meta { display:flex; gap:.6rem; flex-wrap:wrap; margin-bottom:2rem; }
  .chip { border:2px solid var(--bd); border-radius:.5rem; padding:.15rem .6rem; font-size:.8rem; font-weight:700; background:var(--card); }
  h2 { margin:2.2rem 0 .6rem; font-size:1.2rem; border-bottom:2px solid var(--bd); padding-bottom:.3rem; }
  table { width:100%; border-collapse:collapse; background:var(--card); border:2px solid var(--bd); border-radius:.6rem; overflow:hidden; }
  th,td { text-align:left; padding:.5rem .7rem; border-bottom:1px solid color-mix(in srgb, var(--bd) 18%, transparent); vertical-align:top; }
  th { font-size:.8rem; color:var(--muted); background:color-mix(in srgb, var(--butter) 30%, transparent); }
  tr:last-child td { border-bottom:none; }
  code { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:.86em; background:color-mix(in srgb, var(--bd) 8%, transparent); padding:.05rem .3rem; border-radius:.25rem; }
  .m { font-weight:800; font-size:.72rem; letter-spacing:.04em; }
  .m.GET { color:#0e7490; } .m.POST { color:#b45309; } .m.PATCH { color:#7c3aed; }
  .m.DELETE { color:#be123c; } .m.PUT { color:#15803d; }
  .p code { background:transparent; padding:0; }
  .d { color:var(--muted); font-size:.85em; }
  .a { font-size:.72rem; font-weight:700; border:1px solid var(--bd); border-radius:.3rem; padding:.05rem .35rem; white-space:nowrap; }
  .a.pub { background:var(--butter); } .a.admin { background:var(--coral); }
  footer { margin-top:3rem; color:var(--muted); font-size:.82rem; }
  a { color:inherit; }
</style>
</head>
<body>
<main>
  <h1>拾页 NavHub · API 参考</h1>
  <p class="lead">共 ${counts.total} 个接口：${counts.total - counts.admin} 个公开可读，${counts.admin} 个需要管理员会话。</p>
  <div class="meta">
    <span class="chip">机器可读规范：<a href="/api/openapi.json">/api/openapi.json</a></span>
    <span class="chip">OpenAPI ${escapeHtml(spec.openapi)}</span>
  </div>
${sections}
  <footer>
    本页由 <code>scripts/gen-openapi.mjs</code> 从 <code>server/routes.mjs</code> 生成，
    改接口后重跑脚本即可。
  </footer>
</main>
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
