// 宿主移动路由表解析器（scripts/sync-route-table.mjs 与 scripts/check-api-contract.mjs 共用）。
//
// 用 TypeScript 编译器 API 解析 lib/routes/mobile-api.js 的语法树，只认已注册的移动路由：
//   - route('/api/mobile/v1/...', handler)：始终由 route() 包 guarded -> guarded；
//   - registerRoute({ kind: 'exact', path: '...', handler })：
//       handler 表达式里出现 guarded(（含 postOnly(guarded(...))）-> guarded，否则 anonymous；
//   - registerUpgradeRoute({ path: '...', handler })：WebSocket 升级路由无法用 JSON 的 guarded
//       包住，鉴权在升级服务内部完成（voice/mux/preview/remote-computers tunnel），
//       协议表按 guarded 记录；匿名入口仍只有 PUBLIC_MOBILE_ROUTE_PATHS 列出的两条 HTTP 路由。
// 动态 path（标识符、模板变量）忽略；非移动路径（不以 /api/mobile/v1/ 开头）忽略。
import { createRequire } from 'node:module';

export const API_PREFIX = '/api/mobile/v1';

const require = createRequire(import.meta.url);

function loadTypeScript() {
  try {
    return require('typescript');
  } catch (error) {
    throw new Error(`无法加载 typescript（解析宿主路由表需要它）：${error.message}`);
  }
}

function literalText(ts, node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function propertyKeyName(ts, name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

/**
 * 解析宿主移动路由表源码。
 * @param {string} source lib/routes/mobile-api.js 的源码文本
 * @param {{ apiPrefix?: string }} [options]
 * @returns {{ apiPrefix: string, routes: { path: string, auth: 'anonymous' | 'guarded' }[], issues: string[] }}
 */
export function parseHostMobileRoutes(source, options = {}) {
  const apiPrefix = options.apiPrefix || API_PREFIX;
  const ts = loadTypeScript();
  const sourceFile = ts.createSourceFile('lib/routes/mobile-api.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = new Map();
  const issues = [];

  const add = (rawPath, auth, form) => {
    const clean = rawPath.trim().split('?')[0].replace(/\/+$/, '');
    if (!clean) return;
    const isMobile = clean === `${apiPrefix}/` || clean === apiPrefix
      ? false
      : clean.startsWith(`${apiPrefix}/`);
    if (!isMobile) return;
    if (clean.includes('${')) return;
    const existing = found.get(clean);
    if (existing) {
      if (existing.auth !== auth) {
        issues.push(`路由 ${clean} 被重复注册且鉴权档冲突：${existing.auth}(${existing.form}) vs ${auth}(${form})`);
      }
      return;
    }
    found.set(clean, { path: clean, auth, form });
  };

  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      if (callee === 'route') {
        const rawPath = literalText(ts, node.arguments[0]);
        if (rawPath) add(rawPath, 'guarded', 'route');
      } else if (callee === 'registerRoute' || callee === 'registerUpgradeRoute') {
        const arg = node.arguments[0];
        if (arg && ts.isObjectLiteralExpression(arg)) {
          let rawPath = null;
          let handlerText = '';
          for (const prop of arg.properties) {
            if (ts.isPropertyAssignment(prop)) {
              const key = propertyKeyName(ts, prop.name);
              if (key === 'path') rawPath = literalText(ts, prop.initializer);
              else if (key === 'handler') handlerText = prop.initializer.getText(sourceFile);
            } else if (ts.isShorthandPropertyAssignment(prop)) {
              const key = propertyKeyName(ts, prop.name);
              if (key === 'handler') handlerText = prop.name.getText(sourceFile);
            }
          }
          if (rawPath) {
            const handlerGuarded = /\bguarded\s*\(/.test(handlerText);
            // registerUpgradeRoute 的 handler 不经过 guarded() 包装；升级鉴权在服务内部完成，
            // 仍按 guarded 记录（与 PUBLIC_MOBILE_ROUTE_PATHS 的两条例外一致）。
            const auth = callee === 'registerUpgradeRoute' || handlerGuarded ? 'guarded' : 'anonymous';
            add(rawPath, auth, callee);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  const routes = [...found.values()]
    .map(({ path, auth }) => ({ path, auth }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  return { apiPrefix, routes, issues };
}

/** 渲染 packages/protocol/src/routes.js 的完整内容（稳定排序、固定格式，供 --check 逐字节比较）。 */
export function renderRouteTable(routes, apiPrefix = API_PREFIX) {
  const sorted = [...routes].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const rows = sorted
    .map((row) => JSON.stringify({ path: row.path, auth: row.auth }, null, 2)
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n'))
    .join(',\n');
  return `// 移动端路由表（由宿主 lib/routes/mobile-api.js 生成，勿手改）。
// 生成器：scripts/sync-route-table.mjs；宿主路由变更后运行 \`node scripts/sync-route-table.mjs\` 更新。
// 只记录已注册的 path 与鉴权档：anonymous 为公开豁免（见 test/mobile-routes.test.cjs PUBLIC_ROUTES），
// 其余均经 guarded（WebSocket 升级路由在服务内鉴权）。HTTP method、since 与 DTO 类型待后续阶段补齐，不在此编造。
'use strict';

const API_PREFIX = '${apiPrefix}';

const MOBILE_ROUTES = Object.freeze([
${rows}
].map((row) => Object.freeze(row)));

const MOBILE_ROUTE_PATHS = Object.freeze(MOBILE_ROUTES.map((row) => row.path));

const PUBLIC_MOBILE_ROUTE_PATHS = Object.freeze(MOBILE_ROUTES.filter((row) => row.auth === 'anonymous').map((row) => row.path));

function isRegisteredRoute(path) {
  return MOBILE_ROUTE_PATHS.includes(path);
}

module.exports = { API_PREFIX, MOBILE_ROUTES, MOBILE_ROUTE_PATHS, PUBLIC_MOBILE_ROUTE_PATHS, isRegisteredRoute };
`;
}
