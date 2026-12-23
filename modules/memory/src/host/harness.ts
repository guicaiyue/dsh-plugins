/**
 * Harness 半边入口（旧包 `harness.js`）：注册 `horon` 工具、记忆策略提示词段落与生命周期钩子。
 *
 * 工具与钩子都在 `ctx.inject` 出来的子 scope 上注册；`apply` 只做装配。
 */
import { registerTool } from './tool.ts'
import { registerPolicy, hooksEnabled } from './policy.ts'
import { registerHooks } from './hooks.ts'
import type { HarnessConfig, HostCtx } from './types.ts'

export { defaultRoot, defaultPython } from './python.ts'
export { hooksEnabled }

export function applyHarness(ctx: HostCtx, config: HarnessConfig = {}): void {
  ctx.inject?.(['tools'], (toolsCtx: HostCtx) => registerTool(toolsCtx, config))
  ctx.inject?.(['systemPrompt'], (promptCtx: HostCtx) => registerPolicy(promptCtx))
  if (hooksEnabled(config)) registerHooks(ctx, config)
}
