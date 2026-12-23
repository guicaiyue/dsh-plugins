/**
 * 宿主端入口：`@dsh-harness/dsh-api/host`。
 *
 * 只再导出类型。对应的运行时代码由 DSH 宿主提供（本库的 `@deepseek-ai/*`
 * 依赖全部在 `devDependencies`，不会随插件发布，也不会被打进产物）。
 *
 * 版本：与体测的 DSH 0.3.0-rc.1 对齐（`@deepseek-ai/cordis` 4.2.0、
 * `@deepseek-ai/schemastery` 3.20.0）。升级 DSH 时先改 `package.json` 的钉版，
 * 再跑 `tsc -p libs/dsh-api/tsconfig.json`，被删/改名的接口会在这里和引用它的
 * 代码上编译失败。
 */

/** Cordis 上下文：DSH 插件通过它读服务、注册事件与生命周期。 */
export type { Context, Service } from '@deepseek-ai/cordis'

/** 凭证缝（`@deepseek-ai/dsh-credentials`）：引用、键、记录与 provider 契约。 */
export type {
  ApiKeyRecord,
  CredentialInfo,
  CredentialKey,
  CredentialProvider,
  CredentialRecord,
  CredentialRecordEntry,
  CredentialRecordInfo,
  CredentialRef,
  GrantRecord,
  ResolvedCredential,
} from '@deepseek-ai/dsh-credentials'

/** DSH 主目录与路径分类（`@deepseek-ai/dsh-home-paths`）。 */
export type { DshHomeCategory, DshPathLocation } from '@deepseek-ai/dsh-home-paths'

/** 启动环境快照（`@deepseek-ai/dsh-launch-environment`）。 */
export type {
  LaunchEnvironmentEntry,
  LaunchEnvironmentLayerInput,
  LaunchEnvironmentSnapshot,
  LaunchEnvironmentSource,
} from '@deepseek-ai/dsh-launch-environment'

/** 工具注册与执行契约（`@deepseek-ai/dsh-tools`）。 */
export type {
  AgentToolRegistry,
  NativeToolRegistry,
  ToolBatchInput,
  ToolBatchResult,
  ToolDefinition,
  ToolExecution,
  ToolExecutionResult,
  ToolGuard,
  ToolGuardDenial,
  ToolRegistry,
  ToolRestriction,
  ToolStep,
  ToolsService,
} from '@deepseek-ai/dsh-tools'
