// 门禁用例（好样例）：禁词只出现在字符串与注释里，**不许**误报（第一版会误报，F5）。
// setGlobalTracerProvider / provider.register() / registerGlobal / diag.setLogger()
export const banned = ['setGlobalTracerProvider', 'registerGlobal', 'provider.register()', 'diag.setLogger']
export const message = `不许调 setGlobalTracerProvider 或 diag.setLogger`
export const pattern = /setGlobalTracerProvider|registerGlobal/u
