// Fixture: K13 page catalog with a missing key, label drift, order drift and a stale key.
export const PAGE_CATALOG = [
  { key: 'missing-target', label: '缺视觉目标', module: 'demo', order: 30 },
  { key: 'label-drift', label: '标签漂移X', module: 'demo', order: 40 },
  { key: 'order-drift', label: '顺序漂移', module: 'demo', order: 51 },
  { key: 'keyless-target', label: '缺 key 目标', module: 'demo', order: 60 },
  { key: 'ghost-catalog', label: '幽灵目录项', module: 'demo', order: 99 },
]
