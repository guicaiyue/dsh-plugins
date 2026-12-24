#!/usr/bin/env node
// tools/baseline —— 录制现役 verify 基线（M1/K1 建；SH5 起旧外壳三包已删；OLD3 删掉三个
// 已搬进模块的旧包（dsh-context-domains / dsh-archify-projects / dsh-plugin-updater）；
// CR2 删掉 dsh-credentials-vaultwarden；ME4 删掉最后一个旧包 dsh-horon —— 现役全是共享件、模块与装配包）。
//
// 做三件事：
//   1. `pnpm -s nx reset`（清 Nx 缓存，避免读缓存冒充真跑）
//   2. `pnpm -s nx run-many -t verify -p <PACKAGES> --outputStyle=static`
//   3. 解析每个包的测试计数，写 tools/baseline/verify-baseline.json；
//      原始输出写到 tools/baseline/verify-run.log（已在 .gitignore 里，不入库）。
//
// 如果命令退出码非 0、或测试数和预期基线不一致，脚本仍然写出 JSON（方便排查），
// 但以退出码 1 结束，不悄悄放过。
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const outDir = path.join(rootDir, 'tools', 'baseline')
const logPath = path.join(outDir, 'verify-run.log')
const jsonPath = path.join(outDir, 'verify-baseline.json')

const PACKAGES = [
  // M1 新增的两个有测试的 Nx 项目（共享内核、装配包）：纳入基线，agent:verify 才会跑它们
  'kernel',
  'dsh-harness',
  // M2：每个模块/共享库合入后加进基线，agent:verify 的棘轮才咬得住
  'ui',
  'mod-shell',
  // M2 各模块：合入一个加一个
  'mod-context-domains',
  'mod-archify',
  'mod-distribution',
  'mod-memory',
  'mod-credentials',
]

// 2026-12-23 10:45 在 main 63ba330 上实测的基线是 438（见 docs/plan/briefs/M1-RULES.md）。
// K1 修 newProjectId flake 时在 dsh-archify-projects 补了 1 条回归测试：216 → 217，总计 438 → 439。
// M1 收尾（2026-12-23 15:00）合入 K11/K12a/K12b/K13 的行为测试后重录：
// cockpit 4→15、leftpanel 49→69、design-system 6→14、context-domains 39→83、
// horon 0→360、updater 14→34、vaultwarden 110、archify 217，总计 902。
// 2026-12-23 16:30 再把 kernel（94，K4+K5）与 dsh-harness（15，K6）纳入：总计 1011。
// K4 返修补 3 条 http-auth 断言：kernel 97，总计 1014。
// K5 返修补 7 条（租约清表/关闭闸/匿名裁剪/写盘失败/AST 门禁）：kernel 104，总计 1021。
// K8 返修给 kernel.test 加 1 条（从生成表推导）：dsh-harness 16，总计 1022。
// SH1（M2 首包）：libs/ui 13 + modules/shell 15 纳入，总计 1050。
// SH3a（左侧面板宿主）：mod-shell 15→32，总计 1067。
// SH2（驾驶舱）+ SH3（左侧面板完整）：mod-shell 32→101，总计 1136。
// 修 activeModules 语义（模块至少一行活跃即活跃）+1 条测试：dsh-harness 17，总计 1137。
// 删掉 SH3a 重复的宿主测试文件（17 条，SH3 的 15 条已覆盖）：mod-shell 84，总计 1120。
// SH4 入口收口 + 双来源 + 入口测试 +13：dsh-harness 17→30，总计 1133。
// SH5（外壳收尾）：删掉旧 dsh-cockpit(15)/dsh-leftpanel(69)/dsh-design-system(14) 三包
// （外壳改由 modules/shell + libs/ui + dsh-harness 提供）：1133 - 98 = 1035。
// CT1/CT2/AR1/DS1/ME1 合入后：mod-context-domains 134、mod-archify 238、mod-distribution 49、
// mod-memory 360，主会话重录 13 项 = 1816。
// OLD3（删三个已搬进模块的旧包）：去掉 dsh-context-domains(83) / dsh-archify-projects(217) /
// dsh-plugin-updater(34) 共 334 条，剩 10 项 = 1816 - 334 = 1482（主会话重录）。
// CR2（删最后一个旧包 dsh-credentials-vaultwarden，凭证页搬进模块）：去掉 110 条旧包测试；
// mod-credentials 124 → 143（+19：旧 ui-selfcheck 10 条行为搬入、页面新测试、page-api 测试、
// 门面自检读 DSH 运行时那份声明 +1）。现役 10 项 = 1620 - 110 - 124 + 143 + 1 = 1530（+1：manifest 测试新增 disableRows 用例）：
// dsh-horon 360、kernel 104、dsh-harness 31、ui 13、mod-shell 84、mod-context-domains 134、
// mod-archify 238、mod-distribution 49、mod-memory 383（ME3 加审核/解剖两页 +9）、mod-credentials 143。总计 1539。
// ME4（删最后一个旧包 dsh-horon）：去掉 dsh-horon 360 条，1539 - 360 = 1179（9 项）。
// 其后主线 CR2 返修 + R1 加了测试：dsh-harness 31→35（harness-manifest 的 assets 测试）、
// mod-archify 238→240（archify-skill）、mod-memory 383→385（paths）、mod-credentials 143→146，
// 合计 1179 + 11 = 1190（主会话重录）。
// 本轮（ME4 第二轮）补 skills provider 测试：mod-memory 385 → 393（+8，skills-provider.test.mjs），
// 合计 9 包 1295（P0 修复轮后：kernel 109 / dsh-harness 42 / ui 13 / mod-shell 93 / mod-context-domains 164 / mod-archify 248 / mod-distribution 58 / mod-memory 410 / mod-credentials 158）。
// verify-baseline.json 留给主会话重录（本工作包不跑 record.mjs）。
const EXPECTED = {
  kernel: 121,
  'dsh-harness': 44,
  ui: 13,
  'mod-shell': 95,
  'mod-context-domains': 164,
  'mod-archify': 248,
  'mod-distribution': 59,
  'mod-memory': 422,
  'mod-credentials': 171,
}
const EXPECTED_TOTALS = { tests: 1337, passed: 1337, failed: 0, skipped: 0 }

const RESET_COMMAND = 'pnpm -s nx reset'
const VERIFY_COMMAND = `pnpm -s nx run-many -t verify -p ${PACKAGES.join(',')} --outputStyle=static`

const ansiPattern = /\u001b\[[0-9;]*m/g

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) {
    throw new Error(`${command} ${args.join(' ')} 启动失败：${result.error.message}`)
  }
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

// 去掉 ANSI 颜色后按 `> nx run <project>:<target>` 分块，解析 node --test 与 vitest 的计数。
function parseCounts(rawOutput) {
  const text = rawOutput.replace(ansiPattern, '')
  const perPackage = Object.fromEntries(
    PACKAGES.map((name) => [name, { tests: 0, passed: 0, failed: 0, skipped: 0 }]),
  )
  let current = null
  for (const line of text.split(/\r?\n/)) {
    const header = /^> nx run ([^:\s]+):(\S+)\s*$/.exec(line)
    if (header) {
      const project = header[1]
      current = project in perPackage ? perPackage[project] : null
      continue
    }
    if (!current) continue

    // node --test 的摘要（Node 26 用 ℹ 前缀）
    const nodeTests = /^ℹ tests (\d+)/.exec(line)
    if (nodeTests) {
      current.tests += Number(nodeTests[1])
      continue
    }
    const nodePass = /^ℹ pass (\d+)/.exec(line)
    if (nodePass) {
      current.passed += Number(nodePass[1])
      continue
    }
    const nodeFail = /^ℹ fail (\d+)/.exec(line)
    if (nodeFail) {
      current.failed += Number(nodeFail[1])
      continue
    }
    const nodeSkipped = /^ℹ skipped (\d+)/.exec(line)
    if (nodeSkipped) {
      current.skipped += Number(nodeSkipped[1])
      continue
    }

    // vitest 的摘要：`Tests  216 passed (216)` / `Tests  1 failed | 215 passed (216)` 等
    const vitest = /^\s*Tests\s+(.+?)\s+\((\d+)\)\s*$/.exec(line)
    if (vitest) {
      const detail = vitest[1]
      const total = Number(vitest[2])
      const sum = (label) => {
        const match = new RegExp(`(\\d+) ${label}`).exec(detail)
        return match ? Number(match[1]) : 0
      }
      const passed = sum('passed')
      const failed = sum('failed')
      const skipped = sum('skipped')
      const todo = sum('todo')
      current.tests += total
      current.passed += passed
      current.failed += failed
      current.skipped += skipped + todo
    }
  }
  return perPackage
}

function main() {
  mkdirSync(outDir, { recursive: true })

  console.log(`$ ${RESET_COMMAND}`)
  const reset = run('pnpm', ['-s', 'nx', 'reset'])
  process.stdout.write(reset.stdout)
  process.stderr.write(reset.stderr)
  if (reset.status !== 0) {
    const failedLog = [
      `# 录制于 ${new Date().toISOString()}`,
      `# 工作树 ${rootDir}`,
      `# 命令 $ ${RESET_COMMAND}`,
      `# nx reset 退出码 ${reset.status}（非 0，中止录制）`,
      '',
      reset.stdout,
      reset.stderr,
    ].join('\n')
    writeFileSync(logPath, failedLog)
    console.error(
      `\nnx reset 失败（退出码 ${reset.status}），缓存未清干净，中止基线录制：未运行 verify，未更新 verify-baseline.json。`,
    )
    process.exit(1)
  }

  console.log(`$ ${VERIFY_COMMAND}`)
  const verify = run('pnpm', [
    '-s',
    'nx',
    'run-many',
    '-t',
    'verify',
    '-p',
    PACKAGES.join(','),
    '--outputStyle=static',
  ])
  const log = [
    `# 录制于 ${new Date().toISOString()}`,
    `# 工作树 ${rootDir}`,
    `# 命令 $ ${RESET_COMMAND}`,
    `# reset 退出码 ${reset.status}`,
    `# 命令 $ ${VERIFY_COMMAND}`,
    `# 退出码 ${verify.status}`,
    '',
    verify.stdout,
    verify.stderr,
  ].join('\n')
  writeFileSync(logPath, log)

  const parsed = parseCounts(log)
  const packages = PACKAGES.map((name) => ({ name, ...parsed[name] }))
  const totals = packages.reduce(
    (acc, pkg) => ({
      tests: acc.tests + pkg.tests,
      passed: acc.passed + pkg.passed,
      failed: acc.failed + pkg.failed,
      skipped: acc.skipped + pkg.skipped,
    }),
    { tests: 0, passed: 0, failed: 0, skipped: 0 },
  )

  const mismatches = []
  if (reset.status !== 0) {
    mismatches.push(`nx reset 退出码 ${reset.status}`)
  }
  if (verify.status !== 0) {
    mismatches.push(`verify 退出码 ${verify.status}`)
  }
  if (/existing outputs match the cache/i.test(log)) {
    mismatches.push('verify 输出出现 Nx 缓存回放（existing outputs match the cache）：reset 后仍读到缓存')
  }
  const cacheHit = /Cache:\s+(\d+)\/(\d+) hit/.exec(log)
  if (cacheHit && Number(cacheHit[1]) !== 0) {
    mismatches.push(`verify 缓存命中 ${cacheHit[1]}/${cacheHit[2]}，应为 0（nx reset 后应全量真跑）`)
  }
  for (const pkg of packages) {
    if (pkg.tests !== EXPECTED[pkg.name]) {
      mismatches.push(`${pkg.name}: 测试数 ${pkg.tests} ≠ 期望 ${EXPECTED[pkg.name]}`)
    }
  }
  for (const key of ['tests', 'passed', 'failed', 'skipped']) {
    if (totals[key] !== EXPECTED_TOTALS[key]) {
      mismatches.push(`总计 ${key}: ${totals[key]} ≠ 期望 ${EXPECTED_TOTALS[key]}`)
    }
  }

  const baseline = {
    recordedAt: new Date().toISOString(),
    worktree: rootDir,
    node: process.version,
    commands: { reset: RESET_COMMAND, verify: VERIFY_COMMAND },
    resetExitCode: reset.status,
    verifyExitCode: verify.status,
    logFile: 'tools/baseline/verify-run.log',
    packages,
    totals,
    expectedBaseline: EXPECTED_TOTALS,
    expectedPerPackage: EXPECTED,
    matchesBaseline: mismatches.length === 0,
    mismatches,
  }
  writeFileSync(jsonPath, `${JSON.stringify(baseline, null, 2)}\n`)

  console.log('')
  for (const pkg of packages) {
    console.log(
      `  ${pkg.name.padEnd(30)} tests=${pkg.tests} passed=${pkg.passed} failed=${pkg.failed} skipped=${pkg.skipped}`,
    )
  }
  console.log(
    `  总计: tests=${totals.tests} passed=${totals.passed} failed=${totals.failed} skipped=${totals.skipped}`,
  )
  console.log(`  期望基线: ${JSON.stringify(EXPECTED_TOTALS)}`)
  console.log(`  已写入 ${path.relative(rootDir, jsonPath)} 与 ${path.relative(rootDir, logPath)}`)

  if (mismatches.length > 0) {
    console.error('\n与基线不一致：')
    for (const item of mismatches) console.error(`  - ${item}`)
    process.exit(1)
  }
  console.log('\n基线一致。')
}

main()
