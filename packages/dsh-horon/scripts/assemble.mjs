#!/usr/bin/env node
// Assemble the local-only runtime inputs from a checked-out Horon repository.
//
//   node scripts/assemble.mjs --repo <horon> --skills --source
//
// Flags:
//   --repo <dir>     checked-out Horon repository (must contain frontend/cli.py)
//   --out <dir>      accepted for compatibility; no streamed artifact is produced
//   --skills         refresh <plugin>/skills from the pinned manuals
//   --source         refresh <plugin>/horon-src for the bundled local runtime

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN = path.dirname(HERE)

const SYSTEM_TAG_PLUGINS = ['state.py', 'action.py', 'result.py', 'exit.py']
const SKILLS = ['horon-cli', 'horon-circuit', 'horon-plugin']
const APP_FILES = ['run_gateway.py', 'opencode.json', 'requirements.txt', 'LICENSE', 'NOTICE']
const SKIP_NAMES = new Set(['__pycache__', 'node_modules', '.env', '.horon-local', 'dist', '.venv', 'vendor'])
const SKIP_SUFFIXES = ['.pyc', '.pyo', '.db', '.db-wal', '.db-shm', '.db-journal']
const ENV_JUNK = /^\.env\.(?:bak|tmp|migrating)(?:\.|$)/

function fail(message) {
  console.error(`assemble.mjs: ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const args = { skills: false, source: false }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--skills') args.skills = true
    else if (flag === '--source') args.source = true
    else if (flag === '--repo' || flag === '--out') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) fail(`${flag} needs a value`)
      args[flag.slice(2)] = value
      i += 1
    } else fail(`unknown argument ${flag}`)
  }
  if (args.repo === undefined) fail('--repo is required')
  if (!args.skills && !args.source) fail('nothing to do; pass --skills and/or --source')
  return args
}

function keep(source) {
  const base = path.basename(source)
  return (
    !SKIP_NAMES.has(base) &&
    !ENV_JUNK.test(base) &&
    !SKIP_SUFFIXES.some((suffix) => base.endsWith(suffix))
  )
}

function copy(from, to) {
  if (!fs.existsSync(from)) fail(`missing ${from}`)
  fs.cpSync(from, to, { recursive: true, filter: (source) => keep(source) })
}

function reset(dir) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

const args = parseArgs(process.argv.slice(2))
const REPO = path.resolve(args.repo)
if (!fs.existsSync(path.join(REPO, 'frontend', 'cli.py'))) {
  fail(`${REPO} does not look like a Horon repository (no frontend/cli.py)`)
}

const backendSrc = path.join(REPO, 'backend')
const tagPluginsSrc = path.join(backendSrc, 'tag_plugins')
const LEGACY_PLUGIN = path.join(backendSrc, 'harness', 'dsh-plugin')
const outsideExcluded = (source) =>
  ![tagPluginsSrc, LEGACY_PLUGIN].some((dir) => source === dir || source.startsWith(dir + path.sep))

if (args.skills) {
  const skillsOut = path.join(PLUGIN, 'skills')
  reset(skillsOut)
  for (const skill of SKILLS) {
    copy(path.join(REPO, '.agents', 'skills', skill, 'SKILL.md'), path.join(skillsOut, skill, 'SKILL.md'))
  }
  console.log(`skills: ${skillsOut}`)
}

if (args.source) {
  const sourceOut = path.join(PLUGIN, 'horon-src')
  reset(sourceOut)
  fs.cpSync(backendSrc, path.join(sourceOut, 'backend'), {
    recursive: true,
    filter: (source) => keep(source) && outsideExcluded(source),
  })
  fs.mkdirSync(path.join(sourceOut, 'backend', 'tag_plugins'), { recursive: true })
  for (const file of SYSTEM_TAG_PLUGINS) {
    const source = path.join(tagPluginsSrc, file)
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(sourceOut, 'backend', 'tag_plugins', file))
  }
  copy(path.join(REPO, 'frontend'), path.join(sourceOut, 'frontend'))
  for (const file of [...APP_FILES, 'requirements.lock.txt']) {
    const source = path.join(REPO, file)
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(sourceOut, file))
  }
  if (!fs.existsSync(path.join(sourceOut, 'requirements.lock.txt'))) {
    fs.copyFileSync(path.join(PLUGIN, 'requirements.lock.txt'), path.join(sourceOut, 'requirements.lock.txt'))
  }
  for (const skill of SKILLS) {
    copy(
      path.join(REPO, '.agents', 'skills', skill, 'SKILL.md'),
      path.join(sourceOut, '.agents', 'skills', skill, 'SKILL.md'),
    )
  }
  console.log(`source: ${sourceOut}`)
}
