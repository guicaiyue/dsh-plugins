# 设计系统

`dsh-design-system` 把 cosyee 的设计系统带进 DeepSeek Harness 的插件页面：一套规范（颜色角色、阶梯、组件契约、版式、规则）、三套设计取值（暖石墨 stone / 冷雾 mist / 暖纸 paper，各含深浅）与 `.ds-*` 组件样式。

## 怎么用

1. 安装后在驾驶舱多出 **设计系统** 标签页：颜色、阶梯、组件（变体 × 状态 × 尺寸）、三套设计的实物陈列。
2. 页面根元素加 `.dsh-ds`（驾驶舱外壳已带），页面自动继承当前设计；宿主 `--dsw-alias-*` 在子树内映射到本设计系统，旧样式也会换色。
3. 顶部「设计」切换 stone / mist / paper，写入 `html[data-ds-design]` 与 `localStorage['dsh-design-system:design']`，所有带 `.dsh-ds` 的页面立即换装。深浅色跟随 DSH 主题（`body[data-ds-dark-theme]`）。
4. 安装本插件后还会注册 `dsh-design` skill，后续开发 DSH 插件页面时按它读取 `design/ui-spec.md`、用 `.ds-*` 与角色变量，不写死颜色和尺寸。
5. 主题切换入口是 DSH 设置 → 通用 → 外观主题（三张卡片），整站生效；驾驶舱「设计系统」页只做陈列。

## 规范

- `design/ui-spec.json`：角色、阶梯、组件契约、版式、规则（唯一来源）。
- `design/designs/*.json`：每套设计只填取值（`palette`、`scales`、`recipes`、`passthrough`）。
- 改 JSON 后 `node scripts/cli.mjs spec gen` 与 `node scripts/build.mjs`；`client/client.js` 是生成物。
