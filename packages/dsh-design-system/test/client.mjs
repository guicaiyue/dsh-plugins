import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const client = fs.readFileSync(path.join(ROOT, 'client/client.js'), 'utf8')

test('client registers the design-system cockpit page', () => {
  assert.match(client, /window\.__ModuleLoader__\.load\(\{/)
  assert.match(client, /id: 'dsh-design-system'/)
  assert.match(client, /name: 'cockpit\.page'/)
  assert.match(client, /key: 'design-system'/)
  assert.match(client, /\.dsh-ds/)
})

test('client carries scoped tokens, aliases and the .ds- kit', () => {
  assert.match(client, /--dsw-alias-bg-base: var\(--bg\)/)
  assert.match(client, /data-ds-dark-theme/)
  assert.match(client, /data-ds-design/)
  assert.match(client, /stone/)
  assert.match(client, /mist/)
  assert.match(client, /paper/)
  assert.match(client, /\.ds-btn/)
  assert.match(client, /\.ds-card/)
  assert.match(client, /overrideTokens/)
  assert.match(client, /settings\.general\.item/)
  assert.match(client, /dsh-design-theme/)
  assert.match(client, /dsg-set-card/)
  assert.doesNotMatch(client, /hostScoped|hostGlobal/)
  assert.match(client, /--dsw-alias-bg-base/)
})

test('host half registers the dsh-design skill', () => {
  const host = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')
  assert.match(host, /registerProvider/)
  assert.match(host, /dsh-design/)
  assert.ok(fs.existsSync(path.join(ROOT, 'skills/dsh-design/SKILL.md')))
  const skill = fs.readFileSync(path.join(ROOT, 'skills/dsh-design/SKILL.md'), 'utf8')
  assert.match(skill, /^---\r?\n[\s\S]*?name: dsh-design[\s\S]*?---/)
})

test('host token map covers all three designs with light/dark pairs', () => {
  const start = client.indexOf('const HOST_TOKENS = ')
  assert.ok(start >= 0)
  const end = client.indexOf('\n', start)
  const line = client.slice(start + 'const HOST_TOKENS = '.length, end).trim().replace(/;$/, '')
  const tokens = new Function(`return ${line}`)()
  for (const id of ['stone', 'mist', 'paper']) {
    const map = tokens[id]
    assert.ok(map, `${id} host tokens`)
    assert.equal(typeof map['--dsw-alias-bg-base'].light, 'string')
    assert.equal(typeof map['--dsw-alias-bg-base'].dark, 'string')
    assert.equal(typeof map['--dsw-radius-sm'].light, 'string')
    assert.equal(typeof map['--dsw-focus-ring-color'].dark, 'string')
  }
})
