# H1 · BLOCKED / 需要主会话裁决的偏离

## A. 被新设计取代的冻结测试（已改，等裁决）

M2-RULES 要求「旧包行为测试不许删/skip/放宽」，被新设计取代的要在 BLOCKED 里说清。H1 的任务就是
「删旧静态控制台」+「手册随包」，下面这些断言的对象本身没了，只能换断言（条数没减、没有 skip）：

| 测试文件 | 原断言（旧行为） | 替代断言（新行为） | 为什么不再适用 |
| --- | --- | --- | --- |
| `modules/memory/test/routes-graph-console.test.mjs` | `GET /dsh-horon` → 302 到 `/dsh-horon/` | 404 + `{detail:'not found'}`，无 `location` | 静态控制台删除，没有「跳到页面」这回事 |
| 同上 | `GET /dsh-horon/{/,app.js,app.css,favicon.svg}` → 200 + content-type + `cache-control: no-cache` | 404 + `{detail:'not found'}` | 同上（`web/` 目录已删） |
| 同上 | 缺文件 → 404 `text: 'not found'`；穿越/畸形路径 → 400 `bad request` | 一律 404 JSON，且响应体不含 `secret` | 不再有文件服务，就没有路径解析/穿越可拒 |
| `modules/memory/test/routes-auth.test.mjs` | 认证栅栏放行后 `GET /dsh-horon/` → 200 HTML | 404 JSON（栅栏本身仍 401，未改） | 同上 |
| `modules/memory/test/paths.test.mjs` | 「8 项发布资产」包含 `web/index.html` | 7 项仓库内资产 + 断言 `modules/memory/web/` 已不存在 + 条件断言 `horon-src`/`skills` 落在模块内 | `web/` 删除；`horon-src`/`skills` 是 `.gitignore` 生成物，源码 checkout 里可能没有 |
| `modules/memory/test/skills-provider.test.mjs` | 「模块也没有手册 → `horonSkillFile()` 返回 null / 只列 `horon-project`」 | 按 `moduleFile('skills/horon-cli/SKILL.md')` 是否存在分支：有→选中模块内兜底手册并列出 `horon-cli`；没有→原断言 | 兜底手册现在是发布生成物；发布树里它就该在（这正是 H1 要的「不用另装」） |
| `modules/memory/test/runtime.test.mjs` | 「源码缺失」两条降级测试（`sourceAvailable === false` 等） | 有内置 `horon-src` 时断言内置源码接管（`sourceBundled`、路径在 `modules/memory/horon-src`），没有时跑原降级断言 | 同上：发布树里源码随包，`available: false` 这个状态不存在 |
| 同上 | 「cloud uv 失败」用例用轮询等全局状态变 `failed` | 改成 `await ensureLocalRuntime(..., {wait:true})` 再读状态（断言不变） | `local-state` 是同进程单例，多文件并发跑时会互踩；改成 await 同一条 promise 更准，不是放宽 |

## B. 构建对「发布生成物」的宽松（主动偏离，需裁决）

`assets.mjs` 把 `horon-src` / `skills` 标成 `RELEASE_ONLY_ASSETS`：**构建（`build.mjs`）/ 模块测试**
允许它们不存在（源码 checkout 里是 `.gitignore` 的生成物，CI 的 `verify.yml` 不 checkout 上游 Horon），
**发布链路**（`release:pack` / `release:probe` / `check-isolated` / `release.yml`）用
`requireReleaseOnly: true` 强制要求，缺了就红（`HORON_REQUIRED_ASSETS` 6 条）。

- 不这么做的后果：`nx run-many -t verify` 会因为 `dsh-harness:build` 拿不到 `horon-src` 而红，
  而 H1 的地界里没有 `verify.yml` 可改（只允许改 `release.yml`）。
- 反向代价：源码 checkout 里 `build` 出来的 `lib/modules/memory/assets/` 少这 7 个条目，
  但不影响任何测试（K13 默认模式会先跑 `assemble-horon.mjs` 再构建，见 RESULT）。

## C. 环境依赖（不是缺陷，记录）

- 真实验收要 **网络**（首次 `uv` 拉 Python 3.12 + PyPI wheel）与本机 `uv`（`HORON_UV` 入口）；
  本机已实测（uv 0.13.9 + cpython-3.12.16 + `~/.cache/uv`）。
- 本机没有 OpenRouter 凭证时，写操作会跟一条 `Post-commit hook failed: … 401`（embedding 后置钩子），
  这是环境噪音，CLI 本身返回 `Success.`；验收脚本按 `Success.` 前缀判定，不把它当失败。
- `~/work/upstream/horon` 的 HEAD 是 `b0989145`（不是锁定 commit），所以本机验收用一个 pinned clone
  （`/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo`，`git fetch <sha>`）；直接指 `~/work/upstream/horon`
  会按设计失败（exit 1，提示两边 commit）。
