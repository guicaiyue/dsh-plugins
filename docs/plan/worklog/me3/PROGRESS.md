# ME3 · 进度

- [x] 读 `M2-RULES.md` / `ME3.md` / `packages/dsh-horon/AGENTS.md` + `README.md`；摸清旧控制台 `web/review-view.js` / `dissection-view.js` / `api.js` / `app.js` 与模块宿主 `/dsh-horon/api/*` 路由现状（已全部暴露，无需补路由）
- [x] `pnpm install --frozen-lockfile --prefer-offline`（exit 0；根 `.npmrc` 未动）
- [ ] 写 `kit/console-api.ts`（旧 `web/api.js` 镜像 / `/dsh-horon/api/*`）+ kit 类型/套件 + 文案 zh/en + 样式
- [ ] `ReviewPage.tsx` / `DissectionPage.tsx`（+ `dissection/**`）
- [ ] `module.json` 加两页 → `manifest:write` → `dsh-harness:build`
- [ ] 页面测试（node:vm 真实产物块）+ 契约测试更新
- [ ] 隔离 DSH 实测（13220 / iso-me3）
- [ ] 反向验证红→绿
- [ ] 全量验收 + RESULT/BLOCKED
