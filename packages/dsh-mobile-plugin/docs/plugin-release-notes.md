# 插件发版说明

插件每一次发布都要带一份「用户在手机上看到的这一版改了什么」。它是发版的一部分，
不是可选项：`scripts/preflight-release.mjs` 的第 4 步会检查它，`scripts/plugin-release-notes.mjs`
把它压进 `package.json` 的 `dshMobileReleaseNotes`，随包清单一起发布，旧版本查「有没有新版」
时从 npm 注册表就能读到本版说明。

## 文件位置

- 每版一份 JSON：`docs/plugin-release-notes/<version>.json`
- 版本号取自插件自己的 `package.json`（插件版本自成一线，与 `apps/mobile/src/version.ts` 不是一套）。

## JSON 结构

```json
{
  "version": "0.5.197",
  "from": { "version": "0.5.196", "ref": "v0.5.196" },
  "changes": [
    { "kind": "feature", "zh-Hans": "新增……" },
    { "kind": "fix", "zh-Hans": "修复……" }
  ],
  "notes": {
    "zh-Hans": "- ……",
    "zh-Hant": "- ……",
    "en": "- ...",
    "ja": "- ……",
    "ko": "- ……",
    "de": "- ...",
    "es": "- ...",
    "fr": "- ...",
    "pt": "- ...",
    "ru": "- ...",
    "tr": "- ..."
  }
}
```

- `version`：必须与本次要发布的插件版本一致。
- `from`：上一版已发布的 `version` 与 git `ref`（tag 或提交号），`--draft` 用它生成提交骨架。
- `changes`：可选数组；每项必须带 `kind` 与 `zh-Hans`。`kind` 只允许
  `feature` / `fix` / `security` / `other`。
- `notes`：界面语言键**全部**要有非空正文，顺序与 `apps/mobile/src/i18n/language.ts` 一致：
  `zh-Hans`、`zh-Hant`、`en`、`ja`、`ko`、`de`、`es`、`fr`、`pt`、`ru`、`tr`。
  每门硬上限 4000 字符，超了拒发不做静默截断。

## 校验规则

`validatePluginReleaseNotes` 会检查：

1. 版本号对得上；
2. `from.version` 与 `from.ref` 都有值；
3. 上述十一门语言全部存在且非空、每门不超过 4000 字符；
4. 译文没有整门照抄中文：`en/de/es/fr/pt/ru` 不许混入汉字，`ja` 必须有假名，
   `ko` 必须有谚文，`zh-Hant` 不得与 `zh-Hans` 一字不差；
5. `changes` 若存在，每项 `kind` 合法且 `zh-Hans` 非空。

## 命令行

```bash
# 按差异骨架生成草稿（中文铺草稿，其余语言留空，不拿中文冒充翻译）
node scripts/plugin-release-notes.mjs --version 0.5.197 --draft --from-ref <sha> --from-version 0.5.196

# 校验一份说明（preflight 第 4 步会自动做）
node scripts/plugin-release-notes.mjs --version 0.5.197 --check

# 压进 package.json 的 dshMobileReleaseNotes（与说明文件保持一致）
node scripts/plugin-release-notes.mjs --version 0.5.197 --stamp
```

`--draft` 只写 `zh-Hans`，其余语言必须人工补全后再 `--check`；`--stamp` 前也必须先通过校验。
`package.json` 里的 `dshMobileReleaseNotes` 只带 `version`、`kinds`（去重后的改动类型）与
`notes`（十一门正文）；`preflight-release.mjs` 会拿它和说明文件逐字比对。
