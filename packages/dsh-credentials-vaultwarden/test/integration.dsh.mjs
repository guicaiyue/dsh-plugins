#!/usr/bin/env node
/**
 * Opt-in temporary-profile probe for DSH itself.
 *
 * Uses a fresh `DSH_HOME` under a mkdtemp directory and links this package via
 * `dsh plugin add link:<packageRoot>`, then runs `--dump-config` to check that
 * the bundle patch composed the credentials-vaultwarden row. It never touches
 * the real profile directory and never boots the Web app. The DSH binary is
 * located via `DSH_BIN` or PATH; no machine-specific path is hardcoded.
 */

import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dsh = process.env.DSH_BIN || 'dsh'

function run(args, env) {
  return spawnSync(dsh, args, { encoding: 'utf8', env, timeout: 180000, maxBuffer: 8 * 1024 * 1024 })
}

async function main() {
  const version = run(['--version'], process.env)
  if (version.error || version.status !== 0) {
    console.log('skip: DSH CLI not available (set DSH_BIN or put dsh on PATH)')
    return
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'dsh-cv-profile-'))
  const home = path.join(temp, 'dsh-home')
  const env = { ...process.env, DSH_HOME: home }
  try {
    await mkdir(home, { recursive: true })
    const added = run(['plugin', '--profile', 'web', 'add', `link:${packageRoot}`], env)
    if (added.status !== 0) {
      console.error('profile probe failed: could not link the package into the temporary profile')
      if (added.stderr) console.error(added.stderr.trim().split('\n').slice(-8).join('\n'))
      process.exitCode = 1
      return
    }
    const dump = run(['--profile', 'web', '--dump-config'], env)
    if (dump.status !== 0) {
      console.error('profile probe failed: dump-config did not compose')
      if (dump.stderr) console.error(dump.stderr.trim().split('\n').slice(-8).join('\n'))
      process.exitCode = 1
      return
    }
    const text = dump.stdout
    const checks = [
      ['@xirizhi/dsh-credentials-vaultwarden', 'plugin row'],
      ['credentials-vaultwarden', 'bundle row id'],
      ['@deepseek-ai/dsh-credentials-local', 'disabled base row assertion'],
    ]
    for (const [needle, label] of checks) {
      if (!text.includes(needle)) {
        console.error(`profile probe failed: composed config is missing ${label}`)
        process.exitCode = 1
        return
      }
    }
    console.log('dsh profile probe ok: temporary profile composed the credentials-vaultwarden row')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

await main()
