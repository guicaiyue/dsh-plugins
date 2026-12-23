// 守卫样例：先 feature-detect 再调用。原始规则会同时报 1 条 guard（info）与 1 条调用（error），
// 由 tools/check-dsh-compat.mjs 按文件 + 守卫种类放行；这里自检守卫规则本身能否命中。
declare const connection: { requestRejection?: (req: string) => unknown }

export function guardedCall(): unknown {
  if (typeof connection.requestRejection === 'function') {
    return connection.requestRejection('req')
  }
  return undefined
}
