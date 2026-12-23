// 门禁用例（坏样例）：SDK 的 provider.register() 等价于注册全局。
export function install(provider: { register(): void }): void {
  provider.register()
}
