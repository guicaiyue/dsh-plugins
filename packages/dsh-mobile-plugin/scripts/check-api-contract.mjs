#!/usr/bin/env node
/**
 * 移动 API 契约对账：
 *   1. 解析 `lib/routes/mobile-api.js` 里注册的移动路由（route / registerRoute / registerUpgradeRoute）；
 *   2. 以 `packages/protocol/src/routes.js`（由 `scripts/sync-route-table.mjs` 生成的协议侧真源）
 *      与宿主源码做 path + auth 双向对账；
 *   3. 解析 App `src/api/client.ts` 里的路径字面量（含模板字符串），确认每条都能被协议路由表覆盖；
 *   4. 解析 `docs/mobile-api-contract.md` 的端点清单，报告文档↔宿主的存量差异（文档只管宿主 API 契约，
 *      宿主有、App 没有不是严重项；现有检查只要求 App→宿主覆盖）。
 *
 * 严重项（非零退出）：源码缺失/解析结果异常偏少、协议路由表缺失/形状错误/与宿主 path 或 auth 不一致、
 * App 路径没有对应宿主路由、显式 --require-app 时 app 缺失。
 * 文档清单与宿主路由表的差异默认只报告不阻断；加 --strict-docs（或 --strict）后，
 * 文档有宿主无、简写无法匹配、宿主有文档未列 三类差异均判为失败（CI 应使用该开关）。
 *
 * 用法：node scripts/check-api-contract.mjs [--require-app] [--strict-docs|--strict]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { repoPaths } from '@dsh-mobile/devtools/repo-root';
import { parseHostMobileRoutes } from './lib/mobile-route-table.mjs';

const PATHS = repoPaths();
/** 插件包根：宿主路由表与契约文档在包里。 */
const PLUGIN = PATHS.pluginRoot;
/** 仓库根：协议包与 App 在仓库层。 */
const ROOT = PATHS.root;
const HOST_TABLE = path.join(PLUGIN, 'lib', 'routes', 'mobile-api.js');
const PROTOCOL_TABLE = path.join(ROOT, 'packages', 'protocol', 'src', 'routes.js');
const DOC = path.join(PLUGIN, 'docs', 'mobile-api-contract.md');
const CLIENT = path.join(ROOT, 'apps', 'mobile', 'src', 'api', 'client.ts');
const REQUIRE_APP = process.argv.includes('--require-app');
const STRICT_DOCS = process.argv.includes('--strict-docs') || process.argv.includes('--strict');
const API_PREFIX = '/api/mobile/v1';
const require = createRequire(import.meta.url);

const errors = [];
const warnings = [];

function readIfExists(abs, label) {
  if (!fs.existsSync(abs)) {
    errors.push(`缺少 ${label}：${path.relative(ROOT, abs)}`);
    return null;
  }
  return fs.readFileSync(abs, 'utf8');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 把宿主动态路由（`:param` / `*`）或客户端模板转成匹配用正则。 */
function routePattern(route) {
  const parts = route.split(/:([A-Za-z0-9_]+)/g);
  let pattern = '';
  for (let i = 0; i < parts.length; i += 1) {
    if (i % 2 === 0) pattern += escapeRegExp(parts[i]).replace(/\\\*/g, '[^/]*');
    else pattern += '[^/]+';
  }
  return new RegExp(`^${pattern}$`);
}

function templatePattern(template) {
  const pieces = template.split(/\$\{[^}]*\}/g);
  return new RegExp(`^${pieces.map(escapeRegExp).join('[^/?#]+')}(?:\\?[^#]*)?$`);
}

function hostCovers(clientPath, hostRoutes) {
  if (hostRoutes.includes(clientPath)) return true;
  const candidate = routePattern(clientPath);
  return hostRoutes.some((hostRoute) => hostRoute.includes(':') && candidate.test(hostRoute));
}

function parseClientPaths(source) {
  const exact = new Set();
  const templates = new Set();
  // 覆盖普通字符串、模板字符串，以及 `${baseUrl}/api/mobile/v1/...` 这种带前缀的写法。
  const literals = /`([^`]*)`|'([^'\n]*)'|"([^"\n]*)"/g;
  for (const match of source.matchAll(literals)) {
    const content = match[1] ?? match[2] ?? match[3];
    if (!content) continue;
    const start = content.indexOf(`${API_PREFIX}/`);
    if (start < 0) continue;
    const raw = content.slice(start).split(/[?#]/)[0];
    if (raw.includes('${')) {
      templates.add(raw);
      continue;
    }
    const clean = raw.replace(/\/+$/, '');
    if (clean && clean !== API_PREFIX) exact.add(clean);
  }
  return { exact: [...exact].sort(), templates: [...templates].sort() };
}

function parseDocEndpoints(markdown, hostRoutes) {
  const start = markdown.search(/^##\s+4\.\s+端点清单/m);
  if (start < 0) return null;
  const tail = markdown.slice(start);
  const next = tail.slice(1).search(/^##\s+\d+\./m);
  const section = next > 0 ? tail.slice(0, next + 1) : tail;
  const text = section.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1\s*$/gm, '');
  const endpoints = new Set();
  const unresolved = new Set();
  let previousFull = null;
  const methodPrefix = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)(?:\s*\/\s*(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS))*\s+(?=\/)/;
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    let token = match[1].trim();
    token = token.replace(methodPrefix, '').trim();
    if (!token.startsWith('/')) continue;
    if (/[<>{}*]/.test(token)) continue;
    token = token.replace(/[.,;:)]+$/, '');
    if (token.startsWith(`${API_PREFIX}/`)) {
      endpoints.add(token);
      previousFull = token;
    } else if (token === API_PREFIX || token === `${API_PREFIX}/`) {
      continue;
    } else {
      // 文档里的简写可能相对 /api/mobile/v1，也可能接在上一条路径的父目录或本身后面。
      // 优先解析为「上一条路径所在目录的相对路径」（先查最近的父目录），再回落到 API 根；
      // 这样 `/git/repo` 后的 `/status` 会落到 `/git/status`，不会被根下的同名 `/status` 抢走。
      const candidates = [];
      if (previousFull) {
        let dir = previousFull;
        while (dir.length > API_PREFIX.length) {
          const slash = dir.lastIndexOf('/');
          if (slash <= 0) break;
          dir = dir.slice(0, slash);
          if (dir.length < API_PREFIX.length) break;
          candidates.push(`${dir}${token}`);
          if (dir === API_PREFIX) break;
        }
        candidates.push(`${previousFull}${token}`);
      }
      candidates.push(`${API_PREFIX}${token}`);
      const resolved = candidates.find((candidate) => hostRoutes.includes(candidate));
      if (resolved) {
        endpoints.add(resolved);
        previousFull = resolved;
      }
      else unresolved.add(`${token}（上一条：${previousFull ?? '无'}）`);
    }
  }
  return { endpoints: [...endpoints].sort(), unresolved: [...unresolved].sort() };
}

const hostSource = readIfExists(HOST_TABLE, '移动路由表');
const hostRecords = hostSource ? parseHostMobileRoutes(hostSource, { apiPrefix: API_PREFIX }) : { routes: [], issues: [] };
const hostRoutes = hostRecords.routes.map((row) => row.path);
const hostApiRoutes = hostRoutes.filter((route) => route.startsWith(`${API_PREFIX}/`));

if (hostSource && hostRoutes.length < 50) {
  errors.push(`只从 lib/routes/mobile-api.js 解析出 ${hostRoutes.length} 条移动路由，解析可能失效`);
}
for (const issue of hostRecords.issues) errors.push(`宿主路由解析异常：${issue}`);

// 协议侧路由表真源（由 scripts/sync-route-table.mjs 生成）与宿主源码双向对账。
let protocolRecords = [];
if (!fs.existsSync(PROTOCOL_TABLE)) {
  errors.push(`缺少协议路由表：${path.relative(ROOT, PROTOCOL_TABLE)}（先运行 node scripts/sync-route-table.mjs）`);
} else {
  let protocolTable = null;
  try {
    protocolTable = require(PROTOCOL_TABLE);
  } catch (error) {
    errors.push(`协议路由表加载失败（${path.relative(ROOT, PROTOCOL_TABLE)}）：${error.message}`);
  }
  if (protocolTable) {
    const shapeOk = protocolTable.API_PREFIX === API_PREFIX
      && Array.isArray(protocolTable.MOBILE_ROUTES)
      && Array.isArray(protocolTable.MOBILE_ROUTE_PATHS)
      && Array.isArray(protocolTable.PUBLIC_MOBILE_ROUTE_PATHS)
      && typeof protocolTable.isRegisteredRoute === 'function';
    if (!shapeOk) {
      errors.push('协议路由表导出形状不符合预期（需要 API_PREFIX/MOBILE_ROUTES/MOBILE_ROUTE_PATHS/PUBLIC_MOBILE_ROUTE_PATHS/isRegisteredRoute）');
    }
    const seen = new Set();
    for (const row of protocolTable.MOBILE_ROUTES || []) {
      if (!row || typeof row.path !== 'string' || (row.auth !== 'anonymous' && row.auth !== 'guarded')) {
        errors.push(`协议路由表存在非法路由项：${JSON.stringify(row)}`);
        continue;
      }
      if (!row.path.startsWith(`${API_PREFIX}/`)) {
        errors.push(`协议路由表包含非移动路径：${row.path}`);
        continue;
      }
      if (seen.has(row.path)) {
        errors.push(`协议路由表存在重复路径：${row.path}`);
        continue;
      }
      seen.add(row.path);
      protocolRecords.push({ path: row.path, auth: row.auth });
    }
    if (protocolTable.MOBILE_ROUTES.length !== protocolRecords.length) {
      errors.push(`协议路由表有效路由数（${protocolRecords.length}）与 MOBILE_ROUTES（${protocolTable.MOBILE_ROUTES.length}）不一致`);
    }
    if (protocolRecords.length < 50) {
      errors.push(`协议路由表只包含 ${protocolRecords.length} 条移动路由，解析/生成可能失效`);
    }
    const derivedPaths = protocolRecords.map((row) => row.path);
    const declaredPaths = Array.from(protocolTable.MOBILE_ROUTE_PATHS || []);
    if (JSON.stringify(declaredPaths) !== JSON.stringify(derivedPaths)) {
      errors.push('协议路由表 MOBILE_ROUTE_PATHS 与 MOBILE_ROUTES 不一致');
    }
    const declaredPublic = Array.from(protocolTable.PUBLIC_MOBILE_ROUTE_PATHS || []);
    const derivedPublic = protocolRecords.filter((row) => row.auth === 'anonymous').map((row) => row.path);
    if (JSON.stringify(declaredPublic) !== JSON.stringify(derivedPublic)) {
      errors.push('协议路由表 PUBLIC_MOBILE_ROUTE_PATHS 与 anonymous 路由不一致');
    }
    if (typeof protocolTable.isRegisteredRoute === 'function' && protocolRecords.length > 0
      && (protocolTable.isRegisteredRoute(protocolRecords[0].path) !== true
        || protocolTable.isRegisteredRoute('/api/mobile/v1/__not-a-route__') !== false)) {
      errors.push('协议路由表 isRegisteredRoute 行为异常');
    }
  }
}

if (hostRecords.routes.length && protocolRecords.length) {
  const hostByPath = new Map(hostRecords.routes.map((row) => [row.path, row.auth]));
  const protocolByPath = new Map(protocolRecords.map((row) => [row.path, row.auth]));
  const missingInProtocol = [...hostByPath.keys()].filter((route) => !protocolByPath.has(route)).sort();
  const extraInProtocol = [...protocolByPath.keys()].filter((route) => !hostByPath.has(route)).sort();
  const authMismatch = [...hostByPath.keys()]
    .filter((route) => protocolByPath.has(route) && protocolByPath.get(route) !== hostByPath.get(route))
    .sort()
    .map((route) => `${route}（宿主 ${hostByPath.get(route)} / 协议 ${protocolByPath.get(route)}）`);
  if (missingInProtocol.length) {
    errors.push(`宿主已注册但协议路由表缺失（请运行 node scripts/sync-route-table.mjs）：${missingInProtocol.join('、')}`);
  }
  if (extraInProtocol.length) {
    errors.push(`协议路由表有但宿主未注册（请运行 node scripts/sync-route-table.mjs）：${extraInProtocol.join('、')}`);
  }
  if (authMismatch.length) {
    errors.push(`协议路由表与宿主鉴权档不一致（请运行 node scripts/sync-route-table.mjs）：${authMismatch.join('、')}`);
  }
}

// App 路径按协议路由表（协议侧真源）覆盖；协议表缺失或无有效项时退回宿主解析结果。
const canonicalRoutes = protocolRecords.length ? protocolRecords.map((row) => row.path) : hostRoutes;

// App 客户端路径对账
let clientInfo = null;
if (!fs.existsSync(CLIENT)) {
  const message = '找不到 apps/mobile/src/api/client.ts（app 尚未入库/独立检出），跳过 App 路径对账';
  if (REQUIRE_APP) errors.push(message);
  else warnings.push(message);
} else {
  clientInfo = parseClientPaths(fs.readFileSync(CLIENT, 'utf8'));
  if (clientInfo.exact.length < 30) {
    errors.push(`只从 apps/mobile/src/api/client.ts 解析出 ${clientInfo.exact.length} 条路径，解析可能失效`);
  }
  if (canonicalRoutes.length) {
    for (const clientPath of clientInfo.exact) {
      if (!hostCovers(clientPath, canonicalRoutes)) {
        errors.push(`App 会打但宿主/协议路由表未注册（真机必然 404）：${clientPath}`);
      }
    }
    for (const template of clientInfo.templates) {
      const re = templatePattern(template);
      if (!canonicalRoutes.some((hostRoute) => re.test(hostRoute))) {
        errors.push(`App 模板路径没有匹配到任何宿主/协议路由表路由：${template}`);
      }
    }
  }
}

// 文档端点清单对账（存量差异只报告）
let docInfo = null;
if (!fs.existsSync(DOC)) {
  warnings.push('docs/mobile-api-contract.md 不存在，跳过文档端点清单对账');
} else {
  const docEndpoints = parseDocEndpoints(fs.readFileSync(DOC, 'utf8'), hostApiRoutes);
  if (docEndpoints === null) {
    warnings.push('docs/mobile-api-contract.md 没有「4. 端点清单」章节，跳过端点清单对账');
  } else {
    const hostSet = new Set(hostApiRoutes);
    const docSet = new Set(docEndpoints.endpoints);
    const staleInDoc = docEndpoints.endpoints.filter((endpoint) => !hostSet.has(endpoint));
    const missingInDoc = hostApiRoutes.filter((endpoint) => !docSet.has(endpoint));
    docInfo = {
      total: docEndpoints.endpoints.length,
      staleInDoc,
      missingInDoc,
      unresolved: docEndpoints.unresolved,
    };
    const docDiffCount = staleInDoc.length + docEndpoints.unresolved.length + missingInDoc.length;
    if (docDiffCount > 0) {
      const parts = [];
      if (staleInDoc.length) {
        parts.push(`完整路径但宿主未注册（${staleInDoc.length} 条）：${staleInDoc.join('、')}`);
      }
      if (docEndpoints.unresolved.length) {
        parts.push(`简写路径未能匹配任何宿主路由（${docEndpoints.unresolved.length} 条）：${docEndpoints.unresolved.join('、')}`);
      }
      if (missingInDoc.length) {
        parts.push(`宿主已注册但文档未列（${missingInDoc.length} 条）：${missingInDoc.join('、')}`);
      }
      const lines = `文档端点清单与宿主路由不一致：\n${parts.map((part) => `    - ${part}`).join('\n')}`;
      if (STRICT_DOCS) errors.push(lines);
      else warnings.push(`${lines}\n    （文档漂移，非阻断；可用 --strict-docs 或 --strict 判红）`);
    }
  }
}

process.stdout.write('移动 API 契约对账：\n');
process.stdout.write(
  `  宿主路由：${hostRoutes.length} 条（/api/mobile/v1/... ${hostApiRoutes.length} 条 + 根级别名 ${hostRoutes.length - hostApiRoutes.length} 条）\n`,
);
process.stdout.write(
  `  协议路由表：${protocolRecords.length} 条（path/auth 与宿主 ${hostRoutes.length && protocolRecords.length ? '已对账' : '未完成对账'}）\n`,
);
if (clientInfo) {
  const templateMatched = clientInfo.templates.filter((template) => {
    const re = templatePattern(template);
    return canonicalRoutes.some((hostRoute) => re.test(hostRoute));
  }).length;
  process.stdout.write(
    `  App client.ts 路径：${clientInfo.exact.length} 条字面量 + ${clientInfo.templates.length} 条模板（模板命中宿主 ${templateMatched}/${clientInfo.templates.length}）\n`,
  );
} else {
  process.stdout.write('  App client.ts 路径：未检查（app 缺失）\n');
}
if (docInfo) {
  process.stdout.write(
    `  文档端点清单：解析 ${docInfo.total} 条；文档有宿主无 ${docInfo.staleInDoc.length + docInfo.unresolved.length} 条；宿主有文档未列 ${docInfo.missingInDoc.length} 条\n`,
  );
}
for (const message of warnings) process.stdout.write(`  ! ${message}\n`);
if (errors.length) {
  process.stderr.write(`移动 API 契约对账失败（${errors.length} 项）：\n`);
  for (const message of errors) process.stderr.write(`  - ${message}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('✔ 移动 API 契约对账通过（严重项 0）\n');
}
