/**
 * 行内配置：当前没有需要部署方调的旋钮。
 *
 * 旧版本里的领域相关键（skillGate / protectedTools / allowEmptyToolSet /
 * managedPresets / manageUnknownPresets）随「领域」概念一起废弃；这里保留归一函数，
 * 让还在传这些键的 profile 不至于因为未知字段报错。
 */
export const DEFAULTS: Readonly<Record<string, never>> = {}

/** 宽松归一：未知键一律忽略，坏配置不让插件挂不上。 */
export function normalizeConfig(raw: unknown): Record<string, never> {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const config: Record<string, never> = { ...DEFAULTS }
  // 目前没有可接受字段；显式列一下，方便以后加键时知道这里要改。
  void input
  return config
}
