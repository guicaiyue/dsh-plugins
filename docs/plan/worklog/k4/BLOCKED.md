# K4 · BLOCKED

## 结论

**无阻塞。** K4 的验收项全部跑通；根 `package.json`、`pnpm-lock.yaml`、`nx.json`、
`tsconfig.base.json`、`eslint.config.mjs` 均未改。

## 记录到的边界与建议（供 lead / 后续包参考，不是阻塞）

1. **内核没有依赖 `libs/dsh-api` 的类型入口。**
   - 把 `"@dsh-harness/dsh-api": "workspace:*"` 加进 `libs/kernel/package.json` 的
     `devDependencies` 会要求改 `pnpm-lock.yaml`（K4 地界线：锁文件不动），实测
     `pnpm install --frozen-lockfile --offline` 报：
     `ERR_PNPM_PACKAGE_MANAGER_NO_IMPORTER: Cannot install with "frozen-lockfile" because
     pnpm-lock.yaml has no importers["libs/kernel"] entry`。
   - 所以内核用**结构化类型**（`LoaderRow` / `LoaderLike` / `NodeRequestLike` …
     都是 DSH 运行时对象的字段子集），宿主传 DSH 对象即可；没有用 dsh-api 类型，
     验收 6「如果 kernel 用到 dsh-api 的类型」前提不成立（`dsh-api:typecheck` 仍 0，已贴）。
   - 若后续希望内核直接 `import type { Context } from '@dsh-harness/dsh-api'`：
     需要 K1 把该 workspace devDependency 写进 `libs/kernel/package.json` 并重生成锁文件
     （`pnpm install --lockfile-only`），再跑 `dsh-api:typecheck`。

2. **内核源码里没有 `ctx.get('loader')`。**
   - `libs/dsh-api/api-inventory.json` 由 `scripts/inventory.mjs` 扫 `libs/**` 生成，清单文件
     不在 K4 地界（只许 `libs/kernel/**`、`docs/plan/worklog/k4/**`）。内核里写
     `ctx.get('loader')` 会让 `dsh-api:inventory:check` 立即变红（需要改清单）。
   - 处理：`getActiveModules(loader, registry)` / `createModulesRoute({ getLoader })` 接受
     loader 或 `getLoader` 回调；M2 的宿主模块写 `() => ctx.get('loader')`，
     清单会自然多一条 `service: loader`，届时重跑 `node libs/dsh-api/scripts/inventory.mjs --write`
     （归负责 M2 的工作包 / lead）。

3. **`libs/README.md` 的「现状」仍写「M1/K2 只立目录与规则」。** 该文件不在 K4 地界，未改；
   `libs/kernel/README.md` 已写全 kernel 的约定。

4. **新包 `libs/kernel` 在 `pnpm-lock.yaml` 没有 importer 条目。** 零依赖下
   `pnpm install --frozen-lockfile` 实测 exit 0（`Scope: all 18 workspace projects`，
   锁文件无改动）。以后给 kernel 加任何依赖都需要 K1 更新锁文件。

5. **`tools/baseline/verify-baseline.json` 仍是 439**（lead 记录：G1 收尾用 `record.mjs` 重录到 902）。
   `agent:verify` 当前按「只许长」通过（提示 6 个包基线可更新），不归 K4 地界，未动。

6. **没有发现别处的 bug 需要顺手修。** 八包 verify 与 `agent:verify` 在改动前后都是绿的。

## 检查返修（第二轮）记录到的行为（不是阻塞，M2 消费方要知道）

1. **`loader.entries()` 抛错被吞成 `loaderAvailable: false`，模块列表路由仍回 HTTP 200。**
   `getActiveModules` 对 `loader.entries()` 的异常 catch 后返回空行集 + `loaderAvailable:false`，
   全部模块进 `inactive`；只有 `getLoader` 抛错才是 `500 modules-failed`，`readJsonFile` 的
   「不吞」也只对读 JSON 文件成立。消费方要区分「loader 不可用」与「没有模块」：看
   `loaderAvailable`（`RESULT.md` 第一轮里「不吞」的表述已在返修节更正）。
2. **根行关掉时模块仍在 `modules` 里，只给 `rootActive: false`。**
   活跃判定是「至少一行 ACTIVE」；`rows[0]` 是根行。V1 结论是根行关掉浏览器模块就没了，
   所以 **M2 消费方必须看 `rootActive`**，不能只看模块是否在 `modules` 里
   （lead 已把这条写进 M2 规则）。
3. **`requestRejection` 只保留给 DSH 0.2。** DSH 0.3 已移除 `connection.requestRejection`，
   由 `webServer` 在派发前完成准入；在 0.3 上传它等于死代码，且它排在 `verify` 之前——
   误传一个恒放行的实现会短路 `verify`（有测试钉住这个顺序）。0.3 宿主不要传它。
4. **peer 是约定不是校验；匿名白名单大小写敏感。** handler 第三参 `!== undefined` 即视为
   已准入（`null`/`false`/`0`/`''` 也算）——0.3 `required` 在 peer 为 undefined 时自己 503、
   `anonymous` 给不带 peer 的 allow，HTTP 侧伪造不出非 undefined 的 peer；匿名白名单按原样
   比较 pathname，`/api/PUBLIC/x` 不命中 `/api/public/*`（有断言与反向验证）。
