# SH3 · 外壳 · 左侧面板 —— 进度（已完成）

分支 `wp/sh3`（工作树 `~/work/worktrees/dsh-plugins/sh3`）。任务书 `docs/plan/briefs/SH3.md`，
通用规矩 `docs/plan/briefs/M2-RULES.md`。结论与证据在 `RESULT.md`，跨地界的三件事在 `BLOCKED.md`。

## 两次提交

| 提交 | 内容 |
| ---- | ---- |
| `c206341` | **搬**：宿主行（`harness-leftpanel`）+ 浏览器半边 14 个文件 + 测试跟着搬（行为与旧包一致，含两条既有 bug 的旧行为） |
| `98b5bf5` | **改**：修 bug ①（关集合模式不清理 DOM）与 bug ②（并发 POST 丢更新）+ 两条回归测试 + worklog |

中途有一次外部检查点进程在本分支提交过 `63946a1 wip(SH3)`（我的半成品快照）；已用
`git reset a0e1e2c` 去掉那个中间态，内容全部落在上面两个提交里（工作树内容零丢失）。

## 验收状态

- `mod-shell:verify --skip-nx-cache`：**66 / 0 / 0**（原 15）。
- 八旧包 verify：**902 / 0 / 0**（`dsh-leftpanel` 仍是 69，旧包一个字节没动）。
- `dsh-harness:verify`：manifest:check / build / typecheck / test、boundaries、deps、dsh-compat、
  mobile-runtime、selftest 全绿；**唯一红是 `dsh-api:verify`**（接口清单 4 处新增未重生成，
  BLOCKED §1）。
- `pnpm agent:verify`：6/7 道门绿，第 7 道只挂在同一个 `dsh-api:verify`；12 包 1101 tests / 0 fail。
- `pnpm exec eslint modules`：0 error。`workspace-tools:deps`：0 违规。
- 数据兼容实测：`node docs/plan/worklog/sh3/data-compat.mjs` → 6 checks passed（与旧包对拍读写双向）。
- 隔离 DSH 实测：`node docs/plan/worklog/sh3/isolated-dsh.mjs` → **PASS 16 / FAIL 0**
  （端口 13194，隔离目录 `~/work/tmp/2026-12-23/iso-sh3/home`，日志 `isolated-dsh.out`）。
- 反向验证红→绿：两 bug、数据文件读写、清单四段（见 RESULT §6）。
