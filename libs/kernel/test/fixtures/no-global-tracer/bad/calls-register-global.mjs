// 门禁用例（坏样例）：OTel 内部 registerGlobal() 会往全局注册表里写东西。
export function install(registerGlobal) {
  return registerGlobal('diag', {}, {}, true)
}
