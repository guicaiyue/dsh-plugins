// 坏样例：三处都只有开了 tsconfig.harness.json 的开关才会报错。
// - TS2322 noUncheckedIndexedAccess：items[0] 可能是 undefined
// - TS2375 exactOptionalPropertyTypes：不能给可选属性显式赋 undefined
// - TS1484 verbatimModuleSyntax：类型必须用 import type
import { Payload } from './types'

interface Options {
  readonly label?: string
}

const items: string[] = ['alpha', 'beta']
const first: string = items[0]

const options: Options = { label: undefined }
const label: string = options.label

const payload: Payload = { id: 'x' }
void first
void label
void payload
