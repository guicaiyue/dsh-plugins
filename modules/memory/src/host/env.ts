// Copy the shared data-dir env file into a runtime tree and pin HORON_DB.
//
// The plugin does not translate or migrate variable names. Upstream Horon's own
// backend/env_file.py reads and migrates its .env; configuration for models and API keys lives in
// the plugin's profile config and DSH credentials instead.

import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

export interface WriteRuntimeEnvOptions {
  readonly appDir: string
  readonly envFile: string
  readonly dbFile: string
  readonly log?: ((message: string) => void) | undefined
}

export async function writeRuntimeEnv({ appDir, envFile, dbFile, log = () => {} }: WriteRuntimeEnvOptions): Promise<void> {
  const file = path.join(appDir, '.env')
  let body = ''
  if (existsSync(envFile)) {
    body = await fs.readFile(envFile, 'utf8')
    log(`seeded app/.env from ${envFile}`)
  }
  const lines = body.split(/\r?\n/).filter((line) => !/^\s*HORON_DB\s*=/.test(line))
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop()
  lines.push(`HORON_DB=${dbFile}`)
  await fs.writeFile(file, `${lines.join('\n')}\n`, 'utf8')
}
