// modules/archify/test/archify.host.test.mjs —— 宿主行入口的源码契约（node --test）。
// 真正的行为测试（路由、台账、运行编排）在 tests/** 的 vitest 用例里；这里只钉住
// 「宿主行名 / inject / VERSION / preset 注册」这几个模块装配需要的出口。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(moduleDir, 'src', 'host', 'index.ts'), 'utf8')

test('宿主行导出 name / inject / VERSION，并在 apply 里注册两个 preset', () => {
  assert.ok(source.includes("export const name = 'harness-archify'"))
  assert.ok(source.includes("export const inject = ['webServer']"))
  assert.ok(source.includes("export const VERSION = '0.2.3'"))
  assert.ok(source.includes('registerArchifyPresets(ctx'), 'apply 里没有注册 archify preset')
  assert.ok(source.includes('ROUTE_PREFIX'), '路由必须挂在冻结前缀 ROUTE_PREFIX 上')
})

test('preset 定义与旧包 cordis.patch.yml 同值（id / 名称 / order / 工具面 / skill 根）', () => {
  const presets = fs.readFileSync(path.join(moduleDir, 'src', 'host', 'presets.ts'), 'utf8')
  assert.ok(presets.includes("export const PRESET_ID = 'archify-projects'"))
  assert.ok(presets.includes("export const ASK_PRESET_ID = 'archify-projects-ask'"))
  assert.ok(presets.includes("name: 'Archify 图谱'"))
  assert.ok(presets.includes("name: 'Archify 问答'"))
  assert.ok(presets.includes('order: 20'))
  assert.ok(presets.includes('order: 21'))
  assert.ok(presets.includes("name: '@deepseek-ai/dsh-skill-filesystem'"))
  assert.ok(presets.includes('bundledSkillDir'))
  assert.ok(presets.includes("name: '@deepseek-ai/dsh-tool-todo'"))
  assert.ok(presets.includes("name: '@deepseek-ai/dsh-tool-fs-search'"))
  assert.ok(presets.includes('sampleOverCapGlobResults: true'))
})

test('浏览器贡献安装器：注册文案、记住 t、装样式（可清理）', () => {
  const install = fs.readFileSync(path.join(moduleDir, 'src', 'client', 'install.ts'), 'utf8')
  assert.ok(install.includes('export function installArchifyClient'))
  assert.ok(install.includes('export const install ='))
  assert.ok(install.includes('locale.register(LOCALE_NS'))
  assert.ok(install.includes('installStyles()'))
  assert.ok(install.includes('publishTranslate(t)'))
  assert.ok(install.includes('publishTranslate(null)'))
})
