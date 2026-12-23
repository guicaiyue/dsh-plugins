/**
 * 可选的 agent 工具 `plugin_updater`（搬自旧包 `packages/dsh-plugin-updater/lib/tool.js`）。
 *
 * 工具名、参数（`action` / `name` / `all` / `refresh`，`required: ['action']`，
 * `additionalProperties: false`）与返回的 JSON 文本形状是冻结面；描述改成「只更新本合包
 * dsh-harness」。`check` 与 `update` 与界面共用同一个 updater 实例（同一份状态与安装逻辑）。
 */

import { TOOL_NAME } from '../shared/constants.ts'
import type { HostScope, LoggerLike, ToolDefinitionLike, ToolsLike } from './types.ts'
import type { Updater } from './updater.ts'

const DESCRIPTION =
  'Check or apply the GitHub Release update for the dsh-harness bundle that this distribution module is part of. ' +
  'The update downloads the versioned GitHub Release tarball (dsh-harness-<version>.tgz) through the profile plugin manager; npm is not used. ' +
  'action "check" reads the installed and latest versions; action "update" installs the newest release for name (dsh-harness), or for every managed entry when all=true. ' +
  'Local link/path installations are never overwritten.'

export interface ToolCtx {
  readonly tools?: ToolsLike | undefined
  effect?(fn: () => unknown, label?: string): unknown
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function argsRecord(args: unknown): Record<string, unknown> {
  return args !== null && typeof args === 'object' ? (args as Record<string, unknown>) : {}
}

export function registerTool(ctx: ToolCtx | HostScope, updater: Updater, logger: LoggerLike): void {
  const tools: ToolsLike | undefined = (ctx as ToolCtx).tools
  if (tools === undefined || typeof tools.register !== 'function') return
  const register = tools.register.bind(tools)
  try {
    const install = (): (() => void) | void => {
      const definition: ToolDefinitionLike = {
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
              description: 'Managed package name, directory name, or asset prefix, e.g. dsh-harness.',
            },
            all: {
              type: 'boolean',
              description:
                'With action=update, update every managed entry that has a newer Release.',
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
        async execute(args: unknown): Promise<string> {
          const record = argsRecord(args)
          const action = record.action
          if (action !== 'check' && action !== 'update') {
            throw new Error('action must be "check" or "update"')
          }
          const refresh = record.refresh === true
          if (action === 'check') {
            const state = await updater.state({ force: refresh })
            return JSON.stringify({ ok: true, status: state }, null, 2)
          }
          const all = record.all === true
          const name = typeof record.name === 'string' ? record.name.trim() : ''
          if (!all && name === '') throw new Error('action "update" needs name, or all=true')
          const selectors = all ? updater.config.managed.map((entry) => entry.name) : [name]
          const results: unknown[] = []
          for (const selector of selectors) {
            try {
              results.push(await updater.updatePackage(selector, { force: refresh }))
            } catch (error) {
              results.push({ status: 'failed', name: selector, error: messageOf(error) })
            }
          }
          return JSON.stringify(
            {
              ok: results.every(
                (item) => (item as { status?: unknown }).status !== 'failed',
              ),
              results,
            },
            null,
            2,
          )
        },
      }
      return register(definition)
    }
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => install(), 'harness-distribution: plugin_updater tool')
    } else {
      install()
    }
  } catch (error) {
    logger.warn?.(`tool registration skipped: ${messageOf(error)}`)
  }
}
