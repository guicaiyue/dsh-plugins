// 循环样例（A）：与 beta.js 互相 import；没有豁免路径，no-circular 必须报。
import { beta } from './beta.js'

export const alpha = beta
