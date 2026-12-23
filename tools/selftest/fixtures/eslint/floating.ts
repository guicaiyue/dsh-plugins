// 坏样例：三种类型感知规则各触发一次。
// - no-floating-promises：load() 的 Promise 没被处理
// - await-thenable：await 一个数字
// - no-misused-promises：把 async 函数赋给返回 void 的回调

async function load(): Promise<number> {
  return 1
}

async function handle(): Promise<void> {
  return
}

async function run(): Promise<void> {
  load()
  await 42
  const callback: () => void = handle
  void callback
}

void run()
