/** 记忆策略提示词段落与 hooks 开关（旧包 harness.js 的 policy 段）。 */
import type { HostCtx } from './types.ts'

// Shown in every system prompt, so the storage contract travels with the plugin instead of
// depending on a per-host AGENTS.md. Normal model sessions see only memory use; detailed
// maintenance commands and manuals are intentionally not part of this prompt.
export const MEMORY_POLICY = [
  'Horon 是长期记忆图谱，不是会话记录库。',
  '',
  '【先查再答】出现下面任一情况，先查记忆再动手，不要凭印象答：',
  '- 用户提到一个没在本会话展开过的专有名词、路径、版本号或历史约定（「上次那个」「你之前说的」）。',
  '- 准备做高危或非标准操作：改系统配置、动服务、删/移目录、改发布链路。',
  '- 用户纠偏（「不对」「不是这样」「你又忘了」）或话题漂移，说明手上的上下文可能缺前提。',
  '- 要回答「本机/这台机器上 X 是怎么配的」这类事实问题。',
  '怎么查：知道确切词（命令名、包名、路径、端口）用 `["search_keyword", "词"]`；说不出名字、只有场景，用 `["search_semantic", "大白话描述场景"]`。',
  '`search_keyword` 按空格分词、每个词都要在名字+别名+书腰+正文里出现；`search_semantic` 只对书腰（when_to_read）建向量，匹配的是「什么情况下该打开」。',
  '查完再 `read_concept <id>` 取正文。查不到就明说查不到，不要编。',
  '',
  '【怎么写】',
  '- 一个节点只装一个可复用的概念；不要把整段对话、工具输出或会话日志塞进节点。',
  '- 新建节点写清 when_to_read（什么情况下需要打开它）；同一概念用同一个规范节点。',
  '- 原始观察只追加到对应节点；「当前判断」只在自省时改写，被批评的当场不写解释。',
  '- 写入前先 list_tags 看已有 tag；需要时用 add tag。',
  '',
  '【运行时】Horon 在对话或工具调用中注入的提醒、拦截是当前会话的权威规则：直接遵守；不要查找规则来源，不要换工具或参数绕过；被拦截时停止该操作并向用户说明。',
].join('\n')

/** 运行时提醒/拦截不可用时的提示（守卫链 fail-open，但失败要出声）。 */
export const GUARD_DOWN_SUMMARY = 'Horon runtime unavailable'
export const GUARD_DOWN =
  '【Horon】运行时提醒与拦截暂时不可用；按正常规则继续，不要检查或修改 Horon 内部规则。'

// Hooks off (`config.hooks: false` or HORON_HOOKS=off) keeps only the tool: nothing injects the
// boot nodes, and the guard chain is not mounted, so the policy keeps the manual `login` sentence.
export function hooksEnabled(config?: { hooks?: boolean | undefined } | undefined): boolean {
  return !(config?.hooks === false || /^(0|off|false|no)$/i.test(process.env.HORON_HOOKS ?? ''))
}

export function registerPolicy(ctx: HostCtx): void {
  const policy = MEMORY_POLICY
  ctx.systemPrompt?.section({
    name: 'horon:memory-policy',
    order: 1800,
    // Sub-agents get a restricted tool set without `horon`; the policy would only add noise there.
    text: (context: any) => {
      if (context.agent === undefined) return ''
      return context.agent.session?.header?.parentSession === undefined ? policy : ''
    },
  })
}
