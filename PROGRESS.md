# K12b PROGRESS

工作树：`~/work/worktrees/dsh-plugins/k12b`，分支 `wp/k12b`（基于 `refactor/harness` 的 `aa56e3d`）。

## 基线（开工时实测，只许 ≥，不许退）

- `pnpm -s nx run dsh-context-domains:verify` → exit 0；`ℹ tests 39` / `pass 39` / `fail 0` / `skipped 0` / `todo 0`。
- `pnpm -s nx run dsh-plugin-updater:verify` → exit 0；`ℹ tests 14` / `pass 14` / `fail 0` / `skipped 0` / `todo 0`；`语法检查通过：14 个文件`。
- 包内直接 `npm run verify` 同样 39 / 14，与 lead 量到的一致。

## 步骤

- [x] 读完 M1-RULES.md、K12b.md、两个包的 AGENTS.md / README.md、现有实现与测试。
- [x] 跑基线并记数字。
- [x] 补 context-domains 行为测试（HTTP 每条接口、state.json 读写与版本迁移、skill 组开关判定、provider 模糊匹配边界）。
- [x] 补 plugin-updater 行为测试（state 返回结构、Release 解析、不更新自己、下载/校验失败行为）。
- [x] 反向验证（先写测试，再改坏被测逻辑看红，还原看绿），红绿两段输出留证。
- [x] 全量 verify、提交。

## 测试文件（新增）

- context-domains（`test/` 下，`node --test "test/**/*.test.*"` 自动收）：
  - `_http-harness.js`（夹具，不匹配测试 glob）
  - `http-catalog.test.js`：`/health`、`/catalog`（级别/预设隐藏/待重启/关闭记录/项目根/插件不可用）
  - `http-endpoints.test.js`：`/compaction`、`/skills/toggle`、`/plugins/toggle`、`/preset-skills/toggle`、`/presets`、`/presets/save`、`/presets/delete`、`/session-preset`、`/plugins/link`、404/坏 body/413/500
  - `http-skill-read.test.js`：`/skill/read`（磁盘 / 项目级 cwd / disabled / provider 虚拟 / 404）
  - `store-version.test.js`：`state.json` 路径、v1 旧结构、v3–v6 旧字段、未来版本只读、坏文件留证、失败不落盘、串行落盘、0600 原子写
  - `plugin-match.test.js`：`normalizePluginName` / `matchPlugin` / `groupSkillsByPlugin` 边界
  - `skill-group-toggle.test.js`：`planHiddenTargets` / `planPresetTargets` / `sessionPresetOf` / `shadowSkill` / masker 去重、降级、补挂与撤销
- plugin-updater（`test/*.mjs` 自动收）：
  - `release-parse.test.mjs`：版本化 tag / stable alias / 草稿 / 预发布 / 地址与元数据兜底 / 平局规则
  - `state-http.test.mjs`：`/api/plugin-updater/state` 返回结构、缓存与 304、错误降级、manager 异常、`classifySource`、HTTP 边界、路由注册
  - `update-actions.test.mjs`：不更新自己、假 Release 清单端到端、下载/校验失败、already-installed、入口判定、工具逐项汇报

## 当前结果（反向验证前）

- `pnpm -s nx run dsh-context-domains:verify --skip-nx-cache` → exit 0；`语法检查通过：29 个文件`；`ℹ tests 83` / `pass 83` / `fail 0` / `skipped 0` / `todo 0`。
- `pnpm -s nx run dsh-plugin-updater:verify --skip-nx-cache` → exit 0；`语法检查通过：17 个文件`；`ℹ tests 34` / `pass 34` / `fail 0` / `skipped 0` / `todo 0`。
- 基线 39 / 14 均未减少；新增 44 / 20 条。

## 反向验证（红 → 绿）

### context-domains

改坏 `packages/dsh-context-domains/lib/plugins.js` 的 `normalizePluginName`：删掉
`.replace(/^plugin-/, '')`（其余不动）。

红：

```text
$ pnpm -s nx run dsh-context-domains:verify --skip-nx-cache
语法检查通过：29 个文件
✖ normalizePluginName：去 scope 与前缀、去空白、小写；非字符串/空串归一为空
ℹ tests 83
ℹ pass 82
ℹ fail 1
ℹ skipped 0
ℹ todo 0
exit=1
```

还原（`git checkout -- packages/dsh-context-domains/lib/plugins.js`，`git status --porcelain -- packages/dsh-context-domains/lib` 为空）后：

```text
$ pnpm -s nx run dsh-context-domains:verify --skip-nx-cache
语法检查通过：29 个文件
ℹ tests 83
ℹ pass 83
ℹ fail 0
ℹ skipped 0
ℹ todo 0
exit=0
```

### plugin-updater

改坏 `packages/dsh-plugin-updater/lib/updater.js` 的 `updatePackage` 安装失败分支：把
`if (/already[- ]installed/i.test(message))` 改成 `if (/.*/.test(message))`，即任何安装错误都
被当成「已安装 → up-to-date」，不再原样抛出。

红：

```text
$ pnpm -s nx run dsh-plugin-updater:verify --skip-nx-cache
语法检查通过：17 个文件
✖ 更新动作：下载失败、校验失败原样报错；already-installed 归为 up-to-date
✖ tool：更新失败逐项汇报、不吞错；all=true 遍历；参数校验
ℹ tests 34
ℹ pass 32
ℹ fail 2
ℹ skipped 0
ℹ todo 0
exit=1
```

还原（`git checkout -- packages/dsh-plugin-updater/lib/updater.js`，`git status --porcelain -- packages/dsh-plugin-updater/lib` 为空）后：

```text
$ pnpm -s nx run dsh-plugin-updater:verify --skip-nx-cache
语法检查通过：17 个文件
ℹ tests 34
ℹ pass 34
ℹ fail 0
ℹ skipped 0
ℹ todo 0
exit=0
```

## 验收命令与结果

- `pnpm -s nx run dsh-context-domains:verify` → exit 0（83 tests / 83 pass / 0 fail / 0 skipped / 0 todo）。
- `pnpm -s nx run dsh-plugin-updater:verify` → exit 0（34 tests / 34 pass / 0 fail / 0 skipped / 0 todo）。
- `pnpm -s nx run-many -t verify -p dsh-context-domains,dsh-plugin-updater --outputStyle=static` → exit 0（`Successfully ran target verify for 2 projects and 3 tasks they depend on`）。

## 环境与隔离

- 所有 context-domains 测试用 `mkdtempSync` 建临时 `DSH_HOME` 并写入 `process.env.DSH_HOME`，
  `after` 里恢复并删除；未读写 `~/.dsh`。
- plugin-updater 的测试不碰 `DSH_HOME`，只用假 `fetch` / 假 `pluginManager` / 假 Release 清单。
- 没有启动 DSH、没有新增依赖、没有改根配置；`package.json` 未改（现有 `test` glob 已收新文件）。
