// 模块边界：从 tools/eslint.boundaries.config.mjs 读出 depConstraints，判断一条依赖边是否越界。
//
// 优先动态 import 配置本身（唯一权威来源）；导入失败（缺依赖等）时退回正则解析同一份文件。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT } from './repo.mjs'

const CONFIG_FILE = 'tools/eslint.boundaries.config.mjs'

function normalize(rawConstraints) {
  return rawConstraints
    .filter((item) => item && typeof item.sourceTag === 'string')
    .map((item) => ({
      sourceTag: item.sourceTag,
      allowedTargetTags: Array.isArray(item.onlyDependOnLibsWithTags)
        ? item.onlyDependOnLibsWithTags
        : [],
    }))
}

function parseFromText() {
  let text
  try {
    text = readFileSync(path.join(ROOT, CONFIG_FILE), 'utf8')
  } catch {
    return null
  }
  const constraints = []
  const pattern = /sourceTag:\s*'([^']+)',\s*onlyDependOnLibsWithTags:\s*\[([^\]]*)\]/g
  for (const match of text.matchAll(pattern)) {
    const allowed = [...match[2].matchAll(/'([^']+)'/g)].map((item) => item[1])
    constraints.push({ sourceTag: match[1], allowedTargetTags: allowed })
  }
  return constraints.length > 0 ? constraints : null
}

let cached = null

/** @returns {{ file: string, source: 'import' | 'text' | 'none', constraints: { sourceTag: string, allowedTargetTags: string[] }[] }} */
export async function loadBoundaryConstraints() {
  if (cached) return cached
  try {
    const module = await import(pathToFileURL(path.join(ROOT, CONFIG_FILE)).href)
    const configs = Array.isArray(module.default) ? module.default : [module.default]
    for (const config of configs) {
      const rule = config?.rules?.['@nx/enforce-module-boundaries']
      if (!Array.isArray(rule)) continue
      const options = rule.find(
        (item) => item && typeof item === 'object' && Array.isArray(item.depConstraints),
      )
      if (options) {
        cached = { file: CONFIG_FILE, source: 'import', constraints: normalize(options.depConstraints) }
        return cached
      }
    }
  } catch {
    // 落到下面的文本解析
  }
  const fromText = parseFromText()
  cached = fromText
    ? { file: CONFIG_FILE, source: 'text', constraints: fromText }
    : { file: CONFIG_FILE, source: 'none', constraints: [] }
  return cached
}

/**
 * 判断「source 项目依赖 target 项目」是否越界。
 * @returns {{ status: 'allowed' | 'violation' | 'no-rule', rule: { sourceTag: string, allowedTargetTags: string[] } | null }}
 */
export function evaluateDependency(sourceTags, targetTags, constraints) {
  const matching = constraints.filter((rule) => sourceTags.includes(rule.sourceTag))
  if (matching.length === 0) return { status: 'no-rule', rule: null }
  for (const rule of matching) {
    const allowed = targetTags.some((tag) => rule.allowedTargetTags.includes(tag))
    if (!allowed) return { status: 'violation', rule }
  }
  return { status: 'allowed', rule: matching[0] }
}
