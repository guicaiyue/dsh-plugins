# AGENTS.md — dsh-cockpit

`dsh-cockpit` 是 DSH 的统一驾驶舱插件：一个 `sidebar.panellist` 入口、一个 `main` 页面、一个 `cockpit.page` keyed 子插槽。

## 结构

- `index.js`：Host 半边，无服务、无路由、无状态（只导出 `name` / `apply`）。
- `client.js`：Client 半边（无构建步骤，`window.__ModuleLoader__.load` 直接注册）。它声明 `cockpit.page` 子插槽，动态读取其它插件的页面条目，按 `order` 排标签，用 `renderSlot` 渲染选中的页面。
- `locale/{zh,en}.json`：插件市场展示用的 `meta`。
- `docs/DETAIL.md`：插件详情页。
- `icon.svg`：原始驾驶舱图标。

## 页面登记约定

其它插件在自己的 Client 半边注册：

```js
ctx.slots.inject('cockpit.page', () =>
  ctx.slots.register(
    { name: 'cockpit.page', key: 'my-page', order: 20, label: () => t('nav'), locale: NS, inject: () => ({ t }) },
    MyPage,
  ),
)
```

`key` 稳定；`label` 可字符串或 thunk；`order` 小的在前。驾驶舱未安装时该插槽不声明，`slots.inject` 回调不执行，插件自己的页面不会被渲染。

## 约束

- 不要直接 import 其它插件；跨插件只通过 `cockpit.page` 插槽。
- 页面组件必须能独立渲染（不依赖原 `main` 槽的 owner props）；需要 `t` 的组件通过 `locale` 或 `inject` 获取。
- 样式只用 `--dsw-alias-*` 令牌，类名统一 `dwc-` 前缀；卸载时清理 `<style>`。
- 其它插件不再注册自己的 `sidebar.panellist` / `main`；页面统一只登记到 `cockpit.page`，由本插件管理入口与标签。Horon 配置页也登记在驾驶舱；上下文领域、左栏菜单等设置型页面继续留在 DSH Settings，不放进驾驶舱标签。

## 验证

```bash
node scripts/syntax-check.mjs
node --test "test/*.mjs"
```

真机验证：在临时 DSH profile 里同时加载本插件与页面插件，打开左侧「驾驶舱」，逐个切换标签并确认页面可交互、主题跟随、无 slot crash。
