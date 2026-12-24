# E2 检查 · 通过

对象：`wp/e2`（`877ff2f`/`0209890`/`c12acf6`/`dac913a`/`4055fa2`，基于 `189dab4`），合入 lead 后复跑。

- 凭证：`DSH_BIN` 直接指向 `lib/bin.js` 的复现（`cred-exact.log`：`pass 11 / fail 1`，`deps.ctx.isolate is not a function`）在改动后 `pass 12 / fail 0`；四种来源（直接 `lib/bin.js`、`K13_DSH_BIN` 软链、PATH 垫片、垫片本身）统一解析；`DSH_MODULE_ROOT` 为权威根，缺依赖时明确失败不回落真实 DSH；新增 5 条测试；`mod-credentials:verify` 163/163（+5）。
- distribution：`selfEntry()` 单包归一化，删多包遍历；新增「旧八包形状也只调一次 updatePackage」测试；`mod-distribution:verify` 59/59（+1）；契约守卫 41/0。
- credentials any：440→432（宿主顶层 24→16）；原型拼装 `lib/session.ts:278` 保留（迁移期必要，测试钉着）；删除 self-check 手抄解析 75 行，复用 src 的 `resolveDshInstall`。
- R3 升级演练：B 段升 0.2.0 后新增 B25–B35（运行时 ready、reviews、`/dsh-horon/` 404、工具定义与命令面、login、create/read、技能注册、approve、rollback 真回退）；drill **57 PASS**（基线 46，+11）；不连真 GitHub。
- 合并后在 lead 复跑：drill 57/0；B25 就绪断言改为「首次工具调用后读 status」（运行时由首次使用拉起，status 不触发准备），已在 lead 修正并复跑绿。
