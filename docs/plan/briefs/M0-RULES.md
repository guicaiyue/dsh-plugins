# M0 验证包 · 通用规矩（V1–V5 都适用）

这份文件和你的任务书（同目录 `V<N>.md`）一起定义本次任务。先把两份都完整读完再动手。

## 这活为什么干

八个 DSH 插件要合成一个包 `dsh-harness`。方案里有五处是读源码和文档推出来的，没有人跑过。你负责其中一处：在一个隔离的 DSH 里把它试出来，给出「成立 / 不成立 / 部分成立」的结论和一份别人能重跑的脚本。**结论是什么都算合格，编造证据不合格。**「不成立，原因是 X，原始输出如下」是一份好交付。

让步顺序：证据真实 > 结论明确 > 做得全 > 做得快。

## 地界（违反即不合格）

- 你的工作树是 `/home/xirizhi/work/worktrees/dsh-plugins/v<N>`（分支 `wp/v<N>`）。**只允许**在它的 `spikes/v<N>/` 目录下新建和修改文件。仓库里其它文件一律只读。
- 所有文件操作用绝对路径。会话默认目录是 `/home/xirizhi/Projects/dsh-plugins`（主工作区），**不许在那里写任何东西**，也不许碰别人的工作树。
- 隔离 DSH 的数据目录只用 `/home/xirizhi/work/tmp/2026-12-23/iso-v<N>/home`。**不许**读写 `~/.dsh`，不许碰名叫 `dsh-dev` 的容器，不许向 `127.0.0.1:13080` 或 `:3080` 发请求（那是用户正在用的 DSH）。
- **你的 shell 默认继承了 `DSH_HOME=/home/xirizhi/.dsh`**（用户正在用的那份，2026-12-23 09:31 从子代理进程的环境里实测到）。所以每一次调用 DSH 二进制都必须在同一条命令里显式写 `DSH_HOME=<你的隔离目录>`；脚本开头无条件 `export` 这个值，并检查它等于隔离目录，不等就拒绝运行。不许用 `${DSH_HOME:-…}`，也不许只赋值不 `export`。
- 只用分给你的端口（任务书里写了）。你启动的进程，结束前必须全部杀掉。杀之前先 `pgrep -af` 看清是谁，只杀自己起的；不许用按命令行模糊匹配的 `pkill -f`。
- 不许 `git push`、不许打标签、不许全局安装（`npm -g`、`pnpm add -g`、`sudo`）。要装依赖就在 `spikes/v<N>/` 里放自己的 `package.json`，用 `pnpm install --ignore-workspace` 装在这个目录内。不许改仓库根的 `package.json` 和 `pnpm-lock.yaml`。
- 发现别处有 bug 或想顺手改的东西：写进 `BLOCKED.md`，不动手。

## 已经实测可用的命令（2026-12-23 08:50 在本机跑过）

```bash
BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js   # DSH 0.3.0-rc.1
export DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/iso-v<N>/home

# 起一个隔离的 DSH。首次启动会自己建 profiles/web。启动后打印一行：
#   dsh web: http://127.0.0.1:<端口>/?token=<令牌>
node $BIN web --no-open --host 127.0.0.1 --port <端口> --trusted-host 127.0.0.1:<端口>

# 把本地目录里的包装进隔离 profile（生成 link: 依赖）
node $BIN plugin --profile web add <包目录的绝对路径>

# 不启动，只打印合成后的插件行（能看到每一行的 id / name / disabled）
node $BIN web --dump-config
```

不带令牌访问返回 401；带 `?token=` 访问 `/` 返回 303。用户层的覆盖写在 `$DSH_HOME/profiles/web/cordis.patch.yml`。

本机有 `google-chrome-stable`（可无头运行，可开 `--remote-debugging-port` 用 DevTools 协议）、Node v26.13.1（自带 `fetch` 和 `WebSocket`，能直接运行 `.ts`）、pnpm 12.16.1。没有 Playwright。

## 资料（只读）

- DSH 自带的插件开发文档：`/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/`（`SKILL.md`、`references/host-plugin.md`、`ui-plugin.md`、`composition-reference.md`、`verification.md`、`templates/`）
- DSH 各包的源码和类型声明：`/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/`
- 仓库里能跑的最小例子：`packages/dsh-cockpit`（宿主和浏览器两半都有）

文档和实际行为不一致时，以你跑出来的为准，并把不一致写进 `RESULT.md`。

## 开工与留痕

1. 任务 0：先跑上面三条命令确认隔离 DSH 能起来。起不来就停，把原始输出写进 `BLOCKED.md`。
2. 起得来，就在 `spikes/v<N>/PROGRESS.md` 写不超过 10 行：你理解的目标、打算的顺序、最大的风险。然后动工，每完成一步更新它。
3. 同一条验收连续 3 次不过：停下，如实写清卡在哪、试过什么、原始输出是什么。不要换一种姿势硬凑。

## 交付物（都在 `spikes/v<N>/` 下，提交到 `wp/v<N>`）

- `run.sh`：从零重跑整个验证（建隔离目录、装包、启动、检查、清理进程）。假设成立时退出码 0，不成立时非 0，过程中把证据打到标准输出。**检查必须触发真实行为**：真的启动 DSH、真的发请求或读产物。只 grep 源码、只看 `--dump-config`、只看退出码都不算。
- `RESULT.md`：第一行写结论（成立 / 不成立 / 部分成立）。然后是每条验收的证据（命令和原始输出节选）、与文档不一致的地方、对合包方案的影响和建议改法。
- 反向验证：故意把它弄坏一次（任务书里指定了怎么弄坏），贴出 `run.sh` 变红的输出，再还原贴出变绿的输出。
- `PROGRESS.md`、`BLOCKED.md`（没有内容也写「无」）。

## 不许用这些办法「通过」

把检查改松、把失败的步骤注释掉、`|| true`、写死期望输出、不启动 DSH 就宣布成立、引用没跑过的命令输出。

## 最后一条消息必须包含

结论一句；`run.sh` 最后一次完整运行的实际输出（原样贴，可截掉重复的安装日志）；反向验证的红、绿两段输出；提交哈希；确认没有残留进程的命令输出（`ss -ltnp | grep <端口>` 为空）。只说「做完了」不算。
