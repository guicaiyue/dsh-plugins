// 冻结的对外标识 `storage.horon.theme`（值 `horon:theme`）：旧静态控制台删掉后，键名仍是用户
// 浏览器 profile 的兼容面（`check-migration` 的 M12 会核「旧浏览器 profile 原样」），所以这里钉住
// 常量本身，别让它在重构里被顺手改名或删掉。
import assert from 'node:assert/strict'
import test from 'node:test'
import { HORON_THEME_KEY } from '../src/shared/theme.ts'

test('Horon 主题键保持 horon:theme（契约 storage.horon.theme）', () => {
  assert.equal(HORON_THEME_KEY, 'horon:theme')
})
