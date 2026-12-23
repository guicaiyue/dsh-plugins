// 上下文领域（context-domains）Host 半边。
//
// 现在只做两件事：
//   1. 把「非项目级」的 skill 按级别（用户 / 插件 / 预设）列给驾驶舱页面；
//   2. 接管上下文压缩阈值（compaction-basic 的压力线）。
//
// 「领域」是早期草稿：当时把插件设计成「一批 skill / tool 的命名集合 + 会话级整块开关」，
// 那是在还没摸清 DSH 的加载机制时定的。后来确认 skill 的可见性由 preset 组合、运行时注册
// 与磁盘根决定，领域这层抽象既遮不干净也加不了东西，已整体移除（v0.5）。
import { createRuntime } from './lib/runtime.mjs'

export const name = 'context-domains'

/** 没有这两个服务就挂不上 HTTP 路由，直接不激活而不是抛错。 */
export const inject = ['webServer', 'connection']

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} config - 行内配置（cordis.patch.yml 的 config）
 */
export function apply(ctx, config) {
  return createRuntime(ctx, config)
}
