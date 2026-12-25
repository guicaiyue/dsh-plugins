"""DSH 网关包装：Jev 外发策略（只动集成层，不改上游源码）。

`hooks.ts` 不再直接 spawn 上游 `run_gateway.py`，而是 spawn 这个包装脚本（同一份 Python、同一份
`HORON_*` 环境）。上游源码原样保留；包装只在 `backend/hook_gateway.py` 存在（真实上游）时做两件事：

1. **Jev off（默认）**：带 `--jev` 题的 sensor_hook 命中正则后，上游 `core.sense` 会把所有题合成
   一次 `ask_jev`；**调用失败时上游会把它们「按正则单独点火」**（core.py:229 的 except 分支，
   `These sensors fired on their regex alone, without Jev`）并写 `jev_check` 行。关掉 Jev 不该
   静默扩大触发范围，所以包装在 off 时：
     - 把 `core.ask_jev` 换成一个**不发网络、所有题都答「否」**的函数（yes 概率 -1，任何合法阈值
       0..1 都不命中），于是上游的「任一道 >= 阈值就点火」自然不点火，也不走 except 分支；
     - 在该 db 连接上临时屏蔽 `jev_check` 的 `log_action` 写入（没做语义判定就不该留
       `jev_check` 行）；
     - 只有确实有带 Jev 题的传感器被匹配、要问 Jev 时，才在返回消息里追加一句明确提示
       「Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）…」，并往 stderr 打
       `DSH_HORON_JEV_OFF: <题数>` 供宿主累计 `suppressed`。
     纯正则传感器（无 Jev 题）完全走上游原逻辑（`activated` 直接点火）。
2. **Jev remote（显式开启）**：不改语义，按上游原样问 Jev、写 `jev_check`、失败时上游按正则
   点火并提示 `Jev call failed`。包装只给 `core.ask_jev` 套一层观察：失败时往 stderr 打
   `DSH_HORON_JEV_FAILED: <原因>`（宿主据此记 `outbound.jev.degraded/lastError`），异常照原样
   抛回，上游行为不变。

为什么是包装脚本而不是 sitecustomize / 改上游：sitecustomize 会影响同一 Python 的所有入口
（CLI、console_api、graph），范围过大；上游源码是锁定生成物（`horon-src` 由 assemble 脚本生成），
不能改。包装只被 `hooks.ts` 的网关调用使用，作用面就是 DSH 钩子这一条路径。

stub 运行树（测试夹具没有 `backend/hook_gateway.py`）时原样转交 `run_gateway.py`，行为不变。
"""

from __future__ import annotations

import os
import runpy
import sys
from pathlib import Path

JEV_OFF_MESSAGE = (
    "Jev 已关闭：带 Jev 题的传感器未做语义判定（按未命中处理）。"
    "要开启请在记忆设置里显式启用 Jev（jevMode: remote；本地服务可配 baseUrl）。"
)
JEV_OFF_MARKER = "DSH_HORON_JEV_OFF:"
JEV_FAILED_MARKER = "DSH_HORON_JEV_FAILED:"


def _find_root() -> Path:
    candidates: list[Path] = []
    for raw in (os.environ.get("HORON_ROOT", ""), os.getcwd()):
        if raw:
            candidates.append(Path(raw))
    here = Path(__file__).resolve()
    candidates.extend([here.parent, here.parent.parent])
    for candidate in candidates:
        try:
            if (candidate / "backend" / "hook_gateway.py").is_file():
                return candidate
        except OSError:
            continue
    return Path(os.environ.get("HORON_ROOT") or os.getcwd())


ROOT = _find_root()


def _jev_mode() -> str:
    mode = os.environ.get("DSH_HORON_JEV_MODE", "").strip().lower()
    if mode in ("off", "remote"):
        return mode
    base = os.environ.get("HORON_JEV_BASE_URL", "").strip().lower()
    return "off" if base.startswith("off://") else "remote"


def _install_off_policy(core, adapter, hook_hits) -> None:
    """Jev off：不调用 Jev、不按正则单独激活带 Jev 题的传感器、不写 jev_check。"""
    jev_check = hook_hits.JEV_CHECK
    asked = {"count": 0}

    def off_ask_jev(_state, questions, timeout=20):  # noqa: ANN001 - 与上游签名一致
        asked["count"] += len(questions)
        # yes 概率 -1：合法阈值是 0..1，`p_yes >= threshold` 永不成立，上游不会点火。
        return {key: {"probabilities": {"yes": -1.0, "no": 1.0}} for key in questions}

    original_sense = core.sense

    def sense_off(db, event_type, text, tool_name=None):  # noqa: ANN001 - 与上游签名一致
        before = asked["count"]
        previous = db.__dict__.get("log_action")

        def log_action_without_jev_check(*, command, **kwargs):  # noqa: ANN001
            if command == jev_check:
                return None
            target = previous if previous is not None else type(db).log_action.__get__(db, type(db))
            return target(command=command, **kwargs)

        db.log_action = log_action_without_jev_check
        try:
            messages = original_sense(db, event_type, text, tool_name)
        finally:
            if previous is None:
                try:
                    del db.log_action
                except AttributeError:
                    pass
            else:
                db.log_action = previous
        skipped = asked["count"] - before
        if skipped > 0:
            print(f"{JEV_OFF_MARKER} {skipped}", file=sys.stderr, flush=True)
            messages = [*messages, JEV_OFF_MESSAGE]
        return messages

    core.ask_jev = off_ask_jev
    core.sense = sense_off
    # dsh 走 opencode 的 handle_plugin_event，它在模块加载时 `from ...core import sense` 绑定了旧引用。
    adapter.sense = sense_off


def _install_remote_observer(core) -> None:
    """Jev remote：语义照上游，只把失败原因打到 stderr（宿主记 degraded/lastError）。"""
    original = core.ask_jev

    def observed_ask_jev(state, questions, timeout=20):  # noqa: ANN001
        try:
            return original(state, questions, timeout)
        except Exception as error:  # noqa: BLE001 - 只观察再原样抛出
            print(f"{JEV_FAILED_MARKER} {error}", file=sys.stderr, flush=True)
            raise

    core.ask_jev = observed_ask_jev


def main() -> None:
    args = sys.argv[1:]
    gateway_py = ROOT / "backend" / "hook_gateway.py"
    if not gateway_py.is_file():
        # 测试夹具 / 非真实上游：原样转交 run_gateway.py。
        script = ROOT / "run_gateway.py"
        sys.argv = [str(script), *args]
        runpy.run_path(str(script), run_name="__main__")
        return

    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))

    import backend.harness.adapters.opencode as adapter  # noqa: E402
    import backend.harness.core as core  # noqa: E402
    import backend.hook_hits as hook_hits  # noqa: E402

    if _jev_mode() == "off":
        _install_off_policy(core, adapter, hook_hits)
    else:
        _install_remote_observer(core)

    sys.argv = [str(ROOT / "run_gateway.py"), *args]
    from backend.hook_gateway import main as gateway_main  # noqa: E402

    gateway_main()


if __name__ == "__main__":
    main()
