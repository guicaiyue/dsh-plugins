// @vitest-environment node
/**
 * 数据目录的**行为**契约（补 L3：旧版只有源码字面量正则，改坏 `dshHome()` 解析 233 条仍绿）。
 *
 * 冻结面 `$DSH_HOME/dsh-archify-projects/` 是用户已有台账与产物的位置：这里用假 `DSH_HOME`
 * 驱动真实的 `dshHome()` / `resolveConfig()` / `ledgerPath()` / `workspaceRoot()` / `projectDir()`，
 * 断言解析结果，不读任何真实 `~/.dsh` 文件、不建目录。
 */

import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  dshHome,
  ledgerPath,
  projectDir,
  resolveConfig,
  workspaceRoot,
} from '../../src/host/config.js'
import { settingsPath as settingsFile } from '../../src/host/settings.js'

const ORIGINAL_HOME = process.env.DSH_HOME
const FAKE_DSH_HOME = '/tmp/ar1-fake-home/isolated-dsh'

beforeEach(() => {
  process.env.DSH_HOME = FAKE_DSH_HOME
})

afterEach(() => {
  if (ORIGINAL_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = ORIGINAL_HOME
})

describe('数据目录：$DSH_HOME/dsh-archify-projects（冻结，不能让旧台账失联）', () => {
  test('假 DSH_HOME 下 dataDir / ledger / workspace / project 路径逐项等于冻结目录', () => {
    expect(dshHome()).toBe(FAKE_DSH_HOME)
    const config = resolveConfig(undefined, [])
    const root = path.join(FAKE_DSH_HOME, 'dsh-archify-projects')
    expect(config.dataDir).toBe(root)
    expect(ledgerPath(config)).toBe(path.join(root, 'projects.json'))
    expect(workspaceRoot(config)).toBe(path.join(root, 'workspace'))
    expect(projectDir(config, 'prj_1')).toBe(path.join(root, 'workspace', 'prj_1'))
    // 设置文件也在同一目录（settings.ts 的 settingsPath 与 config 的 dataDir 必须一致）
    expect(settingsFile(config)).toBe(path.join(root, 'settings.json'))
    // 明确不是内核给新模块的默认目录 `$DSH_HOME/dsh-harness/modules/archify`
    expect(config.dataDir).not.toContain(path.join('dsh-harness', 'modules'))
  })

  test('显式 dataDir 覆盖默认值（rehearsal/测试用），其余路径仍从它派生', () => {
    const explicit = path.join(os.tmpdir(), 'ar1-explicit-data')
    const config = resolveConfig({ dataDir: explicit }, [])
    expect(config.dataDir).toBe(explicit)
    expect(ledgerPath(config)).toBe(path.join(explicit, 'projects.json'))
    expect(workspaceRoot(config)).toBe(path.join(explicit, 'workspace'))
    expect(projectDir(config, 'prj_x')).toBe(path.join(explicit, 'workspace', 'prj_x'))
  })

  test('DSH_HOME 空 / 空白回落 ~/.dsh（只算字符串，不读盘）', () => {
    const fallback = path.join(os.homedir(), '.dsh')
    for (const value of ['', '   ']) {
      process.env.DSH_HOME = value
      expect(dshHome()).toBe(fallback)
      expect(resolveConfig(undefined, []).dataDir).toBe(path.join(fallback, 'dsh-archify-projects'))
    }
  })

  test('DSH_HOME 的 `~` 展开与相对路径按 cwd 解析后仍落同一数据目录', () => {
    process.env.DSH_HOME = '~/ar1-tilde-dsh'
    expect(dshHome()).toBe(path.join(os.homedir(), 'ar1-tilde-dsh'))

    process.env.DSH_HOME = 'relative-dsh-home'
    expect(dshHome()).toBe(path.resolve('relative-dsh-home'))
    expect(resolveConfig(undefined, []).dataDir).toBe(
      path.resolve('relative-dsh-home', 'dsh-archify-projects'),
    )
  })

  test('DSH_HOME 带尾部斜杠 / 多余分段时规范化，数据目录不出现 .. 或重复分隔符', () => {
    process.env.DSH_HOME = `${FAKE_DSH_HOME}//`
    const config = resolveConfig(undefined, [])
    expect(config.dataDir).toBe(path.join(FAKE_DSH_HOME, 'dsh-archify-projects'))
    expect(path.isAbsolute(config.dataDir)).toBe(true)
    expect(config.dataDir.includes('..')).toBe(false)
  })
})
