# tools/rules —— 结构化规则（ast-grep）

`dsh-compat/` 是 DSH 兼容检查的 ast-grep 规则，入口 `tools/check-dsh-compat.mjs`
（Nx 目标 `workspace-tools:dsh-compat`，已挂进所有 `verify` 的 dependsOn）。

## 怎么跑

```bash
pnpm -s nx run workspace-tools:dsh-compat     # 推荐：ast-grep 规则 + engines 检查 + 守卫放行
pnpm exec ast-grep scan -c tools/rules/sgconfig.yml packages   # 只看规则原始命中
```

`sgconfig.yml` 的 `ruleDirs` 指向 `dsh-compat/`。

## 规则

| 旧 API | 规则 id 前缀 | 级别 | 说明 |
| --- | --- | --- | --- |
| `connection.requestRejection(...)`（含 `x?.method()` / `x.method?.()` / `x?.method?.()`） | `dsh-compat/request-rejection-*` | error | DSH 0.3 已移除；要 feature-detect 并在 peer 也没有时 fail-closed |
| `tools.definitions(...)`（含可选链形态） | `dsh-compat/tools-definitions-*` | error | 改用 `tools.getAll(scope)` + 0.2 回退 |
| `workspace.path`（接收者叫 `workspace` / `ws` / `w`） | `dsh-compat/workspace-path-*` | error | DSH 0.4.0-rc.1 删了 `Workspace.path`；改取 `workspaceRegistry.environments.mainDirectory(defaultEnvironmentId)` 并做能力探测 |
| `workspace.status()`（接收者叫 `workspace` / `ws` / `w`） | `dsh-compat/workspace-status-*` | error | DSH 0.4.0-rc.1 删了 `Workspace.status()`；改取主目录后判目录是否存在并做能力探测 |
| `ReactDOM.render(...)`（含可选链形态） | `dsh-compat/react-dom-render-*` | error | React 19 用 `createRoot` / `hydrateRoot` |
| `findDOMNode(...)` / `x.findDOMNode(...)`（含可选链形态） | `dsh-compat/find-dom-node-*` | error | React 19 移除 |
| `typeof ... requestRejection === 'function'` | `dsh-compat/guard-request-rejection-*` | info | 文件已 feature-detect |
| `tools.getAll` / `typeof ... getAll === 'function'` | `dsh-compat/guard-tools-get-all-*` | info | 文件已 feature-detect |
| `typeof ... mainDirectory / resolveByPath / path / status` 能力探测 | `dsh-compat/guard-workspace-environment-*` | info | 文件已 feature-detect 工作区目录接口 |

- 每条 API 按语言拆成 `-ts`（`.ts/.mts/.cts`）、`-js`（`.js/.mjs/.cjs/.jsx`）、
  `-tsx`（`.tsx`）三份：ast-grep 的 `language` 决定扫描的扩展名。
- 门禁扫描的源文件扩展名：`.js/.mjs/.cjs/.jsx/.ts/.mts/.cts/.tsx`（`check-dsh-compat.mjs`
  的 `SOURCE_EXTENSIONS`），与上面三种语言覆盖的扩展名一致。
- 规则按语法树匹配调用/属性访问，不匹配注释、字符串字面量。
- 引号不归一化：`'function'` 与 `"function"` 各写一条。可选链按形态分别写：
  `$OBJ.method(...)`、`$OBJ.method?.(...)`、`$OBJ?.method(...)`、`$OBJ?.method?.(...)`
  （`findDOMNode` 另有无对象前缀的 `findDOMNode(...)` / `findDOMNode?.(...)`）。

## 自检

`tools/selftest/run.mjs` 第 3 组直接测这些真实规则：

- 规则清单：`dsh-compat/` 下 27 个 `.yml`（6 API × 3 语言 + 3 守卫 × 3 语言）必须齐全，少一个就红；
- `bad.ts` / `bad.js` / `bad.tsx` 各命中对应语言的 4 条 error 规则；
- `workspace-removed.ts` / `.js` / `.tsx` 各命中 `workspace-path-*` 与 `workspace-status-*`；
- `optional-chain.ts` 命中 6 条（可选链接收者 + 可选调用）；
- `comment-string.ts` 0 命中；`guarded.ts` / `guarded-tools.ts` 命中两种守卫；
- `guarded-workspace.ts` 命中 3 条工作区守卫 info + 2 条 `workspace-path` + 1 条 `workspace-status`；
- 同一组还跑 depcruise 的两个 fixture：`fs/promises` + `path/posix` 必须报
  `client-no-node-builtin`；`libs` 下同名 `device-ota.js ↔ manager.js` 循环仍报 `no-circular`。

## 守卫（为什么直接 scan 会看到 3 条 error）

守卫是**文件级**语义（旧脚本的 `guarded(text)` 就是整文件判定），ast-grep 规则本身
无法表达「文件里出现过某个 feature-detect 就放行」。所以：

1. 守卫写成 `severity: info` 的规则，和违规规则同一次扫描；
2. `check-dsh-compat.mjs` 收集守卫命中，按「文件 + 守卫种类」放行对应的 error
   （`metadata.guard` 相同，`metadata.kind: guard` 的命中是守卫本身）。

因此直接 `ast-grep scan` 会在现有仓库看到 12 条 error（它们都被守卫）+ 9 条 info 守卫；
`workspace-tools:dsh-compat` 是 0 error。规则文件里的 `ignores` 与旧脚本的 `SKIP_DIRS`
对齐（node_modules / dist / build / coverage / test / tests / docs / mock / skills / locale）。

`workspace.path` / `workspace.status()` 的属性名太通用（仓库里到处是 `item.path`、
`response.status()`），规则用 ast-grep `constraints` 把接收者限定为 `workspace` / `ws` / `w`；
其它变量名上的同形访问不在门禁范围内，这是语法树规则没有类型信息时的已知边界。
