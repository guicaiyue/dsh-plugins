/**
 * HTTP 协议：路由、请求/响应类型、错误码。
 *
 * host 与 client 共用；改这里等于改接口契约，两侧同时失配会立刻被类型检查抓到。
 */

import type { Pricing } from './format.js'
import type {
  ArchifyType,
  Concept,
  DiagramKind,
  DiagramState,
  Persistence,
  Project,
  QaEntry,
  RunKind,
} from './types.js'

/** 所有路由的前缀。 */
export const ROUTE_PREFIX = '/dsh-archify-projects'

export interface WorkspaceAtlas extends Pick<Project, 'id' | 'name' | 'repoPath' | 'concepts'> {
  diagrams: readonly DiagramState[]
}

/** 路由表。host 注册与 client 请求都从这里取，避免字符串各写一份。 */
export const ROUTES = {
  health: `${ROUTE_PREFIX}/health`,
  workspace: (sessionId: string) => `${ROUTE_PREFIX}/workspace?sessionId=${encodeURIComponent(sessionId)}`,
  projects: `${ROUTE_PREFIX}/projects`,
  project: (id: string) => `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}`,
  check: (id: string) => `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/check`,
  update: (id: string) => `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/update`,
  /** 兼容旧接口：按 kind 重画默认图。 */
  diagram: (id: string, kind: DiagramKind) =>
    `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/diagram/${kind}`,
  diagrams: (id: string) => `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/diagrams`,
  customDiagram: (id: string, diagramId: string) =>
    `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/diagrams/${encodeURIComponent(diagramId)}`,
  regenerate: (id: string, diagramId: string) =>
    `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/diagrams/${encodeURIComponent(diagramId)}/regenerate`,
  ask: (id: string, diagramId: string) =>
    `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/diagrams/${encodeURIComponent(diagramId)}/ask`,
  mergeQa: (id: string, qaId: string) =>
    `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/qa/${encodeURIComponent(qaId)}/merge`,
  childQa: (id: string, qaId: string) =>
    `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/qa/${encodeURIComponent(qaId)}/child`,
  runs: (id: string) => `${ROUTE_PREFIX}/projects/${encodeURIComponent(id)}/runs`,
  /** 插件级设置（目前只有「分析用哪个模型」）。 */
  settings: `${ROUTE_PREFIX}/settings`,
  artifact: (relativePath: string) =>
    `${ROUTE_PREFIX}/artifact/${relativePath
      .split(/[\\/]+/)
      .map((part) => encodeURIComponent(part))
      .join('/')}`,
} as const

/** 错误码。页面按码决定文案与重试策略，不解析 message。 */
export type ApiErrorCode =
  | 'bad-request'
  | 'forbidden'
  | 'not-found'
  | 'conflict'
  | 'path-invalid'
  | 'git-failed'
  | 'agent-unavailable'
  | 'internal'

/** 统一响应外壳。 */
export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly error: { readonly code: ApiErrorCode; readonly message: string }
    }

/** GET /health */
export interface HealthValue {
  readonly name: string
  readonly version: string
  readonly workspacePath: string
  readonly hasGit: boolean
  readonly hasSessionService: boolean
  readonly presetId: string
  readonly archifySkillPath: string | null
}

/** POST /projects */
export interface CreateProjectRequest {
  readonly name?: string
  readonly repoPath: string
  /** 省略时全选，空数组表示仅建项目。 */
  readonly enabledDiagrams?: readonly DiagramKind[]
}

/** POST /projects 的响应：回整条项目记录。 */
export interface ProjectValue {
  readonly project: Project
}

/** GET /projects */
export interface ProjectsValue {
  readonly projects: readonly Project[]
  readonly workspacePath: string
  /** token 单价；null 表示页面只显示 token，不估算费用。 */
  readonly pricing: Pricing | null
  /** 各项目 GitNexus 自动更新监听的运行期状态（不持久化；未开启的项目不在列表里）。 */
  readonly gitnexus: readonly GitNexusWatchState[]
}

/** PATCH /projects/:id */
export interface PatchProjectRequest {
  readonly name?: string
  readonly repoPath?: string
  /** 省略时不改，空数组表示关闭全部内置图。 */
  readonly enabledDiagrams?: readonly DiagramKind[]
  /** 是否按这个项目的代码库目录自动更新 GitNexus 索引。 */
  readonly gitnexusAutoUpdate?: boolean
}

/** GitNexus 自动更新监听的进程状态。 */
export type GitNexusWatchStatus = 'stopped' | 'starting' | 'watching' | 'error'

/** 一个项目的 GitNexus 自动更新监听状态（只陈述进程是否就绪，不代表查询已读到最新图）。 */
export interface GitNexusWatchState {
  readonly projectId: string
  readonly status: GitNexusWatchStatus
  readonly detail: string | null
}

/** POST /projects/:id/update */
export interface UpdateValue {
  readonly project: Project
  readonly git: {
    readonly skipped: boolean
    readonly reason: string | null
    readonly from: string | null
    readonly to: string | null
  }
}

/** POST /projects/:id/check */
export interface CheckValue {
  readonly project: Project
  readonly drift: GitDrift
}

/** Git 漂移：页面用它决定要不要提示「更新」。分支 + 工作区，不看 commit。 */
export interface GitDrift {
  readonly branchChanged: boolean
  readonly treeChanged: boolean
  readonly dirty: boolean
  readonly behind: number
  readonly summary: string | null
}

/** POST /projects/:id/diagram/:kind（旧的按 kind 重画） */
export interface RegenerateRequest {
  readonly kind: DiagramKind
}

/** POST /projects/:id/diagrams：新建一张自定义图。 */
export interface CreateDiagramRequest {
  readonly title: string
  readonly prompt: string
  readonly persistence?: Persistence
  readonly parentId?: string | null
  readonly setId?: string | null
  readonly conceptIds?: readonly string[]
  /** archify 渲染器；不传 = 由 agent 判断。 */
  readonly renderer?: ArchifyType | null
  /** 限定取证的目录（相对仓库根）；不传 = 全仓库。 */
  readonly pathScope?: readonly string[]
  /** 建完立刻跑；默认 true。 */
  readonly run?: boolean
}

/** PATCH /projects/:id/diagrams/:diagramId */
export interface PatchDiagramRequest {
  readonly title?: string
  readonly prompt?: string
  readonly persistence?: Persistence
  readonly conceptIds?: readonly string[]
  readonly renderer?: ArchifyType | null
  readonly pathScope?: readonly string[]
}

/** POST .../diagrams/:diagramId/ask */
export interface AskRequest {
  readonly question: string
}

/** 提问回执。 */
export interface AskValue {
  readonly sessionId: string | null
  readonly entry: QaEntry
  readonly project: Project
}

/** 「补进图里」/「创建子图」的回执。 */
export interface QaActionValue {
  readonly project: Project
  readonly qa: QaEntry
  /** 「创建子图」时返回新图的 id。 */
  readonly diagramId: string | null
}

/** 运行发起的统一回执。 */
export interface RunValue {
  readonly project: Project
  readonly run: { readonly id: string; readonly kind: RunKind; readonly sessionId: string | null }
}

// ------------------------------------------------------------------ 设置（模型）

/**
 * 一条模型路由：宿主 catalog 里的 `provider / model`，带上可选的推理强度。
 *
 * **字段名与 DSH 的 `ModelSelection` 一致**（provider / model / reasoningEffort），
 * 这样宿主侧可以原样交给 `agents.create({ agentOptions })`，不做翻译。
 */
export interface ModelRef {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** 页面下拉里的一项。`key` 是稳定标识，用来做 `<option value>` 与相等比较。 */
export interface ModelOption {
  readonly key: string
  readonly provider: string
  /** provider 的显示名（宿主 catalog 给的）。 */
  readonly providerName: string
  readonly model: string
  /** model 的显示名。 */
  readonly name: string
  readonly description: string | null
}

/** 宿主里有、但这次没能列出模型的 provider（网络/凭据问题）。页面只在角上提示。 */
export interface ModelFailure {
  readonly provider: string
  readonly providerName: string
  readonly message: string
}

/**
 * 宿主的模型目录（收纳后的扁平形状）。
 *
 * 插件**不定义**模型：所有选项都来自 `sessionController.modelCatalog()`，
 * 也就是用户在 DSH 里配好、当前真的能路由的那些。`source: 'unavailable'`
 * 表示宿主没提供这个能力（老版本），页面会退化成「跟随宿主默认」。
 */
export interface ModelCatalogValue {
  readonly options: readonly ModelOption[]
  /** 宿主给未配置会话用的默认路由；null 表示宿主自己也没定。 */
  readonly fallback: ModelRef | null
  readonly failures: readonly ModelFailure[]
  readonly source: 'host' | 'unavailable'
}

/** GET /settings */
export interface SettingsValue {
  /** 插件当前选的模型；null = 跟随宿主默认。 */
  readonly model: ModelRef | null
  readonly catalog: ModelCatalogValue
  /** 分析会话是不是以「子代理会话」方式起（宿主不支持时为 false）。 */
  readonly subagentSessions: boolean
}

/** PUT /settings */
export interface PatchSettingsRequest {
  /** null 或省略 = 清除选择，回到跟随宿主默认。 */
  readonly model?: ModelRef | null
}

/** 概念表回执（GET /projects/:id 里已带 concepts，这里留给未来单独刷新）。 */
export interface ConceptsValue {
  readonly concepts: readonly Concept[]
}

/** 生成产物在 res 里的机器标记（prompt 要求 agent 输出，runner 解析）。 */
export const ARTIFACT_MARKER = 'ARCHIFY_ARTIFACT'
