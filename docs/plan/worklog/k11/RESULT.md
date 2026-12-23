# K11 · RESULT

## 一句话

`dsh-horon` 的宿主侧行为基线从 0 项补到 **360** 项（`node:test`），接入该包 `verify`，并加了汇总门禁（`tests > 0`、`fail == 0`、`skipped == 0`、`cancelled == 0`、`todo == 0`）；四条验收与第二轮退回的两处必修、两处建议全部复现通过。

## 换了什么（外部边界与宿主接缝）

M1-RULES 允许把**外部进程**换成假的，并要在本文件写清。这里只换边界，插件自己的代码全部原样执行：

| 被替换的边界 | 替身 | 为什么 |
| --- | --- | --- |
| Horon 本地运行时（`frontend/cli.py`、`run_gateway.py`、`backend/*.py`） | 测试在临时目录生成的 Python 桩源码，用本机 `python3` 启动 | 真实 Horon 上游源码不在工作树（`horon-src/` 是发布生成物）；桩脚本只输出固定形状（login/read_concept 元数据、网关 deny/context/Stop、graph 后端行、console api 返回值），让插件的脱敏、路由、工具校验、hook 事件映射、graph.py/console_api.py 真正跑起来 |
| `python` 解释器 | 正常用例指向真实 `python3`；「解释器缺失」用例指向不存在的路径；「uv」用例不传 `python` 走 managed 分支 | 用真实解释器跑桩脚本；缺失路径与假 uv 用来测「找不到运行时」的报错与降级 |
| `uv`（managed-uv 分支） | `<dataDir>/runtime/local/bin/uv` 放本地 shell 脚本：记录参数、输出 `STUB_UV_FAIL`、退出 2 | 不联网、不触发 `downloadUv`（`findUv` 先命中 own 路径），测 `prepareManagedPython` 失败如何落到 `localStatus` / 路由 503 / 工具消息 |
| DSH 宿主 `ctx` | 假 ctx：`tools.register` / `webServer.register` / `connection.requestRejection` / `credentials.resolve` / `configEditor` / `systemPrompt.section` / 事件 `on` | 不启动 DSH（M1 规矩）；ctx 的接口形状照 `test/host-smoke.mjs` 与真实插件用法构造 |
| `configEditor` | 测试内假实现（`entries()` + `edit(entry, mutator)`） | 只验证 `POST /_dsh/config` 的清洗/合并/503 分支，不写真实 profile |
| 数据目录与 HOME/DSH_HOME | 每个测试进程在 `os.tmpdir()` 下建临时 `HOME`、`DSH_HOME`、`dataDir`，`after` 删除 | 绝不写用户真实 `~/.dsh`、`~/.horon` |

**没有换的**：`index.js`、`harness.js`、`project.js`、`local.js`、`env.js`、`seed.js`、`graph.py`、`console_api.py` 与所有路由/工具/hooks 逻辑都是真实代码；反向验证就是删真实路由返回字段证明测试会红。

## 主要结果

- `pnpm -s nx run dsh-horon:verify --skip-nx-cache`：退出码 0，`tests 360 / pass 360 / fail 0 / skipped 0`，`behaviour tests ok: tests 360, fail 0, skipped 0`。
- 反向验证 A：删 `status` 路由的 `serving` 字段 → `fail 1`（`EXIT=1`）；还原 → 360/0/0。
- 反向验证 B：把 `tests/isolation.test.mjs` 全部 `test.skip` → `EXIT=1`，门禁拒绝 `skipped 4`；还原 → `EXIT=0`，360/0/0。
- 其余七包 `run-many verify`：退出码 0，438 项（4/49/6/14/39/110/216）。
- 离线：`unshare -rn node --test --test-reporter=spec tests` → 退出码 0，360/0/0。
- 数据目录：测试进程 HOME/DSH_HOME/dataDir 全在 `/tmp`；哨兵 HOME 预放 `~/.horon/horon.db` 时 isolation 仍 4/4 通过；真实 `~/.horon` 的 `tag_plugins` 时间戳不变、顶层无新增项。

## 范围与已知限制

- 没有做 uv「下载失败」的联网或网络替身测试：下载路径需要 `fetch`，为了不联网没有进入；用本地假 uv 覆盖了 `prepareManagedPython` 失败的整条降级链（状态、路由、工具），并断言假 uv 确实被调用（没有走 `downloadUv`）。
- 没有启动真实 DSH：宿主接缝用假 ctx；`test/host-smoke.mjs` 的既有覆盖仍保留并先跑。
- `docs/plan/worklog/k11/` 是本轮工作记录位置；工作树根不再放 PROGRESS/BLOCKED/RESULT（检查产物 `CHECK.md`、`check/` 由主会话搬，不动）。
