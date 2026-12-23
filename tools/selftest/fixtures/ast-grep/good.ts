// 好样例：不命中 no-console-log 规则。
console.info('ok')

function log(message: string): void {
  void message
}

log('via helper')
