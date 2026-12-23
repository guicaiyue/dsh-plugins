# modules/memory（记忆 · 宿主侧）

旧包 `packages/dsh-horon` 的**宿主半边**搬进这里的 M2 模块（ME1）：本地无服务运行时
（内置 Horon 源码 + uv 管理的 Python 3.12）、`horon` 工具、生命周期钩子、两个 skill、
`/dsh-horon/_dsh/*` 接口与 `/dsh-horon/` 控制台页面。浏览器四页（驾驶舱）留 ME2；
旧包与旧控制台的删除留 ME4。

## 结构

| 路径 | 职责 |
| --- | --- |
| `module.json` | 单一真源：宿主行 `harness-memory`（行名 `dsh-harness/memory`）、页面 `harness-memory`（K6 占位页，ME2 换四页） |
| `src/host/index.ts` | Loader 行：`/dsh-horon` prefix 路由装配、凭证刷新、运行时预热；最小夹具（无 `inject`）只注册 K6 匿名信息路由 |
| `src/host/config.ts` | 配置读法（`settings` / 可编辑字段 / 配置描述 / 凭证解析） |
| `src/host/harness.ts` | Harness 半边装配（工具 / 提示词 / 钩子） |
| `src/host/tool.ts` | `horon` 工具（正常模型命令白名单 + `project` 子命令） |
| `src/host/hooks.ts` | dsh 生命周期事件 → Horon 网关（fail-open） |
| `src/host/policy.ts` `messages.ts` `python.ts` | 记忆策略段落、消息清洗、Python spawn |
| `src/host/project*.ts` | `horon project` 项目知识库（`docs/horon`，冻结） |
| `src/host/local*.ts` | 本地运行时：路径 / 状态机 / uv + venv / 子进程 |
| `src/host/api.ts` `graph.ts` `console.ts` `maintenance.ts` | `/dsh-horon/_dsh/*` 与 `/dsh-horon/` 控制台 |
| `src/host/skills.ts` | `horon-cli` / `horon-project` 两个 skill provider（`harness-memory`） |
| `console_api.py` `graph.py` | 控制台/图谱的 Python 入口（原样搬，路径按模块资产解析） |
| `horon.lock.json` `requirements.lock.txt` `env.example` | 运行时锁定与示例（冻结） |
| `tag_plugins/` `horon-project/` `locale/` `web/` | 内置 tag 插件、skill 模板、locale 元数据、控制台页面 |
| `test/` | 旧包 `tests/` 的 360 条宿主行为测试（逐条搬入，断言未放宽） |

## 冻结面（一个字都不能改）

- 路由前缀 `/dsh-horon`，接口 `/dsh-horon/_dsh/{status,config,prepare,graph,maintenance/run,maintenance/manual}`。
- 工具名 `horon` 与参数形状（`{ args: string[] }`）；正常模型命令白名单与维护接口的命令/参数校验。
- 本地运行时与控制台端口协议：没有常驻 HTTP 服务，一律 spawn `frontend/cli.py` / `run_gateway.py` 数组参数。
- 数据目录 `~/.horon`（`horon.db`、`.env`、`runtime/local/{src,venv}`、`tag_plugins`、`local/`）。
- `horon.lock.json` 只锁上游 commit；`horon-project/SKILL.md` 的 `{{HORON_INDEX}}` / `{{HORON_PROJECT_DIR}}` 占位；skill 名 `horon-cli` / `horon-project`。
- 页面 key `harness-memory`（ME2 换四页时由主会话一起裁决）。

## 怎么跑

```bash
pnpm -s nx run mod-memory:verify            # 类型检查 + 360 条宿主行为测试（不起 DSH）
pnpm -s nx run mod-memory:test              # 只跑测试
pnpm -s nx run dsh-harness:manifest:write    # 改 module.json 后重生成装配产物
pnpm -s nx run dsh-harness:verify            # 清单 → 构建 → 类型 → 30 条装配测试
pnpm agent:verify                            # 全仓门禁
```

隔离 DSH 实测脚本：`docs/plan/worklog/me1/isolated-dsh.mjs`（端口 13212、隔离
`/home/xirizhi/work/tmp/2026-12-23/iso-me1/home`，只装 `dsh-harness`）。
