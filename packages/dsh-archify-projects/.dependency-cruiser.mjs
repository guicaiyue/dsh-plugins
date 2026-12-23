/**
 * 依赖边界检查（dependency-cruiser）。
 *
 * 规则已提炼到仓库公共配置 `tools/depcruise.config.mjs`（全仓 `workspace-tools:deps` 与
 * 本包 `deps:check` 共用同一套规则）。这里只做转出，保证包内 `depcruise -C --config
 * .dependency-cruiser.mjs lib src`（cwd=包根）继续走公共规则；公共配置里的层路径用
 * `(^|/)` 前缀，包根相对路径（`src/host/...`、`lib/...`）同样命中。
 */
export { default } from '../../tools/depcruise.config.mjs'
