import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { emptyDocument } from '../src/host/store.ts'
import { prepareAgentService } from '../src/host/agents/service.ts'
import { createPresetMasker } from '../src/host/preset-hide.ts'

const working = { document: emptyDocument }

export async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-agent-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

export async function packageFixture(dir, runtimeVersion, nativeVersion = runtimeVersion) {
  const packages = [
    'dsh', 'dsh-tool-registry-native', 'dsh-persona', 'dsh-agent-instructions',
    'dsh-tool-fs', 'dsh-tool-fs-search', 'dsh-tool-subagent', 'dsh-compaction-basic',
    'dsh-command-compact', 'dsh-compaction-tool-result-pruner',
  ]
  for (const name of packages) {
    const path = join(dir, 'node_modules', '@deepseek-ai', name)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'index.js'), '')
    const version = name === 'dsh-tool-registry-native' ? nativeVersion : runtimeVersion
    await writeFile(join(path, 'package.json'), JSON.stringify({ name, version, main: 'index.js' }))
  }
}

export function host(dir, extra = {}) {
  const registered = new Map()
  const foreign = new Set()
  const lifecycle = { released: [], disposed: [], events: new Map(), broken: false }
  const services = {
    profileContext: { installAnchor: join(dir, 'anchor.js'), name: 'web' },
    workingDirectory: {},
    agents: {},
    tools: {},
    systemPrompt: {},
    fs: {},
    subprocess: {},
    llm: {},
    tokenMeter: {},
    sessions: {},
    sessionProjections: {},
    commands: {},
    agentPresets: {
      async register(preset) {
        if (registered.has(preset.id) || foreign.has(preset.id)) throw new Error('duplicate')
        registered.set(preset.id, preset)
        return async () => { lifecycle.released.push(preset.id); registered.delete(preset.id) }
      },
      async resolve(id) {
        if (!registered.has(id)) throw new Error('missing')
        return { id, ...(lifecycle.broken ? { broken: '/hidden/path from private fixture' } : {}) }
      },
      async compositionInventory() {
        const rows = (plugins, parent = '') => plugins.flatMap((plugin) => {
          const entryId = parent + plugin.id
          return plugin.group ? rows(plugin.config, entryId + ':')
            : [{ entryId, moduleName: plugin.name, enabled: true, fiberState: 2, config: plugin.config }]
        })
        return [...registered.values()].map((preset) => ({
          id: preset.id, name: preset.name, description: preset.description, isDefault: false, rows: rows(preset.plugins),
        }))
      },
      composedPreset() { return null },
    },
    ...extra,
  }
  const ctx = {
    get(name) { return services[name] },
    effect(init) { lifecycle.disposed.push(init()) },
    on(name, cb) { lifecycle.events.set(name, cb) },
  }
  return { ctx, lifecycle, registered, foreign }
}

export function start(ctx, file) {
  const prepared = prepareAgentService(ctx, working, file)
  return prepared.start(createPresetMasker({ ctx, store: working, managedKeep: prepared.managedKeep }))
}
