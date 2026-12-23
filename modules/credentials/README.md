# modules/credentials（Credentials）

Credentials 模块（生成器骨架）：一行宿主 + 一个页面；真实内容在后续工作包迁入。

- 清单：`module.json`（单一真源，字段见 `tools/harness-manifest/module.schema.json`）
- 宿主入口：`src/host/index.ts`（行 id `harness-credentials` / 行名 `dsh-harness/credentials`，匿名信息路由 `/api/harness/credentials/info`）
- 页面组件：`src/client/CredentialsPage.tsx`（导出 `CredentialsPage`，标签「Credentials」，`cockpit.page` key `harness-credentials`）
- 测试：`test/*.test.mjs`（`node --test`，不需要启动 DSH）
- Nx：`project.json`（项目名 `mod-credentials`，`type:module`，只能依赖 `type:shared`）

## 怎么改

```bash
# 改 module.json 后重生成装配产物（cordis.patch.yml / exports+files / src/generated/modules.ts）
pnpm -s nx run dsh-harness:manifest:write
# 只跑这个模块：类型检查 + 测试
pnpm -s nx run mod-credentials:verify
# 加页面
pnpm nx g tools:add-page credentials <page-id>
```
