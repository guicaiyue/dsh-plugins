# 给接手这个仓库的 agent

这个目录是 DSH 插件 `dsh-context-domains`（驾驶舱「技能」页 + 压缩阈值计数器）。

**v0.5 起不再有「领域」。** `domains` / 会话级整块开关 / `tools.restrict` / `tools.guard` /
领域层的同名 skill stub 全部移除：那套设计是在还没摸清 DSH 加载机制时画的草图，skill 的可见性由
preset 组合、运行时注册与磁盘根决定，领域这层既遮不干净也加不了东西。
**预设级软隐藏**是后来单独加的：只在每个 agent 的 scope 里重投同名 `modelInvocable:false`
stub，不改文件、不改 preset 声明（详见 [`lib/preset-hide.js`](lib/preset-hide.js)）；
项目级不提供单独管理页，只展示和阅读；技能预设的保留名单会把项目级一起遮。现行契约见 [`README.md`](README.md)；
`SPEC.md` / `DESIGN.md` 只作历史。

## 四条硬约束

1. **改 `index.js` / `lib/**` / `cordis.patch.yml` / `package.json` 的 `dsh` 段 → 必须重启 dsh。**
   只改 `client.js` 走客户端热更。改完先 `npm run verify`。
2. **页面可写的是这些事**：压缩阈值、用户 skill 目录搬运（关=搬到 disabled 目录、开=搬回）、
   插件启停（`pluginManager.setPluginEnabled`）、预设级 skill 的全局软隐藏名单、
   **技能预设**（驾驶舱「技能预设」页：名字 + 说明 + 保留名单，仅限制 skill；
   勾选即保留，未勾选的用户 / 插件 / 预设 / 项目级 skill 全遮）
   与**会话→预设选择**（新会话 hero 行的「技能预设」下拉，`sessionPresets`）。
   隐藏统一用 agent scope 同名 stub（见 `lib/preset-hide.js`）。
   不要再引入工具拦截；也别把「域」换个名字加回来。
3. **样式走设计系统**：页面根加 `.dsh-ds`；按钮/输入框/开关/下拉/复选/卡片/列表/标签用
   `.ds-*`（`.ds-btn` / `.ds-input` / `.ds-select` / `.ds-switch` / `.ds-checkbox` /
   `.ds-card` / `.ds-list` / `.ds-badge` / `.ds-chip`）；字号、圆角、间距、控件高用
   `--fs-*` / `--r-*` / `--sp-*` / `--ctl-*`；颜色用角色变量（`--text` / `--bg-*` / `--border` /
   `--accent` / `--danger` …）或宿主 `--dsw-alias-*`（在 `.dsh-ds` 内自动映射）。禁止硬编码颜色。
   页面依赖 `dsh-design-system`（它提供 `.dsh-ds` 的变量与 `.ds-*` 样式）；改完样式跑
   `pnpm lint:design`（本包基线 0，新增违规必须清零）。
4. **降级必须说出来。** skill 服务不可见、目录没读完、项目级被隐藏，都要在 `/catalog` 或页面上如实显示。

## 提交前必须绿

```bash
npm run verify     # scripts/syntax-check.mjs（全部 .js/.mjs 过 node --check）+ node --test "test/**/*.test.*"
```

## 发版

一次发布 = 推一个**包级标签** `dsh-context-domains-v<version>`，其余交给仓库根目录的 workflow。
标签必须与 `packages/dsh-context-domains/package.json` 的 `version` 一致，否则 release workflow 直接失败。

```bash
cd packages/dsh-context-domains
npm version patch --no-git-tag-version
git commit -am "chore: release dsh-context-domains vX.Y.Z"
git tag dsh-context-domains-vX.Y.Z && git push origin main --tags
```

**推完之后只有一件手工事**：如果这一版改了插件的能力描述，跑一次 `scripts/market-submit.sh`。
**别把 tag 当重试按钮**：删标签重建会让 Release 变 untagged draft、稳定别名 404。
