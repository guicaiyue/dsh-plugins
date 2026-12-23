# libs/kernel —— dsh-harness 共享内核

六个模块并进 `dsh-harness` 之后会各写一遍的东西，收在这里：模块注册表、数据目录、
原子 JSON 写、HTTP 鉴权闸、共享文案、包内文件定位。**模块只调它，不各写各的。**

- 包名：`@dsh-harness/kernel`（`private`，Nx 项目名 `kernel`，tag `type:shared`）
- 源码：`src/*.ts`（TypeScript，Node 26 直接跑 `.ts`，无需构建）
- 测试：`test/*.test.ts`（`node --test`，46 条）
- 依赖：**没有** `dependencies` / `peerDependencies` / `devDependencies`（零依赖，不碰锁文件）

## 入口

| 入口 | 文件 | 内容 |
| --- | --- | --- |
| `@dsh-harness/kernel` | `src/index.ts` | 全部（宿主侧用） |
| `@dsh-harness/kernel/host` | `src/host.ts` | 宿主侧：注册表 + 数据目录 + 原子写 + 鉴权闸 + 文案 + 包内文件 |
| `@dsh-harness/kernel/browser` | `src/browser.ts` | 浏览器安全子集：注册表 + 文案（不引 node 内置模块） |

## 六个共享件

### 1. 模块注册表（`registry.ts`）

模块声明 `{ id, name, rows, pages }`：

- `rows`：这个模块拥有的 DSH Loader 行（`id` 或 `name` 任一匹配；`rows[0]` 约定为根行）。
- `pages`：它注册进 `cockpit.page` 的页面 key。

```ts
const registry = createModuleRegistry([
  { id: 'cockpit', name: '驾驶舱', rows: ['harness-cockpit'], pages: ['cockpit'] },
  { id: 'updater', name: '插件更新', rows: ['harness-updater'], pages: ['plugin-updater'] },
])

// 宿主侧：loader 由调用方传进来（内核不直接写 ctx.get('loader')，见「为什么」）
const snapshot = getActiveModules(ctx.get('loader'), registry)
```

`getActiveModules(loader, registry)` 读 `ctx.get('loader').entries()` 的 `disabled` 与
`fiber.state`（M0 V1 结论：`fiber.state === 2` 即 `ACTIVE`；`disabled` 是带 getter 的布尔）：

- 一个模块**至少一行** ACTIVE 就算活跃（子行单独关掉不影响模块存在，V1 已证）。
- 视图带 `rows`（每行 `present / disabled / fiberState / active`）、`activeRows`、
  `rootRow` / `rootActive`：V1 证明**根行是浏览器侧的总开关**，浏览器可据此决定展示。
- 没有 loader（headless / 启动早期）或 `loader.entries()` 抛错 → `loaderAvailable: false`，
  全部模块进 `inactive`，不抛错。

**浏览器读列表的匿名路由**：`createModulesRoute({ registry, getLoader })` 返回
`{ kind: 'exact', path: '/api/harness/modules', auth: 'anonymous', handler, fetch }`：
`GET` → `{ ok: true, value: ActiveModulesSnapshot }`（`200`，`no-store`）；非 `GET` → `405`；
`getLoader` 抛错 → `500 { ok: false, error: { code: 'modules-failed', message } }`。
`auth: 'anonymous'` 写死——V1 证明浏览器读列表必须显式匿名（默认 `required` 浏览器拿不到）；
这条路由只暴露模块 id/name/pages 与行开关状态，是内核唯一明确标了匿名的路由。

### 2. 数据目录（`data-dir.ts`）

```ts
resolveDshHome({ env, home })                 // $DSH_HOME 非空用它；空/空白/未设置 → <home>/.dsh
resolvePackageDataDir({ env, home, packageDir }) // $DSH_HOME/<包数据目录>，默认 dsh-harness
resolveModuleDataDir('cockpit', { env, home })   // $DSH_HOME/dsh-harness/modules/cockpit
```

- `DSH_HOME` 为空字符串回落 `~/.dsh`；`~` 取 `os.homedir()`，**不硬编码** `~/.dsh`。
- `DSH_HOME=~/foo` 会展开 `~`。
- `packageDir` 与 `moduleId` 必须是单段安全名字（拒绝 `/`、`..`、绝对路径），模块数据互相隔离。
- 只算字符串，不建目录、不碰真实目录。

### 3. 原子 JSON 写（`atomic-json.ts`）

```ts
await writeJsonFile(file, value)            // 临时文件 + fsync + rename；权限 0600；默认 2 空格 + 换行
await writeJsonFile(file, value, { spacing: 0, trailingNewline: false })
await writeTextAtomic(file, text)
const doc = await readJsonFile(file)        // 缺失 / 不可读 / JSON 损坏 → JsonFileError（code + file + cause）
```

- 同目录唯一临时文件（`open(..., 'wx', 0o600)`）→ 写 → `fsync` → `rename`；失败清理临时文件，
  **旧文件原样保留**。
- 并发写同一文件不会出现半截内容（每个写者各用各的临时文件，`rename` 原子）。
- 读失败不吞：`JsonFileError.code` 是 `'not-found' | 'unreadable' | 'invalid-json'`，
  `file` 是路径，`cause` 保留原始错误（`ENOENT` / `SyntaxError` 等）。
- `beforeRename` 钩子用于故障注入测试（模拟「写一半失败」）。

### 4. HTTP 鉴权闸（`http-auth.ts` + `http-types.ts`）

现状（照 `packages/dsh-plugin-updater`、`packages/dsh-leftpanel` 注册路由的写法）：

- DSH 0.3 的 `ctx.webServer.register` 派发前按 `route.auth`（默认 `required`）准入，
  handler 第三参拿到准入后的 peer；匿名路由必须显式 `auth: 'anonymous'`（V1 结论）。
- DSH 0.2 靠 `ctx.connection.requestRejection(req)`：`undefined` 放行，返回状态码拒绝。
- `ctx.connection.fetch.register` 的路由已在 Connection 鉴权栅栏里，没有匿名口子。

内核统一包装，**默认拒绝**（fail-closed）：

```ts
const { gate, routes } = createGuardedRoutes([
  { path: '/api/harness/state', handler: handleState },                       // 默认 required
  { path: '/api/harness/modules', auth: 'anonymous', handler: modules.handler },
], {
  verify: createBearerVerifier(token),                                       // 可选：显式凭据（token 非空）
  requestRejection: (req) => ctx.connection?.requestRejection?.(req),         // 可选：DSH 0.2
})

for (const route of routes) ctx.effect(() => ctx.webServer.register(route))
```

放行条件（按顺序，命中即止）：

1. 路径在匿名白名单里（只有明确列出的才匿名；精确匹配，`/*` 表示前缀）；
2. DSH 0.3 的准入 peer 存在；
3. `admission.rejection` 未设置、且 DSH 0.2 的 `requestRejection(req)` 返回 `undefined`；
4. 显式 `verify(request)` 返回 `true`。

其余一律 `401`（0.2 明确拒绝时回它给的状态码；`requestRejection` 抛错 → `503`）。
既没有 peer、也没有 `requestRejection`、也没有 `verify` 时也是 `401`，不静默放行。
响应体是 `unauthorized` / `forbidden` / `authentication unavailable`，带 `cache-control: no-store`。

`wrapNode(path, handler)` 包 node 风格 handler（`(req, res, peer)`）；
`wrapFetch(path, handler, admission?)` 包 Fetch 风格 handler（`(request) => Response`）。
`createBearerVerifier(token)` 做常量时间比较的 `Authorization: Bearer <token>` 校验。

### 5. 共享文案（`locale.ts`）

- `KERNEL_MESSAGES`：中英两语（DSH 内置 locale id 是 `zh` / `en`），覆盖现有 10 个
  `cockpit.page` 页面的标题（`page.<key>.title`）与常用操作词（`common.*`）。
- `createTranslator({ locale, catalog })`：`t(key, { locale, params })`；未知 key 返回 key 本身，
  不抛错；空译文回落到另一语言；`{name}` 占位符插值；`normalizeLocale('zh-CN') → 'zh'`。
- `mergeCatalogs(KERNEL_MESSAGES, 模块自己的表)`：后者覆盖前者、不改原表，按需扩展。

### 6. 包内文件定位（`package-files.ts`）

```ts
resolvePackageFile('skills/demo.md', { moduleUrl: import.meta.url })  // 调用方自己的包根
resolvePackageFile('package.json')                                    // 缺省是内核包根
```

`packageRootOf(moduleUrl)` 从模块 URL 所在目录向上找最近的 `package.json`；不依赖 cwd。
绝对路径、`..` 越界、空串、NUL、非 `file:` URL 一律拒绝。

## 为什么内核不直接写 `ctx.get('loader')`、也不依赖 `libs/dsh-api`

1. `libs/dsh-api` 的接口清单由 `scripts/inventory.mjs` 扫 `libs/**` 生成，而清单文件
   `libs/dsh-api/api-inventory.json` 不在 K4 地界（只许改 `libs/kernel/**`）。内核里出现
   `ctx.get('loader')` 会让 `dsh-api:inventory:check` 变红；所以 loader 由宿主模块传进来
   （宿主写 `ctx.get('loader')`，M2 的模块源码自然进清单）。
2. 给 `libs/kernel/package.json` 加 `@dsh-harness/dsh-api: workspace:*` 会要求改
   `pnpm-lock.yaml`（K4 禁止；实测 `pnpm install --frozen-lockfile` 报
   `no importers["libs/kernel"] entry`）。内核的公开类型是结构化的，宿主可直接传 DSH 对象。

## 验证

```sh
pnpm -s nx run kernel:verify          # tsc -p libs/kernel/tsconfig.json && node --test libs/kernel/test/*.test.ts
pnpm -s nx run kernel:typecheck
pnpm -s nx run kernel:test
pnpm exec eslint libs                 # 类型感知规则（no-floating-promises 等）
pnpm -s nx run workspace-tools:boundaries
pnpm -s nx run workspace-tools:dsh-compat
pnpm -s nx run workspace-tools:deps
```

`tsconfig.json` 继承根 `tsconfig.harness.json`（`strict` + `noUncheckedIndexedAccess` +
`exactOptionalPropertyTypes` + `verbatimModuleSyntax` + `isolatedModules` + `noEmit`），
只加 `rootDir: "."`、`types: ["node"]`、`allowImportingTsExtensions: true`，没有放宽。
