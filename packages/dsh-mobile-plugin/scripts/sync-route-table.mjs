#!/usr/bin/env node
/**
 * 移动路由表单一真源同步：
 *   解析宿主 lib/routes/mobile-api.js 里注册的移动路由（route(...) / registerRoute({ path }) /
 *   registerUpgradeRoute({ path })），提取 path 与鉴权档，生成 packages/protocol/src/routes.js。
 *
 * 用法：
 *   node scripts/sync-route-table.mjs                 # 默认写回生成物
 *   node scripts/sync-route-table.mjs --write         # 显式写回生成物
 *   node scripts/sync-route-table.mjs --check [--strict]
 *     --check 与生成物逐字节比较，不一致非零退出；
 *     --strict 缺宿主路由表或解析异常时也非零退出（CI / quality 用）。
 *
 * 鉴权判定见 scripts/lib/mobile-route-table.mjs 文件头。
 */
import fs from 'node:fs';
import path from 'node:path';
import { repoPaths } from '@dsh-mobile/devtools/repo-root';
import { API_PREFIX, parseHostMobileRoutes, renderRouteTable } from './lib/mobile-route-table.mjs';

const PATHS = repoPaths();
/** 插件包根：宿主路由表在包里。 */
const PLUGIN = PATHS.pluginRoot;
/** 仓库根：生成的协议路由表在 packages/protocol。 */
const ROOT = PATHS.root;
const HOST_TABLE = path.join(PLUGIN, 'lib', 'routes', 'mobile-api.js');
const TARGET = path.join(ROOT, 'packages', 'protocol', 'src', 'routes.js');
const CHECK = process.argv.includes('--check');
const STRICT = process.argv.includes('--strict');

let failed = false;
function fail(message) {
  console.error(`✘ ${message}`);
  failed = true;
}

if (!fs.existsSync(HOST_TABLE)) {
  const message = `宿主移动路由表缺失：${path.relative(ROOT, HOST_TABLE)}`;
  if (STRICT) fail(message);
  else console.warn(`⚠ 跳过：${message}`);
} else {
  const source = fs.readFileSync(HOST_TABLE, 'utf8');
  const { routes, issues } = parseHostMobileRoutes(source, { apiPrefix: API_PREFIX });
  if (routes.length < 50) fail(`只解析出 ${routes.length} 条移动路由，解析可能失效`);
  for (const issue of issues) fail(issue);

  if (!failed) {
    const content = renderRouteTable(routes, API_PREFIX);
    const guarded = routes.filter((row) => row.auth === 'guarded').length;
    const anonymous = routes.length - guarded;
    if (CHECK) {
      if (!fs.existsSync(TARGET)) {
        fail(`缺少协议路由表：${path.relative(ROOT, TARGET)}，请运行 node scripts/sync-route-table.mjs`);
      } else if (fs.readFileSync(TARGET, 'utf8') !== content) {
        fail(`协议路由表与宿主路由不一致：${path.relative(ROOT, TARGET)}；请运行 node scripts/sync-route-table.mjs 更新`);
      } else {
        console.log(
          `协议路由表与宿主一致（${routes.length} 条：guarded ${guarded} / anonymous ${anonymous}；源：${path.relative(ROOT, HOST_TABLE)}；目标：${path.relative(ROOT, TARGET)}）`,
        );
      }
    } else {
      fs.mkdirSync(path.dirname(TARGET), { recursive: true });
      fs.writeFileSync(TARGET, content);
      console.log(
        `协议路由表已同步：${path.relative(ROOT, TARGET)}（${routes.length} 条：guarded ${guarded} / anonymous ${anonymous}；源：${path.relative(ROOT, HOST_TABLE)}）`,
      );
    }
  }
}

if (failed) process.exitCode = 1;
