#!/usr/bin/env node
// Independent reproduction of the three "found but not fixed" items recorded in BLOCKED.md.
// Read-only against the plugin source: it imports the package modules from this worktree.
// Usage: node check/probes.mjs <1|2|3>
// Each probe runs in its own process so module-level state (init, harnessStats) cannot leak.
import assert from 'node:assert'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PKG = path.join(ROOT, 'packages', 'dsh-horon')
const which = process.argv[2]

const support = await import(path.join(PKG, 'tests', 'support.mjs'))
const { API, callRoute, cleanupTempDirs, findPython, isolateHome, makePlugin, makeRuntimeSource, tempDir } = support

// Must run before any plugin module is imported (the plugin derives its defaults from HOME).
await isolateHome(`chk-bug${which}-`)

try {
  if (which === '1') {
    const python = findPython()
    assert.ok(python, 'python is required for the runtime fixture')
    const source = await makeRuntimeSource()
    const dataDir = await tempDir('chk-bug1-data-')
    const badPython = path.join(await tempDir('chk-bug1-bin-'), 'no-such-python')
    const plugin = await makePlugin({
      source,
      python: badPython,
      dataDir,
      hooks: true,
      project: false,
      skills: false,
      wait: true,
    })
    const preStep = plugin.handlers.get('agent/pre-step')?.[0]
    assert.ok(preStep, 'agent/pre-step is registered')
    const agent = { id: 'chk-bug1', session: { header: { cwd: process.cwd() } } }
    const bannerCount = async (text) => {
      const message = { source: { kind: 'user' }, content: text }
      const decision = await preStep(
        { agent, messages: [message] },
        async () => ({ kind: 'enter', messages: [message] }),
      )
      const texts = (decision.messages ?? [])
        .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
        .map((block) => block?.text ?? '')
      return texts.filter((t) => t.includes('运行时提醒与拦截暂时不可用')).length
    }
    const first = await bannerCount('one')
    const second = await bannerCount('two')
    console.log(
      JSON.stringify({ bug: 1, firstTurnBanners: first, secondTurnBanners: second }),
    )
    console.log(
      first === 1 && second >= 1
        ? 'REPRODUCED: the GUARD_DOWN banner is injected again on the second turn while the interpreter is missing'
        : 'NOT_REPRODUCED: the banner was not repeated',
    )
  } else if (which === '2') {
    const python = findPython()
    assert.ok(python, 'python is required for the runtime fixture')
    const source = await makeRuntimeSource()
    const dataDir = await tempDir('chk-bug2-data-')
    const plugin = await makePlugin({
      source,
      python,
      dataDir,
      hooks: false,
      project: true,
      skills: false,
      config: { projectDir: '../escape' },
    })
    const tool = plugin.tools.get('horon')
    const res = await callRoute(plugin, { method: 'GET', url: `${API}/config` })
    const body = JSON.parse(res.text)
    let rejected = false
    try {
      await tool.execute(
        { args: ['project', 'root'] },
        { agent: { id: 'chk-bug2', session: { header: { cwd: process.cwd() } } } },
      )
    } catch (error) {
      rejected = /Unknown command: project/.test(String(error?.message))
    }
    console.log(
      JSON.stringify({
        bug: 2,
        configApiProject: body.config.project,
        configApiProjectDir: body.config.projectDir,
        toolAdvertisesProject: /Project knowledge subcommands/.test(tool.description),
        toolRejectsProjectSubcommand: rejected,
      }),
    )
    console.log(
      body.config.project === true && !/Project knowledge subcommands/.test(tool.description) && rejected
        ? 'REPRODUCED: GET config reports project:true while the tool has the project surface switched off'
        : 'NOT_REPRODUCED',
    )
  } else if (which === '3') {
    const python = findPython()
    assert.ok(python, 'python is required for the runtime fixture')
    const source = await makeRuntimeSource()
    const dataDir = await tempDir('chk-bug3-data-')
    const badPython = path.join(await tempDir('chk-bug3-bin-'), 'no-such-python')
    const plugin = await makePlugin({
      source,
      python: badPython,
      dataDir,
      hooks: false,
      project: false,
      skills: false,
      wait: true,
    })
    const tool = plugin.tools.get('horon')
    let toolError = null
    try {
      await tool.execute(
        { args: ['login'] },
        { agent: { id: 'chk-bug3', session: { header: { cwd: process.cwd() } } } },
      )
    } catch (error) {
      toolError = String(error?.message ?? error)
    }
    console.log(
      JSON.stringify({
        bug: 3,
        localReady: plugin.local.ready,
        pythonReady: plugin.local.pythonReady,
        configuredPython: plugin.local.python,
        pythonExists: false,
        toolError: toolError?.split('\n')[0],
      }),
    )
    console.log(
      plugin.local.ready === true && plugin.local.pythonReady === true && /ENOENT|spawn/.test(toolError ?? '')
        ? 'REPRODUCED: status says ready although the configured interpreter path does not exist'
        : 'NOT_REPRODUCED',
    )
  } else {
    console.error('usage: node check/probes.mjs <1|2|3>')
    process.exitCode = 2
  }
} finally {
  await cleanupTempDirs()
}
