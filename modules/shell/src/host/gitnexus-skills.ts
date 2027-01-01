import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { parseSkill, SKILL_RANK, type SkillCtx, type SkillProvider, type SkillSummary } from './skill.ts'

type ResolveGitNexus = () => Promise<string | undefined>
const PROVIDER = 'harness-gitnexus'

// npm links point at dist/cli/index.js; npm on Windows and pnpm also use shims.
async function skillsDirectory(executable: string) {
  const bin = dirname(await realpath(executable))
  for (const root of [resolve(bin, '../..'), join(bin, 'node_modules/gitnexus'), resolve(bin, '../gitnexus')]) {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
      const directory = join(root, 'skills')
      if (manifest.name === 'gitnexus' && (await lstat(directory)).isDirectory()) return directory
    } catch {
      // Not this installation layout.
    }
  }
  return undefined
}

async function discover(resolveGitNexus: ResolveGitNexus, signal?: AbortSignal, only?: string) {
  const found = new Map<string, { summary: SkillSummary; content: string }>()
  try {
    const executable = await resolveGitNexus()
    if (!executable || !isAbsolute(executable)) return found
    const directory = await skillsDirectory(executable)
    if (!directory) return found
    // Only direct entries are skills. Nested Markdown files are supporting resources.
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const nested = entry.isDirectory()
      if (!nested && !(entry.isFile() && entry.name.endsWith('.md'))) continue
      const name = nested ? entry.name : entry.name.slice(0, -3)
      if (!/^gitnexus-[a-z0-9-]+$/u.test(name) || (only && only !== name)) continue
      if (!nested && found.has(name)) continue
      const file = nested ? join(directory, name, 'SKILL.md') : join(directory, entry.name)
      try {
        if (nested && !(await lstat(file)).isFile()) continue
        const skill = parseSkill(await readFile(file, { encoding: 'utf8', signal }), file)
        if (skill.name !== name || !skill.description || !skill.content) continue
        const summary: SkillSummary = {
          name, description: skill.description.replaceAll('\\"', '"').replaceAll("''", "'"),
          invocation: { modelInvocable: true, userInvocable: true },
          provider: PROVIDER, source: 'bundled', rank: SKILL_RANK,
          resourceBase: { kind: 'directory', path: dirname(file).split('\\').join('/') },
          locator: file,
        }
        found.set(name, { summary, content: skill.content })
      } catch {
        signal?.throwIfAborted()
      }
    }
  } catch {
    // GitNexus is optional and may be installed or removed while DSH is running.
    signal?.throwIfAborted()
  }
  return found
}

export async function listGitNexusSkillNames(bin: string): Promise<string[]> {
  return Array.from((await discover(async () => bin)).keys())
}

export function registerGitNexusSkills(ctx: SkillCtx, resolveGitNexus: ResolveGitNexus): void {
  ctx.inject?.(['skills'], scope => {
    const provider: SkillProvider = {
      name: PROVIDER,
      async list(options) {
        const skills = await discover(resolveGitNexus, options?.signal)
        return Array.from(skills.values(), skill => skill.summary)
      },
      async get(candidate, options) {
        const match = (await discover(resolveGitNexus, options?.signal, candidate.name)).get(candidate.name)
        if (!match || match.summary.locator !== candidate.locator) throw new Error('GitNexus skill unavailable')
        const { rank: _rank, locator: _locator, ...summary } = match.summary
        return { ...summary, content: match.content }
      },
    }
    scope.skills.registerProvider(() => provider)
  })
}
