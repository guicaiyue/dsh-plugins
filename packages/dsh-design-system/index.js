/**
 * dsh-design-system — Host half.
 *
 * The design system itself is a Client-side asset: the browser half injects the
 * scoped tokens/kit and registers the cockpit gallery. The Host half only
 * contributes the `dsh-design` skill so future plugin pages are built with the
 * same tokens and kit instead of one-off styles.
 */
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-design-system'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SKILL_FILE = path.join(HERE, 'skills', 'dsh-design', 'SKILL.md')
const SKILL_PROVIDER = 'dsh-design-system'
const SKILL_RANK = 600

function parseSkill(raw, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match?.[1] === undefined) throw new Error(`${file} has no YAML frontmatter`)
  const field = (key) => {
    const found = new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(match[1])
    return found ? found[1].trim().replace(/^(['"])(.*)\1$/, '$2') : undefined
  }
  return {
    name: field('name'),
    description: field('description'),
    content: raw.slice(match[0].length).trim(),
  }
}

function registerSkill(ctx) {
  if (!existsSync(SKILL_FILE)) return
  const provider = {
    name: SKILL_PROVIDER,
    async list(options) {
      try {
        const raw = await fs.readFile(SKILL_FILE, { encoding: 'utf8', signal: options?.signal })
        const skill = parseSkill(raw, SKILL_FILE)
        if (!skill.description) return []
        return [
          {
            name: skill.name ?? 'dsh-design',
            description: skill.description,
            invocation: { modelInvocable: true, userInvocable: true },
            provider: SKILL_PROVIDER,
            source: 'bundled',
            rank: SKILL_RANK,
            resourceBase: { kind: 'directory', path: path.dirname(SKILL_FILE).split(path.sep).join('/') },
            locator: SKILL_FILE,
          },
        ]
      } catch {
        // Missing or malformed skill: register nothing rather than a broken entry.
        return []
      }
    },
    async get(candidate, options) {
      const { rank: _rank, locator, ...summary } = candidate
      const raw = await fs.readFile(locator, { encoding: 'utf8', signal: options?.signal })
      return { ...summary, content: parseSkill(raw, locator).content }
    },
  }
  ctx.inject(['skills'], (skillsCtx) => skillsCtx.skills.registerProvider(() => provider))
}

export function apply(ctx) {
  registerSkill(ctx)
}
