# 设计检查报告

| 指标 | 数值 |
|---|---|
| 扫描文件 | 201 |
| 违规 | 0 |
| 可自动修复（fixable ∧ confidence ≥ 0.8） | 0 |
| 需人判断 | 0 |
| 基线 | 基线 0 条；当前 0 条；无变化 |

## 按规则

没有违规。

## 按包

没有违规。

## 热点文件

没有违规。

## 基线

没有新增违规。

## @dsh-harness/ui-react 采用

| 指标 | 数值 |
|---|---|
| 组件契约总数 | 51 |
| 导入 ui-react 的文件 | 39 / 143 |
| 使用中的模块 | 6 / 7 |
| 已迁移页面（页面组件直接 import） | 11 / 12 |
| 已用契约 | 27 |
| 未映射到契约的导入符号 | 3 |
| 覆盖共享控件告警（no-shared-override） | 0 |

| 模块 | 导入文件 | 契约 | 页面（已迁移/总数） | 未迁移页面 | 覆盖告警 |
|---|---|---|---|---|---|
| `modules/archify` | 2/12 | 16 | 0/1 | `archify-projects` | 0 |
| `modules/context-domains` | 5/20 | 13 | 2/2 | — | 0 |
| `modules/credentials` | 6/13 | 12 | 1/1 | — | 0 |
| `modules/distribution` | 2/6 | 6 | 1/1 | — | 0 |
| `modules/memory` | 18/37 | 13 | 6/6 | — | 0 |
| `modules/shell` | 6/47 | 24 | 1/1 | — | 0 |

> 未映射到 51 项契约的导入符号（组件库有导出但契约未登记，或为类型/工具）：`Filter`、`SettingsGroup`、`SettingsRow`

## 命令

```bash
node tools/design/cli.mjs lint --all --format=agent
```
```bash
node tools/design/cli.mjs lint --project packages/<包> --format=agent
```
```bash
node tools/design/cli.mjs fix --project packages/<包> --write
```
```bash
node tools/design/cli.mjs baseline --update
```
```bash
node tools/design/cli.mjs report --format=markdown --out design-report.md
```
