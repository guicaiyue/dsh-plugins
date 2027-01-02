// modules/shell/test/shell.host.test.mjs —— 外壳模块宿主行的行为（node --test，不启动 DSH）。
// 搬自旧包 packages/dsh-design-system/test/client.mjs 里「host half registers the dsh-design skill」
// 与 K6 的宿主信息路由断言，改成直接 import 模块的 TypeScript 源码（Node 直接跑 .ts）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { INFO_PATH, apply, inject, name } from '../src/host/index.ts'
import { ROUTE_PREFIX } from '../src/host/design-library.ts'
import {
  SKILL_NAME,
  SKILL_PROVIDER,
  SKILL_RANK,
  createSkillProvider,
  parseSkill,
  registerSkill,
  resolveSkillFile,
  skillCandidates,
} from '../src/host/skill.ts'
import { isolateWatchEnv } from './isolated-watch-env.mjs'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skillFile = path.join(moduleDir, 'skills', 'dsh-design', 'SKILL.md')
isolateWatchEnv(test)

function makeCtx({ withInject = false } = {}) {
  const routes = []
  const effects = []
  const injectCalls = []
  const providers = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => {}
    },
  }
  if (withInject) {
    ctx.inject = (services, callback) => {
      injectCalls.push([...services])
      callback({
        skills: {
          registerProvider(factory) {
            providers.push(factory())
            return () => {}
          },
        },
      })
      return () => {}
    }
  }
  return { ctx, routes, effects, injectCalls, providers }
}

function captureResponse() {
  const captured = { status: 0, headers: {}, body: '' }
  return {
    captured,
    res: {
      writeHead(status, headers) {
        captured.status = status
        captured.headers = headers
      },
      end(body) {
        captured.body = body ?? ''
      },
    },
  }
}

test('宿主行：导出名与 inject 不变，匿名信息路由 /api/harness/shell/info 仍注册', () => {
  assert.equal(name, 'harness-shell')
  assert.deepEqual([...inject], ['webServer'], 'inject 声明不变（skills 是动态注入的可选能力）')
  assert.equal(INFO_PATH, '/api/harness/shell/info')

  const { ctx, routes, effects } = makeCtx()
  apply(ctx)
  assert.equal(routes.length, 4, '信息、设计资料库、GitNexus 监听和环境各一条路由')
  const route = routes[0]
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, INFO_PATH)
  assert.equal(route.auth, 'anonymous')
  assert.equal(effects.length, 6, 'GitNexus 路由、子进程生命周期与设计子代理分别注册 effect')
  assert.equal(effects[0].label, 'harness-shell: info route')
  assert.equal(typeof effects[0].dispose, 'function', '路由注册可被 effect 清理')
  assert.equal(effects[1].label, 'harness-shell: self-check', '宿主自检登记挂在 effect 上')
  assert.equal(typeof effects[1].dispose, 'function')
  assert.equal(effects[2].label, 'harness-shell: design-library routes', '设计资料库路由挂在 effect 上')
  assert.equal(typeof effects[2].dispose, 'function')

  // DSG3：资料库整棵子树挂在 prefix 路由里，全部要求鉴权（没有匿名端点）。
  const libraryRoute = routes[1]
  assert.equal(libraryRoute.kind, 'prefix')
  assert.equal(libraryRoute.path, ROUTE_PREFIX)
  assert.equal(ROUTE_PREFIX, '/api/harness/design-library')
  assert.equal(libraryRoute.auth, 'required')
  assert.equal(typeof libraryRoute.handler, 'function')
  assert.equal(routes[2].kind, 'exact')
  assert.equal(routes[2].path, '/api/harness/gitnexus-watch')
  assert.equal(routes[2].auth, 'required')
  assert.equal(routes[3].path, '/api/harness/gitnexus-watch/environment')
  assert.equal(routes[3].auth, 'required')
  assert.equal(effects[3].label, 'harness-shell: gitnexus-watch route')
  assert.equal(effects[4].label, 'harness-shell: gitnexus-watch watchers')
  assert.equal(typeof effects[4].dispose, 'function', '监听随宿主行清理')
  assert.equal(effects[5].label, 'harness-shell: design agent')
  assert.equal(typeof effects[5].dispose, 'function', '设计子 Preset 贡献随宿主行清理')

  const { res, captured } = captureResponse()
  route.handler({ method: 'GET' }, res)
  assert.equal(captured.status, 200)
  assert.match(captured.headers['content-type'], /application\/json/)
  assert.equal(captured.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(captured.body), {
    ok: true,
    module: 'shell',
    rowId: 'harness-shell',
    rowName: 'dsh-harness/shell',
  })
})

test('宿主行：apply 时把 dsh-design 注册进 skills 服务（provider 供应同一份 SKILL.md）', async () => {
  const { ctx, injectCalls, providers } = makeCtx({ withInject: true })
  apply(ctx)

  assert.deepEqual(
    injectCalls,
    [['skills'], ['harness'], ['tools'], ['skills'], ['mcpManager']],
    '设计技能和 GitNexus 技能分别注册，MCP 管理器按需注入',
  )
  assert.equal(providers.length, 2)
  assert.equal(providers[1].name, 'harness-gitnexus')
  const provider = providers[0]
  assert.equal(provider.name, SKILL_PROVIDER)
  assert.equal(SKILL_PROVIDER, 'harness-shell')

  const listed = await provider.list()
  assert.equal(listed.length, 1, '只供应一个 skill')
  const summary = listed[0]
  assert.equal(summary.name, SKILL_NAME)
  assert.equal(summary.name, 'dsh-design', '对外 skill 名不变（contract-guard: skill.dsh-design）')
  assert.equal(summary.provider, SKILL_PROVIDER)
  assert.equal(summary.source, 'bundled')
  assert.equal(summary.rank, SKILL_RANK)
  assert.deepEqual(summary.invocation, { modelInvocable: true, userInvocable: true })
  assert.equal(summary.locator, skillFile, 'locator 指向 modules/shell 里的 SKILL.md')
  assert.deepEqual(summary.resourceBase, { kind: 'directory', path: path.dirname(skillFile) })
  assert.ok(summary.description.length > 0, 'description 来自 frontmatter')
  assert.match(summary.description, /dsh-ds/)

  const full = await provider.get(summary)
  assert.ok(full.content.startsWith('# 用设计系统做 DSH 插件页面'), '正文不含 frontmatter')
  assert.equal(full.content, fs.readFileSync(skillFile, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '').trim())
  assert.equal(full.name, SKILL_NAME)
  assert.equal(full.locator, undefined, 'get 不把 rank/locator 透给调用方')
})

test('缺 skill 文件 / 没有 inject 能力时静默不注册，不抛错', async () => {
  const noInject = makeCtx()
  assert.equal(registerSkill(noInject.ctx), false, '文件在，但 ctx 没有 inject → 不注册也不抛')
  assert.equal(noInject.injectCalls.length, 0)

  assert.equal(registerSkill(makeCtx({ withInject: true }).ctx, null), false, '显式 null → 不注册')
  assert.equal(registerSkill(makeCtx({ withInject: true }).ctx, '/nonexistent/SKILL.md'), true, '文件不存在但路径非空：注册空列表')

  const provider = createSkillProvider('/nonexistent/SKILL.md')
  assert.deepEqual(await provider.list(), [], '读不到文件时 list 返回空，而不是坏条目')

  assert.equal(resolveSkillFile([]), null)
  assert.equal(resolveSkillFile(), skillFile, '默认候选路径命中模块里的 SKILL.md')
  const candidates = skillCandidates()
  assert.equal(candidates.length, 3, '源码树 → 仓库构建产物 → npm 安装包 assets/')
  assert.ok(candidates.every((candidate) => candidate.endsWith(path.join('skills', 'dsh-design', 'SKILL.md'))))
  assert.equal(
    candidates[2],
    path.join(moduleDir, 'src', 'host', 'assets', 'skills', 'dsh-design', 'SKILL.md'),
    '第三个候选是安装包内 lib/modules/shell/assets（构建产物在源码树里对应 src/host/assets）',
  )
})

test('parseSkill：frontmatter 解析与坏文件拒绝', () => {
  const parsed = parseSkill('---\nname: dsh-design\ndescription: 做页面时用\n---\n\n# 标题\n正文\n', 'x.md')
  assert.equal(parsed.name, 'dsh-design')
  assert.equal(parsed.description, '做页面时用')
  assert.equal(parsed.content, '# 标题\n正文')

  assert.throws(() => parseSkill('# 没有 frontmatter', 'x.md'), /has no YAML frontmatter/)
})
