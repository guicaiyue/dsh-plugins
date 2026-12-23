// 与 mobile-plugin 的存量循环同名、但不在 packages/dsh-mobile-plugin 下：
// no-circular 的豁免不能放过它。
import { manager } from './manager.js'

export const ota = manager
