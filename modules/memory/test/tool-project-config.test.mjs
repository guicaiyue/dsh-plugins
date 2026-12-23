// `project` configuration: project:false removes the project surface from the tool, an invalid
// projectDir turns the project feature off, and a valid custom projectDir is used by `horon project`.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import {
  cleanupTempDirs,
  findPython,
  isolateHome,
  makePlugin,
  makeRuntimeSource,
  tempDir,
} from './support.mjs'

const env = await isolateHome()
const python = findPython()
assert.ok(python, 'python is required for the local runtime fixture')
const source = await makeRuntimeSource()
const repo = await tempDir('dsh-horon-project-config-repo-')
fs.mkdirSync(path.join(repo, 'docs', 'horon'), { recursive: true })
fs.writeFileSync(path.join(repo, 'docs', 'horon', 'index.md'), '# default index\n', 'utf8')

let counter = 0
async function pluginWith(config) {
  counter += 1
  const dataDir = await tempDir(`dsh-horon-project-config-${counter}-`)
  return makePlugin({
    source,
    python,
    dataDir,
    hooks: false,
    skills: false,
    config,
  })
}

const execWith = (cwd) => ({ agent: { id: 'test-agent', session: { header: { cwd } } } })

after(async () => {
  await cleanupTempDirs()
})

test('project:false removes the project note and rejects project subcommands', async () => {
  const plugin = await pluginWith({ project: false })
  const tool = plugin.tools.get('horon')
  assert.doesNotMatch(tool.description, /Project knowledge subcommands/)
  assert.doesNotMatch(tool.description, /horon-project skill/)
  assert.match(tool.description, /horon-cli skill/)
  await assert.rejects(
    () => tool.execute({ args: ['project', 'root'] }, execWith(repo)),
    /Unknown command: project/,
  )
})

test('an invalid projectDir turns the project feature off', async (t) => {
  for (const projectDir of ['../escape', '/abs/path', 'a/../b', './', 5]) {
    await t.test(JSON.stringify(projectDir), async () => {
      const plugin = await pluginWith({ project: true, projectDir })
      const tool = plugin.tools.get('horon')
      assert.doesNotMatch(tool.description, /Project knowledge subcommands/)
      await assert.rejects(
        () => tool.execute({ args: ['project', 'root'] }, execWith(repo)),
        /Unknown command: project/,
      )
    })
  }
})

test('a valid custom projectDir is used by horon project', async () => {
  const repo2 = await tempDir('dsh-horon-custom-project-repo-')
  fs.mkdirSync(path.join(repo2, 'knowledge', 'horon'), { recursive: true })
  fs.writeFileSync(path.join(repo2, 'knowledge', 'horon', 'index.md'), '# custom index\n', 'utf8')
  const plugin = await pluginWith({ project: true, projectDir: 'knowledge/horon' })
  const tool = plugin.tools.get('horon')
  assert.match(tool.description, /Project knowledge subcommands/)
  assert.match(tool.description, /knowledge\/horon/)
  const out = await tool.execute({ args: ['project', 'root'] }, execWith(repo2))
  assert.match(out, /# custom index/)
})
