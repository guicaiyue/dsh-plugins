# modules/distribution（Distribution）

Distribution 模块（生成器骨架）：一行宿主 + 一个页面；真实内容在后续工作包迁入。

- 清单：`module.json`（单一真源，字段见 `tools/harness-manifest/module.schema.json`）
- 宿主入口：`src/host/index.ts`（行 id `harness-distribution` / 行名 `dsh-harness/distribution`，匿名信息路由 `/api/harness/distribution/info`）
- 页面组件：`src/client/DistributionPage.tsx`（导出 `DistributionPage`，标签「Distribution」，`cockpit.page` key `harness-distribution`）
- 测试：`test/*.test.mjs`（`node --test`，不需要启动 DSH）
- Nx：`project.json`（项目名 `mod-distribution`，`type:module`，只能依赖 `type:shared`）

## 怎么改

```bash
# 改 module.json 后重生成装配产物（cordis.patch.yml / exports+files / src/generated/modules.ts）
pnpm -s nx run dsh-harness:manifest:write
# 只跑这个模块：类型检查 + 测试
pnpm -s nx run mod-distribution:verify
# 加页面
pnpm nx g tools:add-page distribution <page-id>
```
