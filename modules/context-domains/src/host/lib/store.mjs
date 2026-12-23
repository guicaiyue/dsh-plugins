// 单文档 JSON：只存「压缩阈值预算」这一项用户数据。
//
// 为什么不用 ctx.storageDomain：数据是单文档、低频写，引入 zod + storage-domain 的 spec
// 会给一个零依赖的手写 bundle 增加解析风险；插件自有 JSON 是架构允许的做法。
//
// v2 起文档不再有 domains / sessions：那是「领域」草稿留下的结构，读取旧文件时直接丢弃，
// 不迁移、不回写（旧文件的价值只剩 compaction，别的一律作废）。
// v3 增加 disabledSkills / disabledPlugins：记录本插件搬走或关掉的用户 skill 与插件，
// 页面据此把开关画成「关」，也保证能搬回来。
// v4 增加 hiddenPresetSkills：预设级 skill 的全局软隐藏名单（不搬文件，只在 agent scope 遮罩）。
// v5 增加 skillPresets / sessionPresets：用户维护的「技能预设」（仅限制 skill）与每个会话的选择。
// v6 曾短暂支持 mode：hide（列出的隐藏）/ only（只保留列出的）；现统一为「只保留所选」，
// 所以 v7 把 skillPresets 的名单字段统一为 keep；旧的 hidden（不论什么 mode）读作 keep，mode 丢弃。
import fs from 'node:fs/promises'
import path from 'node:path'

const VERSION = 7

export function emptyDocument() {
  return {
    version: VERSION,
    compaction: {},
    disabledSkills: [],
    disabledPlugins: [],
    providerPlugins: {},
    hiddenPresetSkills: [],
    skillPresets: [],
    sessionPresets: {},
    updatedAt: 0,
  }
}

function asRecords(value, required, optional = []) {
  const rows = []
  for (const item of Array.isArray(value) ? value : []) {
    if (item === null || typeof item !== 'object') continue
    const row = {}
    let ok = true
    for (const key of required) {
      if (typeof item[key] !== 'string' || item[key] === '') {
        ok = false
        break
      }
      row[key] = item[key]
    }
    if (!ok) continue
    for (const key of optional) {
      if (typeof item[key] === 'string' && item[key] !== '') row[key] = item[key]
    }
    if (item.pending === true) row.pending = true
    row.at = Number.isFinite(item.at) ? item.at : 0
    rows.push(row)
  }
  return rows
}

export function normalizeDocument(raw) {
  const doc = emptyDocument()
  if (raw === null || typeof raw !== 'object') return doc
  // 高于当前版本的文档：只读不写（未知字段会被丢掉，所以标记 readOnly，由调用方拒绝写入）
  if (Number.isFinite(raw.version) && raw.version > VERSION) doc.readOnly = true
  const compaction = raw.compaction !== null && typeof raw.compaction === 'object' ? raw.compaction : {}
  if (Number.isFinite(compaction.budgetTokens)) {
    doc.compaction = {
      budgetTokens: compaction.budgetTokens,
      at: Number.isFinite(compaction.at) ? compaction.at : 0,
    }
  }
  doc.disabledSkills = asRecords(raw.disabledSkills, ['root', 'name'])
  doc.disabledPlugins = asRecords(raw.disabledPlugins, ['provider'], ['entryId', 'moduleName'])
  // 预设级软隐藏名单：只要非空字符串；去重保序。
  const hidden = new Set()
  for (const name of Array.isArray(raw.hiddenPresetSkills) ? raw.hiddenPresetSkills : []) {
    if (typeof name === 'string' && name !== '') hidden.add(name)
  }
  doc.hiddenPresetSkills = [...hidden]
  // 技能预设：{ id, name, description?, keep[], at }；keep 是「保留名单」，其余全遮。
  // 兼容旧字段 hidden（v5 的隐藏名单 / v6 两种模式的名单）——按保留名单读。
  const presets = []
  const presetIds = new Set()
  for (const item of Array.isArray(raw.skillPresets) ? raw.skillPresets : []) {
    if (item === null || typeof item !== 'object') continue
    if (typeof item.id !== 'string' || item.id === '' || typeof item.name !== 'string' || item.name.trim() === '')
      continue
    if (presetIds.has(item.id)) continue
    presetIds.add(item.id)
    const keep = new Set()
    const source = Array.isArray(item.keep) ? item.keep : Array.isArray(item.hidden) ? item.hidden : []
    for (const name of source) {
      if (typeof name === 'string' && name !== '') keep.add(name)
    }
    presets.push({
      id: item.id,
      name: item.name.trim(),
      ...(typeof item.description === 'string' && item.description !== ''
        ? { description: item.description }
        : {}),
      keep: [...keep],
      at: Number.isFinite(item.at) ? item.at : 0,
    })
  }
  doc.skillPresets = presets
  // 会话 → 技能预设 id：只保留非空字符串对。
  const links = raw.sessionPresets !== null && typeof raw.sessionPresets === 'object' ? raw.sessionPresets : {}
  for (const [sessionId, presetId] of Object.entries(links)) {
    if (typeof sessionId === 'string' && sessionId !== '' && typeof presetId === 'string' && presetId !== '') {
      doc.sessionPresets[sessionId] = presetId
    }
  }
  // provider → entryId 的手工绑定：provider 名和包名对不上时，由用户在页面上指定一次。
  const linked = raw.providerPlugins !== null && typeof raw.providerPlugins === 'object' ? raw.providerPlugins : {}
  for (const [provider, entryId] of Object.entries(linked)) {
    if (typeof provider === 'string' && provider !== '' && typeof entryId === 'string' && entryId !== '') {
      doc.providerPlugins[provider] = entryId
    }
  }
  return doc
}

export function createStore({ file, logger, now = () => Date.now() }) {
  const listeners = new Set()
  let doc = emptyDocument()
  let chain = Promise.resolve()

  const log = (level, message) => {
    const fn = logger?.[level]
    if (typeof fn === 'function') fn.call(logger, `[context-domains] ${message}`)
  }

  const emit = (reason) => {
    for (const listener of listeners) {
      try {
        listener(doc, reason)
      } catch (error) {
        log('warn', `listener failed: ${error?.message ?? error}`)
      }
    }
  }

  async function persist(next) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.tmp-${process.pid}-${now()}`
    await fs.writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    await fs.rename(temp, file)
  }

  const store = {
    get file() {
      return file
    },
    /** 只读快照（不要改返回值）。 */
    document() {
      return doc
    },
    async ready() {
      return doc
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** 串行读-改-写；fn 收到可变副本，返回值透传给调用方。失败时内存与磁盘都不变。 */
    mutate(fn, reason = 'update') {
      const run = async () => {
        const next = structuredClone(doc)
        const result = await fn(next)
        if (next.readOnly === true)
          throw Object.assign(new Error('配置由更高版本的插件写入，只读'), { code: 'read-only' })
        next.updatedAt = now()
        await persist(next)
        doc = next
        emit(reason)
        return result
      }
      const next = chain.then(run, run)
      chain = next.then(
        () => undefined,
        () => undefined,
      )
      return next
    },
    async load() {
      try {
        const text = await fs.readFile(file, 'utf8')
        doc = normalizeDocument(JSON.parse(text))
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          // 坏文件：留证后从空文档起步，插件不至于整体不可用
          try {
            await fs.rename(file, `${file}.bad-${now()}`)
          } catch {
            /* 备份失败也要继续启动 */
          }
          log('warn', `state file unusable (${error?.code ?? error?.message}), started empty`)
        }
        doc = emptyDocument()
      }
      return doc
    },
  }
  return store
}
