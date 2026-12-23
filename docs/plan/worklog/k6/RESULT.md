# K6 · RESULT

## 一句话

`packages/dsh-harness` 装配包 + `modules/shell`、`modules/memory` 两个空壳模块 + `tools/harness-manifest`
模块清单生成器已落地：补丁/`exports`/`files`/运行时元数据都由 `modules/<id>/module.json` 生成，
`--check` 能抓清单改而未重生成；tsdown 带 DSH 模块加载壳（块名 `client.<名字>.js`、`require.async`、
`__ModuleLoader__.load`）打出一个浏览器模块；在 13189 隔离 DSH 里三个行都 ACTIVE、页面能开、
关掉一个模块行后它的页面消失且根行与另一个模块照常（33 PASS / 0 FAIL）；八包 verify 仍
**902/0/0**，`agent:verify` 7/7 门禁退出 0。代码提交 `fc2d689`，工作记录提交 `docs(K6)`。

## 产物

| 路径 | 说明 |
| --- | --- |
| `packages/dsh-harness/` | 装配包：`package.json`（生成 exports/files + `dsh.bundle.patch`/`dsh.client`/`engines.dsh ^0.3.0-rc.1`）、`project.json`、`cordis.patch.yml`（生成）、`src/index.ts`（根行：provide kernel + 匿名注册表路由）、`src/kernel.ts`、`src/client/entry.tsx`（唯一浏览器入口）、`src/generated/modules.ts`（生成）、`tsdown.host.config.mjs`、`tsdown.client.config.mjs`、`test/kernel.test.mjs` |
| `modules/shell/`、`modules/memory/` | 空壳模块：`module.json`、`project.json`（`type:module`）、`tsconfig.json`、`src/host/index.ts`（一行宿主 + 匿名信息路由）、`src/client/*Page.tsx` |
| `tools/harness-manifest/` | `module.schema.json`、`lib.mjs`、`generate.mjs`（`--check`）、`build.mjs`、`typecheck.mjs`、`check-isolated.mjs`、`test/manifest.test.mjs`、`test/bundle.test.mjs` |
| `docs/plan/worklog/k6/evidence/` | 本次验收的原始输出：隔离验证日志、dump-config、注册表/页面 JSON、清单红绿日志、harness verify 日志 |

模块清单形状（`modules/shell/module.json`）：

```json
{
  "id": "shell", "name": "Shell",
  "hostRows": [{ "subpath": "shell", "id": "harness-shell", "entry": "src/host/index.ts", "config": {} }],
  "pages": [{ "key": "harness-shell", "label": "Shell", "order": 90, "component": "src/client/ShellPage.tsx", "export": "ShellPage" }],
  "client": { "slot": "cockpit.page", "inject": ["slots"] }
}
```

生成的 `cordis.patch.yml`：

```yaml
- insert:
    - id: dsh-harness
      name: dsh-harness
    - id: harness-memory
      name: dsh-harness/memory
      config: {}
    - id: harness-shell
      name: dsh-harness/shell
      config: {}
```

---

## 验收逐项

### 1. `dsh-harness:build` / `dsh-harness:verify` 退出码 0

```
$ cd /home/xirizhi/work/worktrees/dsh-plugins/k6
$ pnpm -s nx run dsh-harness:build --skip-nx-cache
> nx run dsh-harness:"manifest:check"
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）
harness build ok: lib/index.js + 2 个模块行入口；dist 入口 client.js + 块 client.MemoryPage.js, client.ShellPage.js；页面 2 个，require.async 2 处
 NX   Successfully ran target build for project dsh-harness and 1 task it depends on
exit=0
```

```
$ pnpm -s nx run dsh-harness:verify --skip-nx-cache
harness-manifest:check ok（cordis.patch.yml / package.json exports+files / src/generated/modules.ts 均与模块清单一致）
harness build ok: lib/index.js + 2 个模块行入口；dist 入口 client.js + 块 client.MemoryPage.js, client.ShellPage.js；页面 2 个，require.async 2 处
harness typecheck ok: packages/dsh-harness/tsconfig.json
ℹ tests 15
ℹ pass 15
ℹ fail 0
harness typecheck ok: modules/memory/tsconfig.json
harness typecheck ok: modules/shell/tsconfig.json
 NX   Successfully ran target verify for project dsh-harness and 9 tasks it depends on
exit=0
```

15 个测试 = 清单生成器 6（校验/生成/`--check` 红绿/手改 exports）+ 浏览器产物 3（唯一入口、每页一块、
React 外部化）+ kernel 与模块宿主路由 6。

### 2. 清单驱动：改清单不重生成 → `--check` 失败并指出文件；重生成后过（红→绿）

红（把 `modules/shell/module.json` 的 `hostRows[0].subpath` 改成 `shell-ui`，不重新生成）：

```
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
harness-manifest:check failed —— 以下生成物与模块清单不一致，请运行 `pnpm -s nx run dsh-harness:manifest:write`：
  - packages/dsh-harness/cordis.patch.yml: 内容与模块清单不一致（未重新生成）
  - packages/dsh-harness/package.json: 内容与模块清单不一致（未重新生成）
  - packages/dsh-harness/src/generated/modules.ts: 内容与模块清单不一致（未重新生成）
exit=1
```

绿（`manifest:write` 后）：

```
$ pnpm -s nx run dsh-harness:manifest:write --skip-nx-cache
> node tools/harness-manifest/generate.mjs
harness-manifest: 已重写 3 个文件
 NX   Successfully ran target manifest:write for project dsh-harness
$ pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
exit=0
```

还原清单并重生成后 `node tools/harness-manifest/generate.mjs --check` 仍 exit 0
（`harness-manifest:check ok…`）。完整日志见 `evidence/manifest-check-red.log` 与
`evidence/manifest-check-green.log`。

### 3. 能装进隔离 DSH：三个行都加载、示例页面能打开

命令：`node tools/harness-manifest/check-isolated.mjs`（脚本开头无条件
`process.env.DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-k6/home`，子进程核对后再起 DSH；
实际 `plugin add` 命令为 `node /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
plugin --profile web add <包目录>`，另装 `packages/dsh-cockpit` 作为页面容器）。

```
== 1. 装进隔离 profile（dsh-harness + dsh-cockpit）
   PASS plugin add dsh-harness 退出码 0 —— exit=0
   PASS profile bundles 含 dsh-harness —— ["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-harness","dsh-cockpit"]
   PASS --dump-config 退出码 0 —— exit=0
    --dump-config 里的 dsh-harness 行：["dsh-harness","dsh-harness/memory","dsh-harness/shell"]
   PASS 三个行都在，行名统一为 包名 / 包名+子路径
== 2. 启动隔离 DSH（全开）
    http://127.0.0.1:13189/?token=<redacted>
   PASS GET /api/harness/registry 200 —— status=200
   PASS 三个行都 present 且 ACTIVE —— ["dsh-harness:ACTIVE","dsh-harness/memory:ACTIVE","dsh-harness/shell:ACTIVE"]
   PASS activeModules = memory, shell —— ["memory","shell"]
   PASS shell 行匿名信息路由 200 —— {"ok":true,"module":"shell","rowId":"harness-shell","rowName":"dsh-harness/shell"}
   PASS memory 行匿名信息路由 200 —— {"ok":true,"module":"memory","rowId":"harness-memory","rowName":"dsh-harness/memory"}
```

`--dump-config` 相关片段：

```
# == dsh-harness
- id: dsh-harness
  name: dsh-harness
- id: harness-memory
  name: dsh-harness/memory
  config: {}
- id: harness-shell
  name: dsh-harness/shell
  config: {}
```

浏览器（真 Chrome，headless；Playwright `channel: 'chrome'`）打开带令牌的页面并点驾驶舱：

```
   PASS 驾驶舱出现 Shell / Memory 两个页面 —— ["Shell","Memory"]
   PASS Shell 页面渲染（内容含 dsh-harness/shell） —— Shell 模块（M1 空壳） | 宿主行 dsh-harness/shell 与页面已装配；真实内容在 M2 迁入。 | 点击计数：0
   PASS Shell 页面 useState 计数 0→1（用的是宿主那份 React） —— 点击计数：0 → 点击计数：1
   PASS Memory 页面渲染（内容含 dsh-harness/memory） —— Memory 模块（M1 空壳） | 宿主行 dsh-harness/memory 与页面已装配；真实内容在 M2 迁入。 | 点击计数：0
   PASS Memory 页面 useState 计数 0→1 —— 点击计数：0 → 点击计数：1
   PASS 每个页面块按需加载（两块的请求都出现，且不含入口以外的多余块） —— ["/plugins/dsh-harness/client.ShellPage.js","/plugins/dsh-harness/client.MemoryPage.js"]
   PASS 浏览器无 console error / 未捕获异常 —— []
```

（Shell 是驾驶舱默认激活标签，打开驾驶舱即拉 `client.ShellPage.js`；点 Memory 后才拉
`client.MemoryPage.js`。）

### 4. 浏览器端只有一个模块；关掉模块行后页面消失、根行与另一个模块照常

引导图（`window.__DSH_BOOT__.entries` 里 `id` 含 `dsh-harness` 的条目）：

```
    引导图里 id 含 dsh-harness 的条目：["dsh-harness"]
   PASS 引导图里 dsh-harness 只出现一个 client 模块 —— [{"id":"dsh-harness","url":"plugins/??dsh-harness/client.js&rev=a8b96694824f","rev":"a8b96694824f","inject":["@deepseek-ai/dsh-client-locale","@deepseek-ai/dsh-client-ui-layout","@deepseek-ai/dsh-client-ui-sidebar"],"immediately":true}]
```

产物层面（`bundle.test.mjs`）：dist 只有 `client.js` 一个不带 `chunk` 的入口，其它全是
`client.<名字>.js` 块且带 `chunk`；入口 2 处 `require.async`；无 React 实现串。

反向验证：用户层补丁 `$DSH_HOME/profiles/web/cordis.patch.yml` 写
`- id: harness-shell\n  disabled: true`（不重启）：

```
   PASS 关行后 activeModules 只剩 memory（不用重启，Loader 自己重合成） —— ["memory"]
   PASS 根行与 memory 行仍活跃；shell 行 present 但 disabled/non-active —— ["dsh-harness","dsh-harness/memory"]
   PASS 关行后 shell 信息路由不再是 200 —— status=401
   PASS 关行后 memory 信息路由仍 200 —— status=200
    -- 关 shell 行后：标签页 ["Memory"]；dsh-harness boot 条目 ["dsh-harness"]；块请求 ["/plugins/dsh-harness/client.MemoryPage.js"]
   PASS Shell 页面消失（标签页只剩 Memory） —— ["Memory"]
   PASS Shell 的按需块没有被请求 —— ["/plugins/dsh-harness/client.MemoryPage.js"]
   PASS Memory 页面照常渲染
   PASS 根行浏览器模块照常（引导图里仍只有一个 dsh-harness） —— ["dsh-harness"]
   PASS 关行后浏览器仍无报错 —— []
```

（`/api/harness/shell/info` 关行后 401：路由已随行卸载，落到 SPA 回退的鉴权口径；不是 200 即证行没了。）

### 5. 门禁：boundaries / dsh-compat / 八包 verify / agent:verify

```
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
✖ 11 problems (0 errors, 11 warnings)          # 11 条为既有 warning
 NX   Successfully ran target boundaries for project workspace-tools
exit=0

$ node tools/check-dsh-compat.mjs
DSH compatibility check ok: 14 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4; 558 source files scanned by ast-grep, 0 unguarded removed-API calls
exit=0

$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache
ℹ tests 15 / pass 15 / fail 0      (dsh-cockpit)
ℹ tests 69 / pass 69 / fail 0      (dsh-leftpanel)
ℹ tests 14 / pass 14 / fail 0      (dsh-design-system)
ℹ tests 34 / pass 34 / fail 0      (dsh-context-domains)
ℹ tests 83 / pass 83 / fail 0      (dsh-context-domains 行为测试)
ℹ tests 360 / pass 360 / fail 0    (dsh-horon)
ℹ tests 110 / pass 110 / fail 0    (dsh-credentials-vaultwarden)
      Tests  217 passed (217)       (dsh-archify-projects, vitest)
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
exit=0
合计 902 通过 / 0 失败 / 0 跳过（与开工基线一致，只增不减）

$ pnpm -s agent:verify
agent:verify → OK
摘要: 7/7 道门禁通过；8 个包 902 个测试（fail=0, skipped=0）
exit=0
```

### 6. 结束清理

```
$ ss -ltnp | grep 13189
（空）
$ pgrep -af "dsh/lib/bin.js web" | grep "port 13189" | grep -v pgrep
（无）
```

`check-isolated.mjs` 自己 kill 进程组并等待端口释放（收尾输出 `13189 端口已释放：true`）。

---

## 跨包问题（未动手，见 `BLOCKED.md`）

1. 新包加 `devDependencies` 需要改 `pnpm-lock.yaml`（K1 地界）；当前新包不写依赖，
   `pnpm install --frozen-lockfile --offline` 仍通过；构建依赖靠根 hoisted `node_modules`。
2. `dsh-api` 接口清单过期（K6 新增 4 条真实接口使用：service `loader` ×1、inject `webServer` ×3），
   且清单脚本会扫 `packages/dsh-harness/lib`（gitignored 构建产物，导致 110 vs 106 漂移）。
   `pnpm -s nx run dsh-api:verify` 现在红，建议在 `libs/dsh-api/scripts/inventory.mjs` 排除
   `packages/dsh-harness/lib` 后 `--write`（预计 106 条：service 12 · inject 36 · event 12 ·
   slot 36 · page 10）。

## 没做的 / 限制

- kernel 只做行状态与快照（K4 的 `libs/kernel` 再补共享内核）。
- 页面只登记 `cockpit.page`；需安装 `dsh-cockpit` 才可见（未装时登记休眠、宿主行照常）。
- 浏览器端每次加载取一次注册表；运行中关行不自动刷新页面（M0 V1 结论）。
- M2 真实模块迁入时保持页面 key / 行 id 不变（K10 契约），并按清单格式补条目。
