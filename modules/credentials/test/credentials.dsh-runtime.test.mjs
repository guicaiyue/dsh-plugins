// modules/credentials/test/credentials.dsh-runtime.test.mjs
// 「DSH 装在哪」与「DSH 依赖缺不缺」的显式控制：
//   1. 四种来源（DSH_BIN 直接指 lib/bin.js / K13_DSH_BIN 指软链 / PATH 上的 npm 垫片 / 垫片卡）
//      必须统一解析到**同一个** DSH 安装（lib/bin.js + 包目录 + node_modules 根）；
//   2. 解析不到时**明确失败**（点名每个来源），不猜路径、不静默换一份 DSH；
//   3. `DSH_MODULE_ROOT` 是权威根：设了它就只认它那一份，所以测试能把「缺依赖」钉死，
//      **不会**因为机器上装着真 DSH 就加载真实 `@deepseek-ai/dsh-credentials-local`
//      （加载真模块后假 ctx 没有 `isolate()`，会把用例变成 TypeError，见 E2.md 的 cred-exact.log）；
//   4. 本地后端在假 ctx 上给明确错误，而不是 TypeError。
// 不需要启动 DSH；只有「真实 DSH 对照」这一条需要本机/CI 装了 DSH（缺了明确失败，不 skip）。
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'

import {
  DSH_BIN_ENVS,
  MODULE_ROOT_ENV,
  clearDshModuleCache,
  importDshModule,
  resolveDshInstall,
  resolveDshModuleUrl,
} from '../src/host/dsh-modules.ts'
import { createLocalBackend } from '../src/host/backends.ts'
import { createCredentialNotifier } from '../src/host/notifier.ts'

const logger = { warn: () => {} }
const notifier = createCredentialNotifier({ events: { dispatch: () => [] } }, logger)

/**
 * 造一个「假的 DSH 安装」：三种可执行文件形态 + 真正的 `lib/bin.js` 路径形状。
 *
 *   <prefix>/lib/node_modules/@deepseek-ai/dsh/lib/bin.js   真入口（.js）
 *   <prefix>/bin/dsh                                        npm 全局垫片（普通文件，不是软链）
 *   <prefix>/bin/dsh-symlink                                指向 lib/bin.js 的软链（npm 的另一种布局）
 */
async function makeDshInstall(root) {
  const binJs = path.join(root, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  await mkdir(path.dirname(binJs), { recursive: true })
  await writeFile(binJs, '#!/usr/bin/env node\n// stub DSH entry (fixture)\n', 'utf8')
  await mkdir(path.join(root, 'bin'), { recursive: true })
  const shim = path.join(root, 'bin', 'dsh')
  await writeFile(shim, `#!/bin/sh\nexec /usr/bin/node "${binJs}" "$@"\n`, 'utf8')
  await chmod(shim, 0o755)
  const link = path.join(root, 'bin', 'dsh-symlink')
  await symlink(binJs, link)
  return { binJs, shim, link, packageDir: path.dirname(path.dirname(binJs)) }
}

test('四种来源统一解析到同一个 DSH 安装（直接 lib/bin.js / K13_DSH_BIN 软链 / PATH 垫片 / 垫片本身）', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-install-'))
  try {
    const fixture = await makeDshInstall(root)
    const expectedBin = await realpath(fixture.binJs)

    const fromDshBin = resolveDshInstall({ DSH_BIN: fixture.binJs, PATH: '' })
    assert.equal(fromDshBin.install?.bin, expectedBin, 'DSH_BIN 直接指 lib/bin.js 要归一')
    // bin.js 在 `<安装>/lib/node_modules/@deepseek-ai/dsh/lib/` 下：包目录是上两级，根是包目录的上一级。
    assert.equal(fromDshBin.install?.packageDir, path.dirname(path.dirname(expectedBin)))
    assert.equal(fromDshBin.install?.root, path.dirname(path.dirname(path.dirname(expectedBin))))
    assert.equal(fromDshBin.install?.source, 'DSH_BIN')

    const fromK13 = resolveDshInstall({ K13_DSH_BIN: fixture.link, PATH: '' })
    assert.equal(fromK13.install?.bin, expectedBin, 'K13_DSH_BIN 指软链要 realpath 到同一个 bin.js')
    assert.equal(fromK13.install?.source, 'K13_DSH_BIN')
    assert.equal(fromK13.install?.root, fromDshBin.install?.root, '同一个安装 → 同一个 node_modules 根')

    const fromPath = resolveDshInstall({ PATH: `${path.join(root, 'bin')}${path.delimiter}/usr/bin` })
    assert.equal(fromPath.install?.bin, expectedBin, 'PATH 上的 npm 垫片要解析到同一份 bin.js')
    assert.equal(fromPath.install?.source, 'PATH 上的 dsh')
    assert.equal(fromPath.install?.root, fromDshBin.install?.root)

    const fromShim = resolveDshInstall({ DSH_BIN: fixture.shim, PATH: '' })
    assert.equal(fromShim.install?.bin, expectedBin, '包装脚本/垫片本身也要认')
    assert.equal(fromShim.install?.root, fromDshBin.install?.root)

    // 四个来源给出的安装根必须一致：这是「统一解析」的可判定形式。
    const roots = [fromDshBin, fromK13, fromPath, fromShim].map((probe) => probe.install?.root)
    assert.equal(new Set(roots).size, 1, `四种来源给出的根必须一致：${JSON.stringify(roots)}`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('解析不到 DSH 时点名每个来源、明确失败（不猜路径、不静默换一份）', () => {
  const probe = resolveDshInstall({ DSH_BIN: '/nonexistent/dsh-xyz/bin.js', K13_DSH_BIN: '/nonexistent/k13', PATH: '' })
  assert.equal(probe.install, undefined)
  assert.match(String(probe.error), /DSH_BIN=.*不存在/)
  assert.match(String(probe.error), /K13_DSH_BIN=.*不存在/)
  assert.match(String(probe.error), /PATH 上没有 dsh/)
})

test('Shebang 之外的普通文件不是 DSH：明确报错而不是当入口用', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-not-dsh-'))
  try {
    const file = path.join(root, 'not-dsh.sh')
    await writeFile(file, '#!/bin/sh\necho hello\n', 'utf8')
    const probe = resolveDshInstall({ DSH_BIN: file, PATH: '' })
    assert.equal(probe.install, undefined)
    assert.match(String(probe.error), /不是 DSH 的 lib\/bin\.js/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test(`DSH 依赖解析：${MODULE_ROOT_ENV} 是权威根，缺依赖不会去加载真实 DSH 的模块`, async () => {
  // 「真实 DSH 对照」需要本机/CI 装了 DSH：缺了明确失败（与 self-check 用例同一口径，不许 skip）。
  const real = resolveDshInstall(process.env)
  assert.ok(
    real.install !== undefined,
    `找不到 DSH 运行时（${real.error}）：请 \`npm i -g @deepseek-ai/dsh\`，或用 ${DSH_BIN_ENVS.join(' / ')} 指到 ` +
      '@deepseek-ai/dsh/lib/bin.js。本用例要证明「真模块在场时也不会被加载」，缺 DSH 时明确失败、不 skip。',
  )
  const moduleName = '@deepseek-ai/dsh-credentials-local'

  // 没有权威根时，真 DSH 的那一份是**能**解析到的 —— 这就是为什么必须显式控制。
  const withoutPin = process.env[MODULE_ROOT_ENV]
  delete process.env[MODULE_ROOT_ENV]
  try {
    const realUrl = resolveDshModuleUrl(moduleName)
    assert.ok(
      realUrl !== undefined,
      `真 DSH（${real.install?.bin}）里应当能解析到 ${moduleName}；解析不到说明对照前提不成立`,
    )
    assert.ok(
      String(realUrl).startsWith(pathToFileURL(real.install?.root ?? '').href.split('/').slice(0, -1).join('/')),
      `真实解析结果必须落在 DSH 安装里：${realUrl}`,
    )
  } finally {
    if (withoutPin !== undefined) process.env[MODULE_ROOT_ENV] = withoutPin
  }

  // 钉一个空桩目录作权威根：同一个模块名解析不到，也不会去 trait 真 DSH 的模块。
  const stubRoot = await mkdtemp(path.join(tmpdir(), 'dsh-module-stub-'))
  const previous = process.env[MODULE_ROOT_ENV]
  process.env[MODULE_ROOT_ENV] = stubRoot
  try {
    assert.equal(
      resolveDshModuleUrl(moduleName),
      undefined,
      `${MODULE_ROOT_ENV}=桩目录时 ${moduleName} 必须解析不到（不许回落到真 DSH 或 node_modules 顶层 hoist）`,
    )
    await assert.rejects(
      () => importDshModule(moduleName),
      (error) => {
        assert.match(String(error.message), new RegExp(moduleName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
        assert.match(String(error.message), /cannot resolve dsh module/)
        assert.ok(
          String(error.message).includes(stubRoot),
          `错误要点名试过的根（桩目录 ${stubRoot}），实际：${error.message}`,
        )
        return true
      },
    )
  } finally {
    if (previous === undefined) delete process.env[MODULE_ROOT_ENV]
    else process.env[MODULE_ROOT_ENV] = previous
    clearDshModuleCache()
    await rm(stubRoot, { recursive: true, force: true })
  }
})

test('本地后端：假 ctx 没有 isolate() 时给明确错误（不是 TypeError）', async () => {
  // 用 data: URL 注入一个「模块存在、但没有真 ctx」的场景：这正是真 DSH 模块被加载时的形状。
  const fakeModule =
    'data:text/javascript,' +
    encodeURIComponent('export class LocalCredentialProvider { constructor() {} }\n')
  try {
    await assert.rejects(
      () => createLocalBackend({ ctx: {}, logger, notifier, localModule: fakeModule, dshHome: '/tmp/none' }),
      (error) => {
        assert.match(String(error.message), /ctx\.isolate\('credentials'\) is unavailable/)
        assert.doesNotMatch(String(error.message), /is not a function/)
        return true
      },
    )
  } finally {
    clearDshModuleCache()
  }
})
