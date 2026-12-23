# ME3 · 进度

- [x] 读 `M2-RULES.md` / `ME3.md` / `packages/dsh-horon/AGENTS.md` + `README.md`；摸清旧控制台 `web/review-view.js` / `dissection-view.js` / `api.js` / `app.js` 与模块宿主 `/dsh-horon/api/*` 路由现状（**宿主已全部暴露**：`reviews` / `approve` / `rollback` / `audit` / `sessions` / `concepts/search` / `neighborhood` / `concepts/{id}` / `graph`，无需补路由）
- [x] `pnpm install --frozen-lockfile --prefer-offline`（exit 0；根 `.npmrc` 未动）
- [x] `kit/console-api.ts`（旧 `web/api.js` 九个方法的镜像，绝对前缀 `/dsh-horon/api/`）+ `kit/types.ts`（ReviewItem / Neighborhood / ConsoleApi 等）+ `kit/index.ts` 套件发布 `consoleApi` + 文案 zh/en（`review*` / `diss*` 键）+ `styles.ts`（`.dshhw-review-*` / `.dshhw-dissection-*` / `.dshhw-concept-*` 等）
- [x] `ReviewPage.tsx`（306 行）+ `DissectionPage.tsx`（337 行）+ `dissection/model.ts`（60）+ `dissection/detail.tsx`（276）
- [x] `module.json` 加两页（`horon-review` 审核 31、`horon-dissection` 解剖 32）→ `manifest:write` → `dsh-harness:build` 出现 `client.ReviewPage.js` / `client.DissectionPage.js`（11 页 11 处 `require.async`）
- [x] 测试：新 `pages-review-dissection.test.mjs` 9 条 + `pages-contract.test.mjs` 改为六页（5 条）；`mod-memory:verify` 374 → **383/0/0**
- [x] 隔离 DSH 实测（端口 13220 / `/home/xirizhi/work/tmp/2026-12-23/iso-me3/home`，只装 `dsh-harness`）：**PASS 48 / FAIL 0**（`evidence/isolated-dsh.txt`）；空库 404 降级 + 补库后审核/解剖交互 + 11 标签顺序 + 控制台 0 error / 未捕获异常 0；端口已释放
- [x] 反向验证红→绿三段：改 order 不重生成（manifest:check + 契约红）、改 `data-harness-page`（契约 + 产物测试红）、改 approve 路由（产物测试红）；还原后全绿（`evidence/reverse.txt`）
- [x] 全量验收：`agent:verify` 7/7（10 包 1505；mod-memory 383，+9）/ manifest:check / inventory:check / eslint modules / deps / boundaries / design 三件 / contract-guard / dsh-harness:verify / dsh-horon:verify 360 全 exit 0
- [x] 提交 `39112ef`；工作记录 `PROGRESS.md` / `BLOCKED.md` / `RESULT.md` / `evidence/**`（待提交）
