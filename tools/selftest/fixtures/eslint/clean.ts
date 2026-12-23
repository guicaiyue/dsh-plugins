// 健康样例：Promise 都被 await 或 void 处理，不触发任何类型感知规则。

async function load(): Promise<number> {
  return 1
}

async function run(): Promise<void> {
  const value = await load()
  if (value > 0) {
    void value
  }
}

void run()
