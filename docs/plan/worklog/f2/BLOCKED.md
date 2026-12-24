# F2 BLOCKED

无。

（说明一条环境动作，不阻塞：`modules/memory/horon-src` 与 `modules/memory/skills` 是 `.gitignore` 的发布生成物，
checkout 里没有；隔离 DSH 冒烟需要它，按 `tools/harness-manifest/assemble-horon.mjs` 从锁定 commit `99ae275` 生成，
未改 `modules/memory` 的任何跟踪文件，`git status` 干净。）
