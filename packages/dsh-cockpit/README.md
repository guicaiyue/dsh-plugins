# dsh-cockpit

DeepSeek Harness 的统一驾驶舱插件：一个左侧入口 + 一个主页面，把其它插件的页面收进同一个标签页界面。

## 已集成页面

- `dsh-horon` — Horon 记忆 / 本地运行时状态与 Horon 配置
- `dsh-archify-projects` — 架构建模工作台
- `@xirizhi/dsh-credentials-vaultwarden` — 凭证库
- `@xirizhi/dsh-plugin-updater` — 插件更新

其它插件不再保留各自的页面入口（`sidebar.panellist` / `main`）；所有插件页面统一登记到本插件的 `cockpit.page`，由本插件管理左侧入口、标签顺序与渲染。未安装本插件时，这些页面不会出现。Horon 配置页也登记在驾驶舱；上下文领域、左栏菜单等设置型页面继续放在 DSH Settings，不占驾驶舱标签。

## 页面登记协议

驾驶舱在主页面注册时声明 `cockpit.page` keyed 子插槽（root scope）。其它插件用 `ctx.slots.inject('cockpit.page', () => ctx.slots.register({ name: 'cockpit.page', key, order, label, locale, inject }, Component))` 登记页面。驾驶舱动态读取插槽条目，按 `order` 排序显示标签，并用 `renderSlot('cockpit.page', {}, { entryKey })` 渲染当前页面。

没有安装驾驶舱时该插槽不存在，`slots.inject` 的回调不会执行；页面插件不受影响。

## 配置

无需配置。选择会保存在浏览器 `localStorage` 的 `dsh-cockpit:active` 键。

## 开发与验证

```bash
node scripts/syntax-check.mjs
node --test "test/*.mjs"
node --check client.js
```

页面组件由其它插件提供；驾驶舱只负责标签、选择和插槽渲染。
