import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const archifyCli = 'modules/archify/skills/archify/bin/cli'

// modules/* 互不依赖（modules/README.md 的约定）。每个模块一条规则：
// 从该模块出发、目标落在 modules/ 但不在本模块内 → 越界。
// 模块目录在运行时按仓库根现读，M2+ 新增模块自动生效；没有模块时规则集为空。
const modulesDir = path.join(rootDir, 'modules')
const moduleNames = fs.existsSync(modulesDir)
  ? fs
      .readdirSync(modulesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort()
  : []
const moduleRules = moduleNames.map((name) => ({
  name: `module-no-cross-import-${name}`,
  severity: 'error',
  comment: `模块 ${name} 不许 import 其它模块；模块之间只能通过 type:shared 共享件协作。`,
  from: { path: `^modules/${escapeRegex(name)}/` },
  to: { path: '^modules/', pathNot: `^modules/${escapeRegex(name)}/` },
}))

/**
 * 全仓依赖边界检查（dependency-cruiser）。
 *
 * 从旧 archify 包的 .dependency-cruiser.mjs 提炼而来（旧包已删，配置留在 tools/），规则扩到
 * `packages/`、`modules/`、`libs/`（不存在的目录由调用方跳过）。
 *
 * 只保留「越界即错」的规则：无环、宿主⇄浏览器不互引、shared 保持纯、浏览器不引 node 内置。
 *
 * 路径约定（两条跑法共用一份规则）：
 *   - 全仓：`depcruise -C --config tools/depcruise.config.mjs packages modules libs`
 *     路径相对仓库根，如 `modules/archify/src/host/http.ts`；
 *   - archify 包内：`depcruise -C --config .dependency-cruiser.mjs lib src`
 *     路径相对包根，如 `src/host/http.ts`、`lib/...`（build 产物）。
 * 所以层路径都用 `(^|/)` 前缀，两套路径都能命中。
 */
export default {
  forbidden: [
    ...moduleRules,
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        '第一方循环依赖一律报错；原样上游资产只按已知环的完整成员登记。',
      from: {},
      to: { circular: true },
    },
    {
      name: 'host-not-to-client',
      severity: 'error',
      comment: '宿主层不许依赖浏览器层。',
      // 宿主层：src/host/、包内手写 lib/、根上的 host.js。
      // 浏览器层：client/ 或 web/ 目录、根上的 client.js。
      from: { path: '(^|/)(src/host|lib)/|(^|/)host\\.js$' },
      to: { path: '(^|/)(client|web)/|(^|/)client\\.js$' },
    },
    {
      name: 'client-not-to-host',
      severity: 'error',
      comment: '浏览器层不许依赖宿主层。',
      from: { path: '(^|/)(client|web)/|(^|/)client\\.js$' },
      to: { path: '(^|/)(src/host|lib)/|(^|/)host\\.js$' },
    },
    {
      name: 'shared-stays-pure',
      severity: 'error',
      comment: 'shared 层是公共纯逻辑，不许回头依赖宿主层或浏览器层。',
      // from 含 src/shared/（archify 等模块）与 shared/。
      // to 的 pathNot 保证 shared 之间互相 import 不算越界。
      from: { path: '(^|/)shared/' },
      to: {
        path: '(^|/)(src/host|lib|client|web)/|(^|/)(client|host)\\.js$',
        pathNot: '(^|/)shared/',
      },
    },
    {
      name: 'client-no-node-builtin',
      severity: 'error',
      comment: '浏览器产物里出现 node 内置模块（或 node:*）会在运行期炸。',
      from: { path: '(^|/)(client|web)/|(^|/)client\\.js$' },
      to: {
        // node 内置及子路径（fs/promises、path/posix 等）；depcruise 会把 node: 归一掉。
        path: '^(node:)?(fs|path|os|child_process|crypto|url)(/|$)',
        dependencyTypes: ['core'],
      },
    },
  ],
  options: {
    // 不启用 git 缓存：工作树可能还没 init，缓存探测会直接失败
    cache: false,
    // Archify v3.5.0 官方发布包：只登记这一个上游动态 import 环，不排除发布目录或一方源码。
    knownViolations: [
      {
        type: 'cycle',
        from: `${archifyCli}/dispatch.mjs`,
        to: `${archifyCli}/investigation-command.mjs`,
        rule: { name: 'no-circular', severity: 'error' },
        cycle: ['investigation-command.mjs', 'dispatch.mjs'].map((file) => ({
          name: `${archifyCli}/${file}`,
          dependencyTypes: ['local', 'dynamic-import'],
        })),
      },
    ],
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    // 构建产物 / 生成物 / 依赖目录：不参与分析。
    // 全仓跑法排除装配包的 tsdown 产物（packages/dsh-harness/{lib,dist}）；
    // 其它包的 lib/ 是手写宿主源码，不在排除里。
    exclude: {
      path:
        '(^|/)(node_modules|dist|build|coverage|\\.nx|\\.git)/' +
        '|^lib/' +
        '|^packages/dsh-harness/(lib|dist)/',
    },
  },
}
