interface ReviewedProfileTool {
  source: string
  writes: boolean
  access: string
}

export const reviewedProfileTools = new Map<string, ReviewedProfileTool>([
  ['horon', { source: 'dsh-harness/memory', writes: true, access: '可读写记忆与项目知识。' }],
  ['design_library', { source: 'dsh-harness/shell', writes: true, access: '可检索设计资料，并创建、修改和删除用户资料。' }],
  ['agent_config', { source: 'dsh-harness/context', writes: false, access: '可查看和预览 Preset，生成供用户导入的配置提案。提案不写入配置。' }],
])
