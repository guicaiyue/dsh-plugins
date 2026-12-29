# contract-guard · 对外标识契约清单与防退化检查

K10 工作包。把「合包后不能变的对外标识」做成可自动检查的清单，M2 每搬一个模块都靠它兜底。

- 清单：`identifiers.json`
- 检查：`check.mjs`（只强制不可变组）
- 报告：`report.mjs`（从 `identifiers.json` 生成 `docs/contracts/external-identifiers.md`，不要手写）
- 验证目标：`pnpm -s nx run contract-guard:verify`
- 依赖：只用 Node 内置模块（`node:fs` / `node:path` / `node:url`），不在 pnpm workspace 里，不安装第三方依赖。

当前清单规模：**不可变 67 条**、**允许变更 11 条**、**随 M4 搬走 0 条**，共 **78 条**（以 `identifiers.json` 与生成的 `docs/contracts/external-identifiers.md` 为准）。

## 命令

```bash
# 只跑检查（不可变标识缺失/声明位置不符时退出码 1）
node tools/contract-guard/check.mjs

# 重新生成人可读报告
node tools/contract-guard/report.mjs

# 检查报告是否与 identifiers.json 同步（不写文件）
node tools/contract-guard/report.mjs --check

# Nx 验证目标：check + report --check
pnpm -s nx run contract-guard:verify
```

`report.mjs --stdout` 可直接把 Markdown 打到标准输出。

## identifiers.json

```json
{
  "schemaVersion": 1,
  "scan": {
    "roots": ["packages", "modules", "libs"],
    "extensions": [".js", ".mjs", ".ts", ".tsx", ".json", ".yml", ".md"],
    "excludeDirs": ["docs", "test", "tests", "node_modules", "coverage", "dist", ".git"],
    "excludeFiles": ["packages/dsh-design-system/client/client.js"]
  },
  "immutable": [
    {
      "id": "route.left-panel.state",
      "value": "/api/left-panel/state",
      "kind": "http-route",
      "source": { "file": "packages/dsh-leftpanel/index.js", "line": 36 },
      "match": "['\"]/api/left-panel/state['\"]",
      "immutable": true,
      "why": "为什么不能变",
      "verification": "怎么验证"
    }
  ],
  "mutable": [],
  "m4Relocate": []
}
```

字段说明：

| 字段 | 含义 |
| --- | --- |
| `id` | 清单内唯一标识，报告与失败输出都用它定位 |
| `value` | 对外标识的值（人读的规范写法，例如 `$DSH_HOME/left-panel.json`） |
| `kind` | 种类：`http-route` / `data-path` / `localstorage-key` / `cockpit-page-key` / `sidebar-panel-id` / `skill-name` / `tool-name` / `agent-preset-id` 等 |
| `source` | 定义该标识的源码位置，`file` 相对仓库根，`line` 从 1 开始 |
| `match` | JS 正则（逐行匹配，不带 flags）；声明行必须匹配，且全仓源码扫描至少命中一处。路由/前缀用完整带引号字面量，数据路径钉住完整路径构造（基址 + 各段） |
| `immutable` | 与所在组一致；`immutable` 组为 `true`，`mutable` 与 `m4Relocate` 组为 `false` |
| `why` | 为什么不可变 / 为什么允许变 |
| `verification` | 验证方式（静态检查 + 运行时/测试证据） |

`immutable` 组里的条目缺一不可：声明源码行不匹配，或全仓源码扫描 0 处命中，都会让 `check.mjs` 以非 0 退出，并在 stderr 打印 `MISSING <id> (<value>) @ file:line`。

`mutable` 组单独列出，`check.mjs` 只报告来源位置，**不参与失败判定**。

`m4Relocate` 组是随 M4 移出的标识，只作记录、`check.mjs` 扫描不到也不失败。M4/MB3 已把移动端
（`packages/dsh-mobile-plugin` 等）移出本仓（旧仓停在合并前快照 `870edc60`；M4 迁移分支 `m4/mobile-back`
未推 origin、2026-12-26 已删），原先记录的 8 条
`mobile.*`（`/api/mobile/v1`、`/api/relay`、`relay.json`、`remote-computers.json`、
`dsh-mobile-plugin.feedback.deviceId`、两个移动端 skill 名、preset `standard`）已从清单删除；
这些标识的契约现在归旧仓维护。机制保留，以后再搬出可照旧只记录不判定。

## 扫描范围

- 扫描根由 `scan.roots` 决定：`packages/`、`modules/`、`libs/`（后两个是 M2 合包后仓库根下的新目录）。不存在的根会跳过而不是报错，所以在 `modules/`、`libs/` 尚未建立时也能正常跑。
- 跳过目录名：`docs`、`test`、`tests`、`node_modules`、`coverage`、`dist`、`.git`。
- 跳过文件：`scan.excludeFiles` 里列出的构建产物（目前是 `packages/dsh-design-system/client/client.js`，由 `src/client.js` 生成）。
- 只扫描代码/配置扩展名，以及名为 `SKILL.md` 的运行时 skill 定义；`README.md` / `AGENTS.md` / 文档正文不算源码证据。
- `docs/contracts/external-identifiers.md` 与 `identifiers.json` 自身不在扫描范围内，不会出现「清单自己让自己通过」。

## 为什么同时检查「声明行」和「全仓扫描」

- 只做全仓扫描：某个字面量在别处残留（例如构建产物、另一个文件）时，删掉定义位置也会误报绿。
- 只做声明行：行号漂移后无法发现标识其实已从源码消失。
- 两者同时成立才算通过；因此改掉定义行上的字面量一定会红（见下）。

## 反向验证（在自己临时副本里做，不改别的包）

```bash
TMP=/tmp/k10-reverse
rm -rf "$TMP" && mkdir -p "$TMP/tools" "$TMP/docs"
cp -a packages "$TMP/packages"
cp -a tools/contract-guard "$TMP/tools/contract-guard"
cp -a docs/contracts "$TMP/docs/contracts"

cd "$TMP"
node tools/contract-guard/check.mjs; echo "exit=$?"          # 绿：exit 0

# 把一条不可变标识的字面量改掉（例：/dsh-archify-projects → /dsh-archify-projects-v2）
sed -i "s#/dsh-archify-projects#/dsh-archify-projects-v2#g" \
  modules/archify/src/shared/protocol.ts
node tools/contract-guard/check.mjs; echo "exit=$?"          # 红：exit 1，MISSING route.archify.prefix

# 还原后再跑
cp /path/to/k10/modules/archify/src/shared/protocol.ts \
  modules/archify/src/shared/protocol.ts
node tools/contract-guard/check.mjs; echo "exit=$?"          # 绿：exit 0
```

## M2 使用约定

- 搬模块后先跑 `pnpm -s nx run contract-guard:verify`；被搬文件的 `source.file` / `source.line` 需要同步更新成新位置，**值本身不变**。漏改时检查会报 `声明行 … 不含 …`，按提示改 `identifiers.json` 的 `source` 即可，再重新运行 `node tools/contract-guard/report.mjs`。
- 不要为了让检查通过而删除 `immutable` 条目；确认可以断开的，写明迁移方式后再移到 `mutable`。
- 新增对外标识时先加到 `identifiers.json`，再生成报告，不要直接手改 `docs/contracts/external-identifiers.md`。
- `check.mjs` 的失败信息会同时给出 `id`、`value`、声明位置与原因，CI 里可直接 grep `MISSING`。
