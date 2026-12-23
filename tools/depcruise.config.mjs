import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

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
 * 从 packages/dsh-archify-projects/.dependency-cruiser.mjs 提炼而来，规则扩到
 * `packages/`、`apps/`、`modules/`、`libs/`（不存在的目录由调用方跳过）。
 *
 * 只保留「越界即错」的规则：无环、宿主⇄浏览器不互引、shared 保持纯、浏览器不引 node 内置。
 *
 * 路径约定（两条跑法共用一份规则）：
 *   - 全仓：`depcruise -C --config tools/depcruise.config.mjs packages apps modules libs`
 *     路径相对仓库根，如 `packages/dsh-archify-projects/src/host/http.ts`；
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
        '循环依赖一律不许。唯一存量豁免：packages/dsh-mobile-plugin/lib/shell/device-ota.js ' +
        '↔ manager.js 的既有互相 import（不是本包引入，修它要动 dsh-mobile-plugin 源码，' +
        '超出 K9 地界；已记 docs/plan/worklog/k9/BLOCKED.md）。除此之外的循环仍然报错。',
      from: {
        // 锚定到仓库根的两个精确路径：其它包（如 libs/…/lib/shell/）里的同名文件不在豁免内。
        pathNot: '^packages/dsh-mobile-plugin/lib/shell/(device-ota|manager)\\.js$',
      },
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
      // from 含 src/shared/（archify）、包根 shared/（remote-engine）、lib/shared/（mobile-plugin）。
      // to 的 pathNot 保证 shared 之间互相 import 不算越界（例如 lib/shared/* 内部互引）。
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
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    // 构建产物 / 生成物 / 依赖目录：不参与分析。
    // `^lib/` 只在包内跑法（cwd=包根）命中 archify 的 build 产物；
    // 全仓跑法用 `^packages/dsh-archify-projects/lib/` 精确排除（其它包的 lib/ 是手写宿主源码）。
    exclude: {
      path:
        '(^|/)(node_modules|dist|build|coverage|\\.nx|\\.git)/' +
        '|^lib/' +
        '|^packages/dsh-harness/(lib|dist)/' +
        '|^packages/dsh-archify-projects/lib/' +
        '|^apps/mobile/(android|ios)/',
    },
  },
}
