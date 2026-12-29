#!/usr/bin/env node
// tools/selftest —— M1/K1 新配置的自检入口。
//
// 每组都真的调用对应工具（tsc / eslint / ast-grep / playwright / ts-morph），
// 好样例必须通过、坏样例必须报错，不做文本 grep 式假自检。
//
// 用法：pnpm -s nx run workspace-tools:selftest
// 或直接：node tools/selftest/run.mjs
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { Project, ts } from 'ts-morph'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const binDir = path.join(rootDir, 'node_modules', '.bin')

class SelftestError extends Error {}

function assert(condition, message) {
  if (!condition) throw new SelftestError(message)
}

function run(bin, args, { allowFailure = false } = {}) {
  const binPath = path.join(binDir, bin)
  assert(existsSync(binPath), `找不到可执行文件：${binPath}`)
  const result = spawnSync(binPath, args, {
    cwd: rootDir,
    encoding: 'utf8',
    env: process.env,
  })
  if (result.error) throw new SelftestError(`${bin} 启动失败：${result.error.message}`)
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (!allowFailure && result.status !== 0) {
    throw new SelftestError(`${bin} ${args.join(' ')} 退出码 ${result.status}\n${output}`)
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', output }
}

const fixture = (...parts) => path.join(rootDir, 'tools', 'selftest', 'fixtures', ...parts)

// tsc 在这些 fixture 目录里不该产出任何编译物（noEmit 生效）。
const emittedFiles = (dir) =>
  readdirSync(dir).filter((name) => /\.(?:js|mjs|cjs|jsx|d\.ts|map)$/.test(name))

const groups = [
  {
    name: '1. tsconfig 预设（tsconfig.harness.json）',
    async run() {
      const goodConfig = fixture('tsconfig-good', 'tsconfig.json')
      const badConfig = fixture('tsconfig-bad', 'tsconfig.json')

      const good = run('tsc', ['-p', goodConfig])
      assert(good.status === 0, `好样例应当通过，实际退出码 ${good.status}`)

      const bad = run('tsc', ['-p', badConfig], { allowFailure: true })
      assert(bad.status !== 0, '坏样例应当报错，实际通过')
      for (const code of ['TS1484', 'TS2322', 'TS2375', 'TS1205']) {
        assert(
          bad.output.includes(code),
          `坏样例输出缺少 ${code}（noUncheckedIndexedAccess / exactOptionalPropertyTypes / verbatimModuleSyntax / isolatedModules 未生效）`,
        )
      }

      // noEmit：编译好样例与坏样例后，两个 fixture 目录里都不能冒出 .js 等产物。
      const goodEmitted = emittedFiles(fixture('tsconfig-good'))
      assert(
        goodEmitted.length === 0,
        `noEmit 未生效：tsconfig-good 目录下出现了产物 ${JSON.stringify(goodEmitted)}`,
      )
      const badEmitted = emittedFiles(fixture('tsconfig-bad'))
      assert(
        badEmitted.length === 0,
        `noEmit 未生效：tsconfig-bad 目录下出现了产物 ${JSON.stringify(badEmitted)}`,
      )

      return `好样例 exit=0；坏样例 exit=${bad.status} 且报出 TS1484 / TS2322 / TS2375 / TS1205；两个目录均无编译产物（noEmit 生效）`
    },
  },
  {
    name: '2. 类型感知 ESLint（经根 eslint.config.mjs 接线）',
    async run() {
      // 故意不传 --config / --no-ignore：走根 eslint.config.mjs（boundaries + types 组合），
      // 这样把根配置里的 types 组合删掉时，本组必须红。
      const clean = run('eslint', [fixture('eslint', 'clean.ts')])
      assert(clean.status === 0, `干净样例应当通过，实际退出码 ${clean.status}`)

      const bad = run(
        'eslint',
        [fixture('eslint', 'floating.ts')],
        { allowFailure: true },
      )
      assert(bad.status !== 0, '坏样例应当报错，实际通过')
      for (const rule of [
        '@typescript-eslint/no-floating-promises',
        '@typescript-eslint/await-thenable',
        '@typescript-eslint/no-misused-promises',
      ]) {
        assert(bad.output.includes(rule), `坏样例输出缺少规则 ${rule}`)
      }
      return `经根 eslint.config.mjs：干净样例 exit=0；坏样例 exit=${bad.status} 且报出三条类型感知规则`
    },
  },
  {
    name: '3. 真实规则（ast-grep dsh-compat + depcruise 边界）',
    async run() {
      const rulesConfig = path.join(rootDir, 'tools', 'rules', 'sgconfig.yml')
      const scanFile = (file) => {
        const result = run(
          'ast-grep',
          ['scan', '--config', rulesConfig, '--json=compact', '--include-metadata', file],
          { allowFailure: true },
        )
        const matches = JSON.parse(result.stdout.trim())
        assert(Array.isArray(matches), `ast-grep 输出不是 JSON 数组：${file}`)
        return matches
      }
      const expectRuleIds = (matches, expected, label) => {
        const actual = matches.map((match) => match.ruleId).sort()
        const wanted = [...expected].sort()
        assert(
          JSON.stringify(actual) === JSON.stringify(wanted),
          `${label} 命中的规则不对：${JSON.stringify(actual)}（期望 ${JSON.stringify(wanted)}）`,
        )
        assert(
          matches.every((match) => match.severity === 'error'),
          `${label} 的命中都应是 error：${JSON.stringify(matches.map((m) => m.severity))}`,
        )
      }

      // 规则清单：6 条 API × 3 语言（-ts/-js/-tsx）+ 3 条守卫 × 3 语言 = 27 个 yml；
      // 少一份、多一份或改名都红（防止只删 JS/TSX 规则时 selftest 仍绿）。
      const rulesDir = path.join(rootDir, 'tools', 'rules', 'dsh-compat')
      const actualRuleFiles = readdirSync(rulesDir)
        .filter((name) => name.endsWith('.yml'))
        .sort()
      const expectedRuleFiles = [
        'find-dom-node-js.yml',
        'find-dom-node-ts.yml',
        'find-dom-node-tsx.yml',
        'guard-request-rejection-js.yml',
        'guard-request-rejection-ts.yml',
        'guard-request-rejection-tsx.yml',
        'guard-tools-get-all-js.yml',
        'guard-tools-get-all-ts.yml',
        'guard-tools-get-all-tsx.yml',
        'guard-workspace-environment-js.yml',
        'guard-workspace-environment-ts.yml',
        'guard-workspace-environment-tsx.yml',
        'react-dom-render-js.yml',
        'react-dom-render-ts.yml',
        'react-dom-render-tsx.yml',
        'request-rejection-js.yml',
        'request-rejection-ts.yml',
        'request-rejection-tsx.yml',
        'tools-definitions-js.yml',
        'tools-definitions-ts.yml',
        'tools-definitions-tsx.yml',
        'workspace-path-js.yml',
        'workspace-path-ts.yml',
        'workspace-path-tsx.yml',
        'workspace-status-js.yml',
        'workspace-status-ts.yml',
        'workspace-status-tsx.yml',
      ].sort()
      assert(
        JSON.stringify(actualRuleFiles) === JSON.stringify(expectedRuleFiles),
        `规则清单不对：实际 ${JSON.stringify(actualRuleFiles)}，期望 ${JSON.stringify(expectedRuleFiles)}`,
      )

      // 坏样例：TS / JS / TSX 三种语言各一份，四条真实规则各命中一处。
      for (const [file, lang] of [
        ['bad.ts', 'ts'],
        ['bad.js', 'js'],
        ['bad.tsx', 'tsx'],
      ]) {
        expectRuleIds(
          scanFile(fixture('dsh-compat', file)),
          [
            `dsh-compat/find-dom-node-${lang}`,
            `dsh-compat/react-dom-render-${lang}`,
            `dsh-compat/request-rejection-${lang}`,
            `dsh-compat/tools-definitions-${lang}`,
          ],
          file,
        )
      }

      // DSH 0.4 删掉的 Workspace.path / Workspace.status()：TS / JS / TSX 三种语言各一份。
      for (const [file, lang] of [
        ['workspace-removed.ts', 'ts'],
        ['workspace-removed.js', 'js'],
        ['workspace-removed.tsx', 'tsx'],
      ]) {
        expectRuleIds(
          scanFile(fixture('dsh-compat', file)),
          [`dsh-compat/workspace-path-${lang}`, `dsh-compat/workspace-status-${lang}`],
          file,
        )
      }

      // 可选链：x?.method() 与 x.method?.() 都必须命中（旧脚本会报，新规则不能漏）。
      expectRuleIds(
        scanFile(fixture('dsh-compat', 'optional-chain.ts')),
        [
          'dsh-compat/find-dom-node-ts',
          'dsh-compat/react-dom-render-ts',
          'dsh-compat/request-rejection-ts',
          'dsh-compat/request-rejection-ts',
          'dsh-compat/tools-definitions-ts',
          'dsh-compat/tools-definitions-ts',
        ],
        'optional-chain.ts',
      )

      // 注释与字符串里的旧 API 名：语法树规则必须 0 命中（旧正则检查会误报）。
      const clean = scanFile(fixture('dsh-compat', 'comment-string.ts'))
      assert(
        clean.length === 0,
        `注释/字符串样例不应命中，实际 ${clean.length} 处：${JSON.stringify(clean.map((m) => m.ruleId))}`,
      )

      // 守卫样例：info 级守卫规则命中，调用仍被真实规则命中（由侧检查脚本按文件放行）。
      const guarded = scanFile(fixture('dsh-compat', 'guarded.ts'))
      const guardHits = guarded.filter(
        (match) => match.ruleId === 'dsh-compat/guard-request-rejection-ts',
      )
      const callHits = guarded.filter(
        (match) => match.ruleId === 'dsh-compat/request-rejection-ts',
      )
      assert(
        guardHits.length === 1 && guardHits[0].severity === 'info',
        `守卫规则应命中 1 条 info，实际 ${guardHits.length}`,
      )
      assert(
        callHits.length === 1,
        `守卫样例里的真实调用应被规则命中（再由侧检查脚本放行），实际 ${callHits.length}`,
      )

      const guardedTools = scanFile(fixture('dsh-compat', 'guarded-tools.ts'))
      const getAllGuardHits = guardedTools.filter(
        (match) =>
          match.ruleId === 'dsh-compat/guard-tools-get-all-ts' && match.severity === 'info',
      )
      const definitionsCallHits = guardedTools.filter(
        (match) => match.ruleId === 'dsh-compat/tools-definitions-ts',
      )
      assert(
        getAllGuardHits.length > 0,
        `tools.getAll 守卫规则应命中 info，实际 ${getAllGuardHits.length}`,
      )
      assert(
        definitionsCallHits.length === 1,
        `tools.definitions 调用应被真实规则命中（再由侧检查脚本放行），实际 ${definitionsCallHits.length}`,
      )

      // 工作区能力探测守卫：同一文件里出现 mainDirectory / path / status 探测即放行。
      const guardedWorkspace = scanFile(fixture('dsh-compat', 'guarded-workspace.ts'))
      const workspaceGuardHits = guardedWorkspace.filter(
        (match) =>
          match.ruleId === 'dsh-compat/guard-workspace-environment-ts' &&
          match.severity === 'info',
      )
      const workspacePathHits = guardedWorkspace.filter(
        (match) => match.ruleId === 'dsh-compat/workspace-path-ts',
      )
      const workspaceStatusHits = guardedWorkspace.filter(
        (match) => match.ruleId === 'dsh-compat/workspace-status-ts',
      )
      assert(
        workspaceGuardHits.length === 3,
        `工作区能力探测守卫应命中 3 条 info，实际 ${workspaceGuardHits.length}`,
      )
      assert(
        workspacePathHits.length === 2,
        `Workspace.path 访问应被规则命中 2 处（再由侧检查脚本放行），实际 ${workspacePathHits.length}`,
      )
      assert(
        workspaceStatusHits.length === 1,
        `Workspace.status() 调用应被规则命中 1 处（再由侧检查脚本放行），实际 ${workspaceStatusHits.length}`,
      )

      // dependency-cruiser：浏览器层引 node 内置子路径必须报（fs/promises、path/posix）。
      const depcruiseConfig = path.join(rootDir, 'tools', 'depcruise.config.mjs')
      const nodeBuiltin = run(
        'depcruise',
        ['-C', '--config', depcruiseConfig, fixture('depcruise', 'node-builtin')],
        { allowFailure: true },
      )
      assert(nodeBuiltin.status !== 0, '浏览器层引 node 内置应当报错，实际通过')
      assert(
        nodeBuiltin.output.includes('client-no-node-builtin'),
        `depcruise 输出缺少 client-no-node-builtin：${nodeBuiltin.output.slice(0, 500)}`,
      )
      for (const target of ['fs/promises', 'path/posix']) {
        assert(
          nodeBuiltin.output.includes(target),
          `depcruise 输出缺少内置子路径 ${target}（client-no-node-builtin 漏子路径）`,
        )
      }

      // 循环一律报错（M4 移出 mobile-plugin 后不再有存量豁免）。
      const circular = run(
        'depcruise',
        ['-C', '--config', depcruiseConfig, fixture('depcruise', 'circular')],
        { allowFailure: true },
      )
      assert(
        circular.status !== 0,
        '循环样例应报错（no-circular）',
      )
      assert(
        circular.output.includes('no-circular'),
        `循环样例应报 no-circular：${circular.output.slice(0, 500)}`,
      )

      return (
        '规则清单 18 个 yml 齐；bad.ts/js/tsx 各命中 4 条；可选链 6 条命中；注释/字符串 0 命中；' +
        '两种守卫均命中；depcruise 报 fs/promises + path/posix，循环样例报 no-circular（无豁免）'
      )
    },
  },
  {
    name: '4. Playwright（无头 Chrome 打开本地 file:// 页面）',
    async run() {
      const pagePath = fixture('playwright', 'page.html')
      const browser = await chromium.launch({ channel: 'chrome', headless: true })
      try {
        const page = await browser.newPage()
        await page.goto(pathToFileURL(pagePath).href)
        const title = await page.title()
        assert(title === 'selftest-ok', `页面标题应为 selftest-ok，实际 ${JSON.stringify(title)}`)
        const heading = await page.locator('#heading').textContent()
        assert(
          heading === 'Playwright selftest',
          `#heading 文本不对：${JSON.stringify(heading)}`,
        )
        return `标题=${JSON.stringify(title)}，#heading=${JSON.stringify(heading)}`
      } finally {
        await browser.close()
      }
    },
  },
  {
    name: '5. ts-morph（读取仓库真实源文件的函数符号）',
    async run() {
      // M2 后源码在 modules/archify（旧包 packages/dsh-archify-projects 已在 OLD3 删除，只用新路径）。
      const target = path.join(rootDir, 'modules', 'archify', 'src', 'shared', 'model-key.ts')
      assert(existsSync(target), `目标源文件不存在：${target}`)
      const project = new Project({ skipAddingFilesFromTsConfig: true })
      const sourceFile = project.addSourceFileAtPath(target)
      const functionNames = sourceFile.getFunctions().map((fn) => fn.getName())
      assert(functionNames.length > 0, '没有从真实源文件里读出任何函数名')
      assert(
        functionNames.includes('modelKey'),
        `应读出 modelKey，实际 ${JSON.stringify(functionNames)}`,
      )
      return `ts-morph 自带 TypeScript ${ts.version}；函数名 ${JSON.stringify(functionNames)}`
    },
  },
]

async function main() {
  const failures = []
  for (const group of groups) {
    const startedAt = Date.now()
    try {
      const detail = await group.run()
      console.log(`[PASS] ${group.name} (${Date.now() - startedAt}ms)`)
      console.log(`       ${detail}`)
    } catch (error) {
      failures.push(group.name)
      console.error(`[FAIL] ${group.name} (${Date.now() - startedAt}ms)`)
      console.error(
        `       ${error instanceof SelftestError ? error.message : (error?.stack ?? String(error))}`,
      )
    }
  }
  if (failures.length > 0) {
    console.error(`\nselftest 失败 ${failures.length}/${groups.length} 组：${failures.join('；')}`)
    process.exit(1)
  }
  console.log(`\nselftest 全部通过：${groups.length}/${groups.length} 组`)
}

await main()
