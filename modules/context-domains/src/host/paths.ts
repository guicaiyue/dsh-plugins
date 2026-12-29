/**
 * 插件自有数据目录：`$DSH_HOME/context-domains/`。
 *
 * **冻结面**（contract-guard `data.context-domains.dir`）：目录名不是内核给新模块的默认位置
 * （`$DSH_HOME/dsh-harness/modules/<id>/`），因为旧包的 `state.json` 与 `disabled/` 技能目录
 * 都在这里，换地方会丢已有配置与技能开关。DSH_HOME 的解析用共享内核 `resolveDshHome`
 * （空 / 空白 / 未设置 → `~/.dsh`；`~/foo` 展开）。
 */
import path from 'node:path'
import { resolveDshHome } from '@dsh-harness/kernel'

/** DSH_HOME：容器里是 /data/dsh，宿主是 ~/.dsh。 */
export function dshHome(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return resolveDshHome({ env })
}

/** 插件自有数据目录（不是 profile，也不是会话存储）。 */
export function dataDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return path.join(dshHome(env), 'context-domains')
}

/** 状态文件：`$DSH_HOME/context-domains/state.json`（v8 单文档，格式冻结）。 */
export function stateFile(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return path.join(dataDir(env), 'state.json')
}

export function agentsFile(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return path.join(dataDir(env), 'agents.json')
}
