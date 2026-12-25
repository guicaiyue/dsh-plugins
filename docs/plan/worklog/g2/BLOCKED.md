# G2 · BLOCKED

无。

（说明：工作树目录名是 `g2`，`packages/devtools/test/devtools.test.mjs:28` 断言仓库根目录名以 `dsh-plugins` 结尾，因此在工作树内直接跑 `dsh-mobile-plugin:verify` 时 `test:packages` 的 devtools 一条会红——这是既有的环境性断言，与本次改动无关，且 `packages/devtools/**` 不在本包地界。已按 F 复核同一做法，把同一提交克隆到 `…/iso-g2/dsh-plugins` 后连跑两次全量 verify 全绿，数字见 RESULT 4.1。）
