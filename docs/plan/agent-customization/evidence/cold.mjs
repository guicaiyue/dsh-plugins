import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
const base = resolve(process.argv[2])
const root = resolve(process.argv[3])
const [switched, original] = JSON.parse(readFileSync(join(root, 'ids.json'), 'utf8'))
process.env.HOME = join(root, 'user')
process.env.DSH_HOME = join(root, 'data')
process.env.DSH_TELEMETRY_DISABLED = '1'
process.chdir(join(root, 'work'))
const { runProfile } = await import(join(base, 'dsh/lib/profile-boot.js'))
const { loadLayeredEnv } = await import(join(base, 'dsh-app-boot/lib/index.js'))
const { ctx, shutdown } = await runProfile({
  profile: 'web',
  patchFiles: [],
  args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  environment: loadLayeredEnv('dsh'),
})
try {
  ctx.on('agent/pre-step', () => {
    throw Error('model disabled')
  })
  async function resume(sessionId) {
    await ctx.sessionController.rename({ sessionId, title: 'Probe' })
    return ctx.agents.get(sessionId)
  }
  assert.equal(ctx.agentPresets.composedPreset((await resume(switched)).ctx), 'chat')
  await assert.rejects(resume(original), /Unknown agent preset/)
  const dispose = await ctx.agentPresets.register({
    id: 'probe-child',
    plugins: [{ name: '@deepseek-ai/dsh-tool-registry-native', config: { allow: [] } }],
  })
  const restored = await resume(original)
  assert.equal(ctx.agentPresets.composedPreset(restored.ctx), 'probe-child')
  assert.deepEqual(ctx.tools.getAll(restored), [])
  await dispose()
  console.log('LAB cold PASS')
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await shutdown.shutdown(process.exitCode ?? 0)
}
