# tools/design/second-opinion —— ast-grep 第二意见

按 2026-12-21 设计检查调研的结论：给 `tools/design` 加一个**廉价、独立、只报告**的第二意见。
它用 ast-grep 重新扫一遍同一批前端文件里的三条规则，再和 `tools/design/cli.mjs lint --json`
的输出比对——**分歧是提取器的证据，不是合并门禁**。

## 是什么 / 不是什么

| 是                                                   | 不是                                  |
| ---------------------------------------------------- | ------------------------------------- |
| 独立解析器（ast-grep）对三条规则的复核               | 设计检查的唯一来源                    |
| 用 `discoverProjects()` 的同一批文件、同一套排除规则 | 另一套文件范围 / 另一套基线           |
| 把「仅 ast-grep」「仅 design-lint」列成证据          | 自动修代码、自动改基线                |
| 默认退 0 的 advisory 报告                            | CI required check / `verify` 的一部分 |
| 无 npm 依赖；ast-grep 不在就跳过                     | 需要 `pnpm install` 新包              |

覆盖的三条规则（id 与 `tools/design` 的 `RULES` 一致）：

| 规则              | ast-grep 粗查什么                                                  | 已知粗在哪                                                                                    |
| ----------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `no-raw-color`    | JS/TS 的 `string` / `template_string` 里出现 `#hex`（3/4/6/8 位）  | 不解析 CSS，分不清颜色、锚点、issue 号；`rgb()`/`hsl()`/`oklch()` 不查                        |
| `no-fixed-width`  | 字符串里的 `width: <number>px`，number ≥ 200                       | 只认字面量；`min-width` / `max-width` / `calc()` / `min()` 不查（design lint 的完整规则才管） |
| `no-tw-arbitrary` | 字符串里的 Tailwind 任意值 `w-[320px]`、`text-[13px]`、`bg-[#fff]` | 文本级匹配，不判断字符串是否真的在 `className` 上                                             |

规则文件在 `rules/*.yml`，只用 `id` / `language` / `rule` / `message` / `severity`：
没有 `fix`。三条规则都涉及布局意图或角色映射，安全替换不是 ast-grep 能决定的。

## 安装 ast-grep

任选其一，然后确认 `ast-grep --version` 能跑：

```bash
cargo install ast-grep
# 或
brew install ast-grep
```

`run.mjs` 只在 `PATH` 里找 `ast-grep`，找不到再找 `sg`；找到 `sg` 会先用 `--help`
确认它真的是 ast-grep（Linux 上 `sg` 也可能是 shadow-utils 的 setgroups 命令）。
两者都没有时打印安装提示并**退 0 跳过**，不是失败。

## 运行

```bash
# 人读报告（advisory，默认退 0）
node tools/design/second-opinion/run.mjs

# 机器可读
node tools/design/second-opinion/run.mjs --json

# 把分歧当失败用（退出码 1），适合手动复核或临时 CI 试验
node tools/design/second-opinion/run.mjs --strict

# package.json 已有同名脚本
pnpm run second-opinion:design
```

它做三件事：

1. `discoverProjects()` 拿到与 design lint 完全相同的前端文件（不含生成物；`EXCLUDED_PROJECTS`
   SH5 起为空表）；按扩展名分成 JavaScript / TypeScript / Tsx 三组。
2. 把 `rules/*.yml` 复制到临时目录、按组改写 `language:`，生成最小 `sgconfig.yml`，
   逐组跑 `ast-grep scan --config … --json`，收集 `file` / `range.start.line` / `ruleId`。
3. 跑 `node tools/design/cli.mjs lint --all --json`，只取这三条规则的 findings，按
   **`file + rule` 桶**比对；桶内再按行号就近配对。

临时目录用完即删，不往仓库写配置，也不新增依赖。

## 怎么读输出

人读模式的关键行：

```text
ast-grep: 0 条 / design-lint: 0 条 / 匹配: 0 条
✔ 三条规则上两边计数一致；没有发现提取器偏差。
```

有分歧时：

```text
✖ 发现分歧（只作证据，不阻塞）：

仅 ast-grep（1）：
  modules/shell/src/client/DesignSystemPage.tsx:10  no-raw-color  ...

计数差：
  modules/shell/src/client/DesignSystemPage.tsx  no-raw-color  ast-grep=1 design-lint=0 (+1)
```

JSON 里对应字段：

| 字段                       | 含义                                       | 怎么用                                                                             |
| -------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------- |
| `agreement.matched`        | 同一 `file + rule` 桶里配上的条数          | 越大说明两边覆盖越接近                                                             |
| `agreement.astGrepOnly`    | ast-grep 多出来的 findings                 | **首选证据**：design lint 可能漏提取了这个字符串/模板串                            |
| `agreement.designLintOnly` | design lint 多出来的 findings              | design lint 提取到了 ast-grep 规则没覆盖的写法（或 ast-grep 规则太窄）             |
| `agreement.countDiffs`     | 每个文件的规则计数差                       | 快速定位哪个文件、哪条规则开始漂                                                   |
| `agreement.lineDrift`      | 桶内配对成功但行号不同                     | **不是分歧**；多行模板字符串里 ast-grep 报字面量首行、design lint 报声明行，属正常 |
| `disagreement`             | 是否存在 `astGrepOnly` 或 `designLintOnly` | `--strict` 只看这个字段                                                            |
| `degraded`                 | design lint 没跑成                         | 此时只输出 ast-grep 结果，进程退 2                                                 |

### 分歧怎么解释

按这个顺序看，避免把噪声当 bug：

1. **先看 `countDiffs`**：某个文件某条规则一边多一边少，才是提取器覆盖差异。
2. **再看 `astGrepOnly`**：如果 ast-grep 在某行看到了 `#fff` / `width: 320px` /
   `w-[320px]`，而 design lint 同文件同规则是 0，优先怀疑
   `tools/design/lib/extract/` 没有把这段字符串当成样式面（模板串、数组 `join`、
   `style.textContent`、JSX 属性等）。
3. **反向看 `designLintOnly`**：如果 design lint 报了而 ast-grep 没报，先确认是不是
   本文件的粗规则故意不覆盖（例如 `min-width`、`rgb()`、`calc()`），再考虑放宽 YAML。
4. **最后看 `lineDrift`**：只影响定位，不影响「有没有提取到」；多行模板串出现漂移是预期。

## 退出码

| 码  | 含义                                                                      |
| --- | ------------------------------------------------------------------------- |
| `0` | 两边一致，或 ast-grep 不在 PATH 而跳过                                    |
| `1` | 仅 `--strict`：存在 `astGrepOnly` / `designLintOnly`                      |
| `2` | harness 自身失败：ast-grep scan 报错 / JSON 解析失败 / design lint 没跑成 |

`--strict` 也不是 CI 门禁；`tools/design/docs/CI.md` 把
`second-opinion:design` 列为手动 / 补充检查，不注册 required status check。

## 局限

- 规则是正则级粗查，不解析 CSS，也不做 className 语义判断；不要拿它替代
  `tools/design/cli.mjs lint --fail`。
- 只看静态字符串。动态拼接、`calc()`、`var()` 兜底、CSS 文件（不在
  `FRONTEND_GLOBS` 里）都不覆盖。
- design-lint 一侧用的是 `lint --all --json` 的结果，已经应用了
  `design/lint-allow.json` 的例外；被合法豁免的项可能表现为「仅 ast-grep」，
  先查例外清单再判断是不是提取器漏了。
- 比对粒度是 `file + rule` 计数；同一文件里「两边各看到 3 条但对象不同」会被算作一致，
  只留下 `lineDrift` 线索。要做逐条语义比对需要更贵的手段，不在这个 harness 的范围。
- ast-grep 版本差异可能改变 `--json` 字段或语言名；`run.mjs` 只依赖
  `file` / `range.start.line` / `ruleId`，升级后跑一次 `--json` 即可确认。

## 维护

- 改规则：只改 `rules/*.yml` 的 `regex` / `message`，保持 `id` 与
  `tools/design/lib/contracts.mjs` 的 `RULES` 一致；`run.mjs` 会自动把
  `language:` 改写成当前扫描组。
- 加第四条规则：在 `run.mjs` 的 `RULES` / `RULE_FILES` 里登记，并确认
  `tools/design` 的 JSON 里存在同名 rule id，否则会被过滤掉。
- 不把 ast-grep 加进 `package.json` 依赖；安装是使用者本机的事，缺失即跳过。
