// 好样例：满足 tsconfig.harness.json 的全部严格开关。
// - noUncheckedIndexedAccess：items[0] 是 string | undefined，必须先判空
// - exactOptionalPropertyTypes：可选属性只能省略，不能显式传 undefined
// - verbatimModuleSyntax：类型用 import type 引入

interface Options {
  readonly label?: string
}

const items: string[] = ['alpha', 'beta']
const first = items[0]
if (first !== undefined) {
  const upper: string = first.toUpperCase()
  void upper
}

const options: Options = {}
const label: string = options.label ?? 'default'
void label
