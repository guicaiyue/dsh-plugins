/** Optional agent tool sharing the updater's live state and install path. */

import { messageOf } from './strings.js'

const TOOL_NAME = 'plugin_updater'

const DESCRIPTION =
  'Check or apply GitHub Release updates for the sibling DSH plugins managed by dsh-plugin-updater ' +
  '(dsh-leftpanel, dsh-context-domains, dsh-archify-projects, dsh-horon, dsh-credentials-vaultwarden by default). ' +
  'Updates download the versioned GitHub Release tarball through the profile plugin manager; npm is not used. ' +
  'action "check" reads installed and latest versions; action "update" installs the newest release for name, or for every managed plugin when all=true. ' +
  'Local link/path installations are never overwritten.'

export function registerTool(ctx, updater, logger) {
  const tools = ctx?.tools
  if (tools === undefined || typeof tools.register !== 'function') return
  try {
    const register = () => {
      const disposer = tools.register({
        name: TOOL_NAME,
        description: DESCRIPTION,
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['check', 'update'],
              description:
                'check: read installed/latest versions; update: install the newest Release tarball.',
            },
            name: {
              type: 'string',
              description:
                'Managed plugin package name, directory name, or asset prefix, e.g. dsh-leftpanel.',
            },
            all: {
              type: 'boolean',
              description:
                'With action=update, update every managed plugin that has a newer Release.',
            },
            refresh: {
              type: 'boolean',
              description: 'Force a fresh GitHub Releases check instead of using the short cache.',
            },
          },
          required: ['action'],
          additionalProperties: false,
        },
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: String(value) }],
        },
        async execute(args) {
          const action = args?.action
          if (action !== 'check' && action !== 'update') {
            throw new Error('action must be "check" or "update"')
          }
          if (action === 'check') {
            const state = await updater.state({ force: args?.refresh === true })
            return JSON.stringify({ ok: true, status: state }, null, 2)
          }
          const all = args?.all === true
          const name = typeof args?.name === 'string' ? args.name.trim() : ''
          if (!all && name === '') throw new Error('action "update" needs name, or all=true')
          const selectors = all ? updater.config.managed.map((entry) => entry.name) : [name]
          const results = []
          for (const selector of selectors) {
            try {
              results.push(await updater.updatePackage(selector, { force: args?.refresh === true }))
            } catch (error) {
              results.push({ status: 'failed', name: selector, error: messageOf(error) })
            }
          }
          return JSON.stringify(
            { ok: results.every((item) => item.status !== 'failed'), results },
            null,
            2,
          )
        },
      })
      return disposer
    }
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => register(), 'plugin-updater: tool')
    } else {
      register()
    }
  } catch (error) {
    logger.warn(`tool registration skipped: ${messageOf(error)}`)
  }
}
