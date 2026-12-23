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
    name: '3. ast-grep（真实 DSH 兼容规则，tools/rules/）',
    async run() {
      const config = path.join(rootDir, 'tools', 'rules', 'sgconfig.yml')
      const scan = (file) => {
        const result = run(
          'ast-grep',
          ['scan', '--config', config, '--json=compact', '--include-metadata', file],
          { allowFailure: true },
        )
        const matches = JSON.parse(result.stdout.trim())
        assert(Array.isArray(matches), `ast-grep 输出不是 JSON 数组：${file}`)
        return matches
      }

      // 坏样例：四条真实规则各命中一处旧 API 调用，全部是 error。
      const bad = scan(fixture('dsh-compat', 'bad.ts'))
      const badIds = bad.map((match) => match.ruleId).sort()
      assert(
        JSON.stringify(badIds) ===
          JSON.stringify([
            'dsh-compat/find-dom-node-ts',
            'dsh-compat/react-dom-render-ts',
            'dsh-compat/request-rejection-ts',
            'dsh-compat/tools-definitions-ts',
          ]),
        `坏样例命中的规则不对：${JSON.stringify(badIds)}`,
      )
      assert(
        bad.every((match) => match.severity === 'error'),
        `坏样例里的命中都应是 error：${JSON.stringify(bad.map((m) => m.severity))}`,
      )

      // 注释与字符串里的旧 API 名：语法树规则必须 0 命中（旧正则检查会误报）。
      const clean = scan(fixture('dsh-compat', 'comment-string.ts'))
      assert(
        clean.length === 0,
        `注释/字符串样例不应命中，实际 ${clean.length} 处：${JSON.stringify(clean.map((m) => m.ruleId))}`,
      )

      // 守卫样例：info 级守卫规则命中 1 处，调用仍被真实规则命中（侧检查脚本按文件放行）。
      const guarded = scan(fixture('dsh-compat', 'guarded.ts'))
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

      return `坏样例命中 4 条 error 规则；注释/字符串 0 命中；守卫样例命中 1 条 info 守卫 + 1 条调用`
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
      const target = path.join(
        rootDir,
        'packages',
        'dsh-archify-projects',
        'src',
        'shared',
        'model-key.ts',
      )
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
