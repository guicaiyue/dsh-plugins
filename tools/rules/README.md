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
| `connection.requestRejection(...)` / `?.()` | `dsh-compat/request-rejection-*` | error | DSH 0.3 已移除；要 feature-detect 并在 peer 也没有时 fail-closed |
| `tools.definitions(...)` | `dsh-compat/tools-definitions-*` | error | 改用 `tools.getAll(scope)` + 0.2 回退 |
| `ReactDOM.render(...)` | `dsh-compat/react-dom-render-*` | error | React 19 用 `createRoot` / `hydrateRoot` |
| `findDOMNode(...)` / `x.findDOMNode(...)` | `dsh-compat/find-dom-node-*` | error | React 19 移除 |
| `typeof ... requestRejection === 'function'` | `dsh-compat/guard-request-rejection-*` | info | 文件已 feature-detect |
| `tools.getAll` / `typeof ... getAll === 'function'` | `dsh-compat/guard-tools-get-all-*` | info | 文件已 feature-detect |

- 每条 API 按语言拆成 `-ts`（`.ts/.mts/.cts`）、`-js`（`.js/.mjs/.cjs/.jsx`）、
  `-tsx`（`.tsx`）三份：ast-grep 的 `language` 决定扫描的扩展名。
- 规则按语法树匹配调用/属性访问，不匹配注释、字符串字面量。
- 引号不归一化：`'function'` 与 `"function"` 各写一条；可选链单独一条。

## 守卫（为什么直接 scan 会看到 3 条 error）

守卫是**文件级**语义（旧脚本的 `guarded(text)` 就是整文件判定），ast-grep 规则本身
无法表达「文件里出现过某个 feature-detect 就放行」。所以：

1. 守卫写成 `severity: info` 的规则，和违规规则同一次扫描；
2. `check-dsh-compat.mjs` 收集守卫命中，按「文件 + 守卫种类」放行对应的 error
   （`metadata.guard` 相同，`metadata.kind: guard` 的命中是守卫本身）。

因此直接 `ast-grep scan` 会在现有仓库看到 3 条 error（它们都被守卫）+ 3 条 info 守卫；
`workspace-tools:dsh-compat` 是 0 error。规则文件里的 `ignores` 与旧脚本的 `SKIP_DIRS`
对齐（node_modules / dist / build / coverage / test / tests / docs / mock / skills / locale）。
