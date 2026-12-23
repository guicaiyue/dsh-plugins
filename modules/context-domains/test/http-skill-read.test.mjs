// POST /context-domains/api/skill/read：先读磁盘 SKILL.md，再按 cwd 找项目级、找 disabled 目录、
// 最后走 skill 注册表的 get()；名字找不到/正文读不到都要如实 404。
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { callRoute, makeHome, makeRoute, makeStore } from './_http-harness.mjs'

const { home, restore } = makeHome('cdx-http-skill-read-')
after(restore)

const userDir = path.join(home, 'skills', 'imgurl')
mkdirSync(userDir, { recursive: true })
const userFile = path.join(userDir, 'SKILL.md')
writeFileSync(userFile, '# imgurl body\n')

const disabledFile = path.join(home, 'context-domains', 'disabled', 'dsh', 'parked', 'SKILL.md')
mkdirSync(path.dirname(disabledFile), { recursive: true })
writeFileSync(disabledFile, '# parked body\n')

const projectDir = path.join(home, 'project')
const projectFile = path.join(projectDir, '.dsh', 'skills', 'proj-skill', 'SKILL.md')
mkdirSync(path.dirname(projectFile), { recursive: true })
writeFileSync(projectFile, '# project body\n')

function skillsService({ get } = {}) {
  return {
    async snapshot({ cwd } = {}) {
      const items = [
        { name: 'imgurl', description: '图片', provider: 'filesystem', source: 'user-dsh', path: userFile, invocation: {} },
        {
          name: 'virtual-skill',
          description: '虚拟',
          provider: 'dsh-virtual',
          source: 'bundled',
          path: '/nonexistent/virtual/SKILL.md',
          invocation: {},
        },
        {
          name: 'broken-skill',
          description: '坏的',
          provider: 'dsh-virtual',
          source: 'bundled',
          path: '/nonexistent/broken/SKILL.md',
          invocation: {},
        },
      ]
      if (typeof cwd === 'string' && cwd !== '') {
        items.push({
          name: 'proj-skill',
          description: '项目',
          provider: 'filesystem',
          source: 'project-dsh',
          path: projectFile,
          invocation: {},
        })
      }
      return { complete: true, skills: items }
    },
    async get(name) {
      if (get !== undefined) return get(name)
      if (name === 'virtual-skill') return { content: '# virtual body\n' }
      return undefined
    },
  }
}

test('POST /skill/read：磁盘文件、项目级（带 cwd）、已关闭 skill、插件虚拟 skill', async () => {
  const store = await makeStore({ disabledSkills: [{ root: 'dsh', name: 'parked', at: 1 }] })
  const route = makeRoute({ services: { skills: skillsService() }, store })

  const file = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: { name: 'imgurl' },
  })
  assert.equal(file.status, 200)
  assert.deepEqual(file.payload.value, {
    name: 'imgurl',
    path: userFile,
    content: '# imgurl body\n',
    source: 'file',
  })

  const project = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: { name: 'proj-skill', cwd: projectDir },
  })
  assert.equal(project.status, 200)
  assert.deepEqual(project.payload.value, {
    name: 'proj-skill',
    path: projectFile,
    content: '# project body\n',
    source: 'file',
  })

  const disabled = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: { name: 'parked' },
  })
  assert.equal(disabled.status, 200)
  assert.deepEqual(disabled.payload.value, {
    name: 'parked',
    path: disabledFile,
    content: '# parked body\n',
    source: 'disabled',
  })

  const virtual = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: { name: 'virtual-skill' },
  })
  assert.equal(virtual.status, 200)
  assert.deepEqual(virtual.payload.value, {
    name: 'virtual-skill',
    path: '/nonexistent/virtual/SKILL.md',
    content: '# virtual body\n',
    source: 'provider',
  })
})

test('POST /skill/read：缺 name 400；目录里没有 404；正文读不到 404；disabled 行文件丢了也 404', async () => {
  const store = await makeStore({ disabledSkills: [{ root: 'dsh', name: 'parked2', at: 1 }] })
  const route = makeRoute({ services: { skills: skillsService({ get: () => undefined }) }, store })

  const missing = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: {},
  })
  assert.equal(missing.status, 400)
  assert.equal(missing.payload.error.message, 'name is required')

  const notFound = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: { name: 'nope' },
  })
  assert.equal(notFound.status, 404)
  assert.equal(notFound.payload.error.code, 'skill-not-found')
  assert.equal(notFound.payload.error.message, '没有这个 skill：nope')

  const unreadable = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: { name: 'broken-skill' },
  })
  assert.equal(unreadable.status, 404)
  assert.equal(unreadable.payload.error.code, 'skill-unreadable')
  assert.match(unreadable.payload.error.message, /broken-skill 没有可读的正文/)

  const gone = await callRoute(route, {
    method: 'POST',
    url: '/context-domains/api/skill/read',
    body: { name: 'parked2' },
  })
  assert.equal(gone.status, 404)
  assert.equal(gone.payload.error.code, 'skill-not-found')
})
