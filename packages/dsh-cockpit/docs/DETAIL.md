# 驾驶舱

`dsh-cockpit` 把一个左侧入口变成统一的插件页面驾驶舱。

## 用法

安装后在左侧栏点击 **驾驶舱**，顶部标签栏会列出当前已注册的插件页面。点标签切换页面；选择会记在浏览器本地，下次打开保持上次的页面。

当前集成：

- **Horon 记忆**（`dsh-horon`）：Horon 记忆 / 本地运行时状态页。
- **Horon 配置**（`dsh-horon`）：Horon 源码环境变量配置。
- **架构建模**（`dsh-archify-projects`）：Archify 项目台账与图谱工作台。
- **凭证库**（`@xirizhi/dsh-credentials-vaultwarden`）：凭证与插件私有状态页。
- **插件更新**（`@xirizhi/dsh-plugin-updater`）：检查并安装本仓库其它插件的 GitHub Release 构建。

其它插件不再保留各自的页面入口；这些页面只通过本驾驶舱提供，卸载驾驶舱插件后它们不会显示。Horon 配置页也由驾驶舱提供；上下文领域、左栏菜单等设置型页面继续留在 DSH Settings，不占驾驶舱标签。

## 给插件作者：登记页面

驾驶舱声明了一个 `cockpit.page` 的 keyed 子插槽（`scope: 'root'`）。插件只需把现有页面组件注册进去：

```js
ctx.slots.inject('cockpit.page', () =>
  ctx.slots.register(
    {
      name: 'cockpit.page',
      key: 'my-page',
      order: 20,
      label: () => t('nav'),
      locale: NS,
    },
    MyPage,
  ),
)
```

- `key` 是稳定页面 id，也是 `renderSlot` 的 `entryKey`；
- `label` 支持字符串或返回字符串的函数（跟随 locale 切换）；
- `order` 决定标签顺序，小的在前；
- 组件通过 `inject` 或 `locale` 拿自己的 `t`，和它原来在 `main` 里的用法一致。

驾驶舱未安装时 `cockpit.page` 插槽不会被声明，`slots.inject` 的回调不会执行，插件自己的入口不受影响。
