import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { listGitNexusSkillNames, registerGitNexusSkills } from '../src/host/gitnexus-skills.ts'

function providerFor(resolve) {
  let provider
  registerGitNexusSkills({
    inject(keys, callback) {
      assert.deepEqual(keys, ['skills'])
      callback({ skills: { registerProvider(factory) { provider = factory() } } })
    },
  }, resolve)
  return provider
}

test('discovers installed flat and directory skills lazily and preserves resource roots', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gitnexus-skills-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'skills')
  const exe = join(root, 'dist/cli/index.js')
  const skill = name => `---\nname: gitnexus-${name}\ndescription: "Example"\n---\n${name}`
  await mkdir(join(root, 'dist/cli'), { recursive: true })
  await writeFile(exe, '')
  await mkdir(join(dir, 'gitnexus-plan'), { recursive: true })
  await writeFile(join(dir, 'gitnexus-plan/SKILL.md'), skill('plan'))
  await writeFile(join(dir, 'gitnexus-plan/README.md'), skill('extra'))
  await writeFile(join(dir, 'gitnexus-cli.md'), skill('cli'))
  await writeFile(join(dir, 'gitnexus-bad.md'), 'broken')
  await writeFile(join(dir, 'gitnexus-other.md'), skill('cli'))
  let installed
  const provider = providerFor(async () => installed)
  assert.deepEqual(await provider.list(), [])
  installed = exe
  assert.deepEqual(await provider.list(), [])
  assert.deepEqual(await listGitNexusSkillNames(exe), [])
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'gitnexus' }))
  const skills = await provider.list()
  assert.deepEqual(await listGitNexusSkillNames(exe), skills.map(s => s.name))
  assert.deepEqual(skills.map(s => s.name).sort(), ['gitnexus-cli', 'gitnexus-plan'])
  for (const summary of skills) {
    const result = await provider.get(summary)
    assert.equal(result.content, summary.name.slice('gitnexus-'.length))
    const base = result.content === 'plan' ? join(dir, 'gitnexus-plan') : dir
    assert.equal(result.resourceBase.path, base.replaceAll('\\', '/'))
    await assert.rejects(provider.get({ ...summary, locator: exe }), /unavailable/)
  }
  installed = undefined
  await assert.rejects(provider.get(skills[0]), /unavailable/)
})

test('missing optional service or failed executable resolution is harmless', async () => {
  registerGitNexusSkills({}, async () => undefined)
  assert.deepEqual(await providerFor(async () => { throw new Error('missing') }).list(), [])
})
