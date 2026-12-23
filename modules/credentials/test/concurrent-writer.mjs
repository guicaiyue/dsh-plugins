#!/usr/bin/env node
/**
 * Child-process writer used by concurrency.test.mjs. Credentials and the
 * temporary state directory come from the test's environment; nothing is
 * printed except coordination lines and a safe error code.
 */
import path from 'node:path'
import { createProvider } from '../src/host/lib/provider.mjs'

const [mode, ...args] = process.argv.slice(2)
const stateDir = process.env.DSH_CV_STATE_DIR
const core = createProvider({
  config: {
    serverUrl: process.env.DSH_CV_URL,
    account: process.env.DSH_CV_ACCOUNT,
    password: process.env.DSH_CV_PASSWORD,
    configured: true,
  },
  env: undefined,
  stateDir,
  legacyPath: path.join(stateDir, '.credentials.yaml'),
  logger: { warn(message) { process.stderr.write(`warn: ${message}\n`) } },
})

function line(text) {
  process.stdout.write(`${text}\n`)
}

async function main() {
  if (mode === 'set') {
    await core.set(args[0], args[1])
  } else if (mode === 'unset') {
    await core.unset(args[0])
  } else if (mode === 'modifyRecord') {
    const [key, label, delay = '0'] = args
    await core.modifyRecord(key, async current => {
      line('mutate-started')
      if (Number(delay) > 0) await new Promise(resolve => setTimeout(resolve, Number(delay)))
      return {
        kind: 'grant',
        payload: { steps: [...(current?.payload?.steps ?? []), label] },
      }
    })
  } else {
    throw new Error('unknown mode')
  }
  line('done')
}

try {
  await main()
} catch (error) {
  process.stderr.write(`error: ${error?.code ?? 'unexpected-error'}\n`)
  process.exitCode = 1
} finally {
  await core.dispose()
}
