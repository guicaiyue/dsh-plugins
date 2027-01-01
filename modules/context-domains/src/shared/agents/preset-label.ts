/** 工作区和会话清单共用：宿主没有本地化名称时，内置预设按 DSH 中文名显示。 */
const BUILTIN_LABELS = new Map([
  ['standard', '标准模式'], ['chat', '聊天模式'], ['ptc', 'PTC 模式'],
  ['minimal', '极简模式'], ['cordis', '创造模式'],
])

export function presetLabel(id: string, name?: string): string {
  return name && name !== id ? name : BUILTIN_LABELS.get(id) ?? id
}
