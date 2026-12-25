# MB4/MB5 只读分析：已砍功能清单、78 条不调用路由、APK 清单自动装插件代码
只读分析，不写产品代码、不提交、不 push。产物 `/home/xirizhi/work/tmp/2026-12-25/mb4-analysis/REPORT.md`（可另存 list 文件），最后消息给要点与路径。

依据（只读）：`/home/xirizhi/Projects/dsh-mobile-plugin`（旧仓 `870edc60`，**别动它的未提交文件/P2**）、monorepo `/home/xirizhi/work/worktrees/dsh-plugins/lead`（`a2a7f58`，移动端现态：`packages/dsh-mobile-plugin`、`apps/mobile`、`apps/panel`、`tailcat-host`、`packages/{protocol,remote-engine,test-fixtures,devtools}`）、`docs/plan/merge-mobile-plugin.md` 与 `merge-mobile-plugin.review.md`、`docs/plan/plugin-merge-dev-plan.html`（MB4/MB5 文字）。

要产出：
1. **MB4 删除清单**（旧仓里）：远程电脑、备用线路（P2P、MQTT、公用中转、mDNS、镜像会话）相关模块/文件/路由/配置/依赖/测试/文档逐一列（路径 + 作用 + 谁引用）；以及「手机不调用的 78 条路由」到底怎么数出来的：对比 `apps/mobile` 客户端实际请求的 `/api/mobile/v1/*`（含 URL 拼接/模板/常量；给出 grep 方法）与旧仓宿主注册的全部路由（找路由表文件），列出：手机调用的路由全量（**必须一条不少**）、服务端有但手机不调用的路由（期望约 78 条，给出精确名单与你数到的数量），以及纯宿主/面板是否用到它们（避免删了面板还在调）。
2. **MB5**：APK 里「按清单自动装插件」的代码位置（apps/mobile 里读 `runtime/plugins.json` 并在启动时装插件/下载的逻辑）、对应检查/测试；核对「K2 已完成」的 APK 清单清理现状（`apps/mobile/runtime/plugins.json`、manifest 校验脚本在 monorepo/旧仓是否已删，避免重复删）。
3. **建议的提交切分与验收命令**（旧仓 `verify`、APK debug 构建、`/api/mobile/v1` 路由冒烟脚本怎么跑、哪些测试要随删除同步删/改——删已砍功能的测试属于功能删除不是放水，但要写清删了什么、剩下多少）。
4. 风险：删路由/功能后旧仓测试基线数、面板/手机兼容面、Go 助手引用、`tailcat-host` 协议版本、镜像会话（`mirror-*`? 注意：若「镜像会话」指 remote mirror 而非本地镜像推送，请核对清楚，不要误删还在用的 mirror 推送/清单逻辑）、旧仓 dirty 文件（`lib/remote/tunnel-helper.cjs`、`lib/tailcat/host-process.cjs`、`P2`）与要删目录的关系（如 `lib/remote/` 是否整个删——dirty 文件在不在删除范围、用户要求保留它）。
写清事实与不确定项，不要猜。
