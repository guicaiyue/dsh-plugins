/**
 * 「Preset → 定制」页里的模块内置组合与子代理卡片。
 *
 * 解决两个问题：
 *   1. Archify 内部组合为了不污染新建会话下拉，刻意不走 `agentPresets.register`，
 *      只在内核 `preset-owners` 记归属（带 `summary`）——管理台原先看不到，造成黑灯瞎火。
 *   2. 模块贡献的子 Preset（如外壳 `design-system`）落在 `agents.json` 里被归为「我的 Preset」，
 *      用户去「定制」找时找不到；这里按 `child-presets` 贡献记录把它同时映射为可编辑卡片。
 */
import { listChildPresetContributions, listPresetOwners } from '@dsh-harness/kernel/host'

import type { AgentCatalog, ModulePresetCard } from '../../shared/agents/types.ts'
import type { AgentProfile } from './store.ts'

export function buildModulePresetCards(
  ctx: object,
  data: AgentProfile,
  statusOf: (presetId: string) => ModulePresetCard['status'],
): NonNullable<AgentCatalog['modulePresets']> {
  const cards: ModulePresetCard[] = []

  for (const owner of listPresetOwners(ctx)) {
    if (!owner.internal) continue
    const summary = owner.summary
    cards.push({
      id: owner.id,
      name: owner.name ?? owner.id,
      description: summary?.rows[0] ? summary.sourceModule : '模块内部执行组合',
      kind: 'internal',
      sourceModule: summary?.sourceModule ?? owner.owner,
      owner: owner.owner,
      status: 'ready',
      invocation: summary?.invocation ?? '',
      visibility: summary?.visibility ?? '',
      sections: (summary?.rows ?? []).map((row) => ({ title: row.title, lines: [...row.lines] })),
    })
  }

  for (const contribution of listChildPresetContributions(ctx)) {
    const entry = data.entries.find((row) => row.id === contribution.id)
    const current = entry?.current
    if (!entry || !current) continue
    const def = current.definition
    const skills = def.skills
    const scope = def.childScope
    const tools = def.tools ?? []
    cards.push({
      id: contribution.id,
      customId: entry.id,
      presetId: current.presetId,
      name: def.name || contribution.id,
      description: def.description,
      kind: 'child',
      sourceModule: `自定义存储中的模块子 Preset（来源贡献：${contribution.owner}）`,
      owner: contribution.owner,
      status: statusOf(current.presetId),
      invocation: '主会话在「新建页面/抽屉表单/页面结构重组/原型设计」等场景通过 preset_subagent 工具自动发现并委派；也可在会话提示里点名「派设计系统原型子代理」。',
      visibility: scope
        ? scope.mode === 'global'
          ? '子会话全局可见（所有持有 preset_subagent 工具的主会话可委派）；不占用主会话新建下拉的正常模式选项。'
          : `仅对指定主会话开放：${(scope.parents ?? []).join('、') || '（未绑定）'}`
        : '子会话可见范围未声明',
      sections: [
        { title: `工具白名单（声明 ${tools.length} 项）`, lines: [tools.join(' / ') || '（未声明）'] },
        {
          title: '技能与模型策略',
          lines: [
            `技能：${skills.mode}${skills.mode === 'pick' ? `（保留：${skills.keep.join(' / ')}）` : ''}`,
            `模型：${def.model.mode === 'inherit' ? '继承父会话模型' : def.model.mode === 'fixed' ? `固定模型 ${def.model.provider}/${def.model.model}` : '按配置选择'}`,
          ],
        },
        { title: 'Persona（系统提示词前缀）', lines: def.persona.prefix.split('\n').filter(Boolean) },
      ],
    })
  }
  return cards
}
