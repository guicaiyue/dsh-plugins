/** kebab / Pascal / 标签文案的字符串处理（纯函数，生成器与自测共用）。 */

/** 允许的 id：小写字母开头，只含小写字母/数字/连字符。与 module.schema.json 的 id 规则一致。 */
export const ID_PATTERN = /^[a-z][a-z0-9-]*$/

/** `模块 id` 作为路径段必须是单段、安全（不能 `..`、不能含分隔符）。 */
export function assertId(value, label) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new Error(`${label} 必须是 kebab-case（小写字母开头，只含小写字母/数字/连字符）：${JSON.stringify(value)}`)
  }
  return value
}

/** `probe` / `probe-page` / `probePage` → `ProbePage`。 */
export function pascal(value) {
  return String(value)
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part !== '')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

/** `probe-page` → `Probe Page`（页面标签的默认值）。 */
export function titleCase(value) {
  const parts = String(value).split(/[^A-Za-z0-9]+/).filter((part) => part !== '')
  if (parts.length === 0) return String(value)
  return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ')
}

/** `module.json` 里的行名：`dsh-harness/<subpath>`。 */
export function rowName(subpath) {
  return `dsh-harness/${subpath}`
}

/** `module.json` 里的行 id：`harness-<subpath>`。 */
export function rowId(subpath) {
  return `harness-${subpath}`
}

/** 行自己的匿名信息路由。 */
export function infoPath(moduleId) {
  return `/api/harness/${moduleId}/info`
}
