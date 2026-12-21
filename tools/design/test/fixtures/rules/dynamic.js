// 动态表达式替换成哨兵：落在动态片段里的值不判，动态片段之后的偏移必须仍然正确
const accent = 'red'

export const CSS = `
.dyn-color { color: ${accent}; }
.dyn-size { height: ${accent.length}px; }
.dyn { font-size: 13.6px; }
`
