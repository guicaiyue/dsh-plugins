// modules/credentials/test/credentials.self-check.test.mjs
// 门面自检：DSH 的 `credentials` 服务如果长出第 10 个抽象方法，门面转发就会有缺口。
// 这里直接读 DSH 包的类型声明（`@deepseek-ai/dsh-credentials`）核对 9 个方法清单，
// 并验证运行时「后端缺方法」的点名逻辑。
import assert from 'node:assert/strict'
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'

import {
  abstractMethodsInDeclaration,
  backendMethodNames,
  implementedCredentialMethods,
  missingCredentialMethods,
} from '../src/host/self-check.ts'
import { CREDENTIAL_METHODS, CREDENTIAL_WRITE_METHODS } from '../src/host/types.ts'
import { resolveDshCredentialsDeclaration } from '../src/host/dsh-modules.ts'

const require = createRequire(import.meta.url)

/**
 * DSH 运行时 `lib/bin.js` 的解析顺序（与 K13 / `check-isolated.mjs` 同一约定）：
 *   1. `DSH_BIN`、`K13_DSH_BIN`（显式指定优先）；
 *   2. PATH 上的 `dsh`（CI 里 `npm i -g @deepseek-ai/dsh@0.3.0-rc.1` 之后就是它）；
 *   3. 都没有 → **明确失败**并提示安装，不许静默 skip（关键用例缺依赖不能算通过）。
 * 不是写死开发机的 `/home/xirizhi/work/upstream/dsh/...`：CI runner 上没有那棵树。
 *
 * **自检必须读 DSH 运行时自带那份** `@deepseek-ai/dsh-credentials` 声明：
 * 工作树 `node_modules` 顶层 hoist 的是 `dsh-mobile-plugin` 带进来的旧版（`0.1.1-rc.2`），
 * DSH 运行时是 `0.3.0-rc.1`；读 hoist 的那份，DSH 升级长出新抽象方法时这里不会红。
 */
function isJsEntry(file) {
  return /\.(?:[cm]?)js$/i.test(file)
}

/**
 * 把「`dsh` 可执行文件」解析成真正的 `@deepseek-ai/dsh/lib/bin.js`。
 *
 * `command -v dsh` 可能给三种东西，都要认：
 *   - 直接就是 Node 入口（`.js`/`.mjs`/`.cjs`，含 npm 建的符号链接）；
 *   - npm 全局布局的垫片（`<prefix>/bin/dsh`，不是符号链接）→ `<prefix>/lib/node_modules/@deepseek-ai/dsh/lib/bin.js`；
 *   - 包装脚本（本机 `~/.local/bin/dsh` 就是 `exec /usr/bin/node …/lib/bin.js` 的壳）→ 从脚本正文里取 bin.js。
 * 返回 `{ bin }` 或 `{ error }`；解析不出来不猜路径，交给调用方明确失败。
 */
function resolveDshEntry(candidate, label) {
  let real
  try {
    real = realpathSync(candidate)
  } catch (error) {
    return { error: `${label}=${candidate} 不存在（${error.code ?? error.message}）` }
  }
  if (isJsEntry(real)) return { bin: real }
  const npmLayout = path.resolve(
    path.dirname(real),
    '..',
    'lib',
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'lib',
    'bin.js',
  )
  if (existsSync(npmLayout)) return { bin: npmLayout }
  try {
    const text = readFileSync(real, 'utf8')
    const match = text.match(/[^\s"'`]+[\\/]lib[\\/]bin\.js/)
    if (match !== null) {
      const fromScript = path.resolve(match[0])
      if (existsSync(fromScript)) return { bin: fromScript }
    }
  } catch {
    // 读不了 / 不是文本：继续报错，不猜。
  }
  return { error: `${label}=${candidate}（realpath=${real}）不是 DSH 的 lib/bin.js，也找不到对应的安装目录` }
}

/** PATH 上第一个可执行的 `dsh`（没有返回 null）。 */
function dshOnPath() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (dir === '') continue
    const candidate = path.join(dir, 'dsh')
    try {
      accessSync(candidate, constants.X_OK)
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // 不是可执行文件，换下一个目录。
    }
  }
  return null
}

const DSH_BIN = (() => {
  for (const name of ['DSH_BIN', 'K13_DSH_BIN']) {
    const raw = process.env[name]
    if (typeof raw !== 'string' || raw.trim() === '') continue
    const resolved = resolveDshEntry(path.resolve(raw.trim()), name)
    if (resolved.bin !== undefined) return resolved.bin
    throw new Error(
      `${resolved.error}；请用 \`npm i -g @deepseek-ai/dsh@0.3.0-rc.1\` 安装 DSH，或把 ${name} 指向 @deepseek-ai/dsh/lib/bin.js`,
    )
  }
  const found = dshOnPath()
  const resolved = found === null ? null : resolveDshEntry(found, 'PATH 上的 dsh')
  if (resolved !== null && resolved.bin !== undefined) return resolved.bin
  throw new Error(
    `找不到 DSH 运行时（${resolved?.error ?? 'PATH 上没有 dsh'}）：请先 \`npm i -g @deepseek-ai/dsh@0.3.0-rc.1\`（CI 的 Install locked DSH runtime 步骤），或用 DSH_BIN / K13_DSH_BIN 指定 @deepseek-ai/dsh/lib/bin.js。本用例是凭证门面的关键自检，缺依赖时明确失败、不许 skip。`,
  )
})()

// 显式指定 DSH 安装位置（`resolveRoots()` 让显式变量优先于 argv[1]，见 dsh-modules.ts）。
process.env.DSH_MODULE_ROOT = DSH_BIN

/** DSH 运行时自带那份 `CredentialProvider` 类型声明文件路径。 */
function dshCredentialsTypes() {
  const declaration = resolveDshCredentialsDeclaration()
  assert.ok(
    declaration !== undefined,
    `找不到 DSH 运行时的 @deepseek-ai/dsh-credentials 类型声明（DSH_BIN=${DSH_BIN}）；用 DSH_BIN / K13_DSH_BIN 指定本机 DSH 安装`,
  )
  return declaration
}

test('自检读的是 DSH 运行时自带那份声明（同版本、不是 node_modules 顶层 hoist）', () => {
  const declaration = dshCredentialsTypes()
  const dshNodeModules = path.resolve(path.dirname(DSH_BIN), '../../..')
  assert.ok(
    declaration.startsWith(dshNodeModules + path.sep),
    `声明必须来自 DSH 安装目录（${dshNodeModules}），实际 ${declaration}`,
  )
  const credentialsPkg = JSON.parse(readFileSync(path.resolve(declaration, '../../..', 'package.json'), 'utf8'))
  const dshPkg = JSON.parse(readFileSync(path.resolve(DSH_BIN, '../../package.json'), 'utf8'))
  assert.equal(credentialsPkg.version, dshPkg.version, '声明与 DSH 运行时必须是同一个版本')

  let hoisted = null
  try {
    hoisted = require.resolve('@deepseek-ai/dsh-credentials/package.json')
  } catch {
    hoisted = null
  }
  if (hoisted !== null) {
    assert.notEqual(
      path.resolve(declaration),
      path.resolve(path.dirname(hoisted), 'lib', 'types', 'index.d.ts'),
      '不能读工作树 hoist 的那一份（必须是 DSH 运行时自带的）',
    )
  }
})

test('DSH 抽象类的方法面与门面转发的 9 个方法一致（DSH 加第 10 个方法时这里会红）', () => {
  const source = readFileSync(dshCredentialsTypes(), 'utf8')
  const abstract = abstractMethodsInDeclaration(source)
  assert.deepEqual(
    abstract,
    [...CREDENTIAL_METHODS],
    'DSH 的 credentials 抽象方法变了：门面要补转发（facade.ts 的 CREDENTIAL_METHODS）与事件/自检',
  )
})

test('9 个方法名就是 DSH 的接口面：4 个写方法在前面的清单里', () => {
  assert.deepEqual([...CREDENTIAL_METHODS], [
    'resolve',
    'describe',
    'set',
    'unset',
    'readRecord',
    'describeRecord',
    'listRecords',
    'modifyRecord',
    'deleteRecord',
  ])
  assert.deepEqual([...CREDENTIAL_WRITE_METHODS], ['set', 'unset', 'modifyRecord', 'deleteRecord'])
})

test('abstractMethodsInDeclaration 只认 abstract 方法声明', () => {
  const source = [
    'export declare abstract class CredentialProvider extends Service {',
    '    constructor(ctx: Context);',
    '    abstract resolve(ref: CredentialRef): Promise<unknown>;',
    '    abstract rotate(ref: CredentialRef): Promise<void>;',
    '    protected notifyUpdated(ref: CredentialRef): void;',
    '}',
  ].join('\n')
  assert.deepEqual(abstractMethodsInDeclaration(source), ['resolve', 'rotate'])
  assert.deepEqual(abstractMethodsInDeclaration(''), [])
})

test('missingCredentialMethods 点名缺少的接口方法（不是等消费者撞 TypeError）', () => {
  const complete = Object.fromEntries(CREDENTIAL_METHODS.map((name) => [name, () => {}]))
  assert.deepEqual(missingCredentialMethods(complete), [])
  const partial = { ...complete }
  delete partial.set
  delete partial.deleteRecord
  assert.deepEqual(missingCredentialMethods(partial), ['set', 'deleteRecord'])
  assert.deepEqual(missingCredentialMethods({ resolve: 'not-a-function' }), CREDENTIAL_METHODS)
  assert.deepEqual(missingCredentialMethods(null), [...CREDENTIAL_METHODS])
})

test('backendMethodNames / implementedCredentialMethods 反映真实原型链', () => {
  class Backend {
    resolve() {}
    set() {}
  }
  const instance = new Backend()
  assert.deepEqual(backendMethodNames(instance).sort(), ['resolve', 'set'])
  assert.deepEqual(implementedCredentialMethods(instance).sort(), ['resolve', 'set'])
  assert.deepEqual(backendMethodNames(null), [])
})
