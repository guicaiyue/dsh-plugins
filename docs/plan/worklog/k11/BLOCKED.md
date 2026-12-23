# K11 · BLOCKED

## 阻塞项

无。没有新增依赖、没有改根配置；测试只用 Node 内置模块与包内已有代码，外部进程用本地 Python fixture 与假 uv（managed 分支走假 uv 的本地失败路径，不进入 `downloadUv`、不联网）。

## 发现但没动手（按 M1-RULES 只记录）

### 1. `agent/pre-step` 在网关整体不可用时会每轮重复注入降级提醒

- 位置：`packages/dsh-horon/harness.js` 的 `agent/pre-step`（约 492–493 行）。注释写的是「say it once」，但条件同时包含 `(stats.failed ?? 0) > failedBefore`；当 `UserPromptSubmit` 本身也失败（运行时/解释器整个不可用）时，每次 pre-step 的 `failedBefore` 都会在调用前捕获，调用后必然 `stats.failed > failedBefore`，于是每轮都再塞一条 `GUARD_DOWN` 横幅。
- 实测路径：`tests/runtime.test.mjs` 的「a missing interpreter…」里 pre-execute 失败后 pre-step 会再次得到不可用提醒；只覆盖了「PreToolUse 单独失败、UserPromptSubmit 成功」时的「只提醒一次」（`tests/hooks.test.mjs`）。
- 未改代码；如果「每轮提醒」不是想要的，需要把「本会话已宣告」与「本次调用新失败」分开判断。

### 2. 非法 `projectDir` 时，`GET /dsh-horon/_dsh/config` 仍报 `project: true`

- 位置：`index.js` 的 `settings()`（约 148–162 行）在 `projectDir` 非法时把 `project` 置 false；但 `readableConfig()`（约 293–308 行）直接返回 `project: c.project !== false`，看的是原始配置值。
- 后果：实际工具已经按 project 关闭（`horon project` 被拒），配置接口却告诉驾驶舱页面 `project: true`。测试覆盖了工具侧（`tests/tool-project-config.test.mjs`）和 `projectDir` 校验，没有把配置接口的这条不一致钉成契约。
- 未改代码。

### 3. 配置了不存在的 `python` 时，`localStatus.ready` 仍为 `true`

- 位置：`local.js` 的 `currentState()`（约 541–546 行）：`pythonOk = s.managed ? managedReady(s) : true`。手动配置了 `python`（`managed=false`）后只检查 `exists` 与否都不做，因此解释器路径不存在时 `status.local.ready` 仍报 true；真正调用工具/路由时才以 spawn ENOENT 暴露。
- 测试如何处理：`tests/runtime.test.mjs` 的「a missing interpreter…」断言了当前行为（`local.ready === true`）并断言工具、maintenance、graph、console api 和 hooks 的降级/报错；没有改代码。若以后把 `pythonReady` 改成校验配置解释器，该断言需要同步改。
- 未改代码。
