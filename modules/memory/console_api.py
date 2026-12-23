#!/usr/bin/env python3
"""JSON API for the bundled Horon console page served at /dsh-horon/.

The console page is the original upstream Horon web UI (web/dist). This script answers its
relative `api/...` requests from the local runtime database by calling the pinned upstream
`backend/web_api.py` endpoint functions, so the page behaves as it did on the Horon service
without running one.

Usage:
    HORON_DB=/path/to/horon.db python console_api.py <command> [args...]

    sessions
    graph [session]
    search <q>
    concept <id> [session]
    neighborhood <id> [session]
    reviews
    approve <id>
    rollback <id>
    audit

Output (stdout, JSON only):
    {"status": <http status>, "body": <JSON response body>}
A response object is printed for every request-level outcome (including 404/400/500), so the
plugin can forward it as-is. Exit code 0 means a response was printed; 2 is a usage error.
"""
from __future__ import annotations

import json
import os
import sys


def emit(status: int, body) -> int:
    json.dump({"status": status, "body": body}, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")
    return 0


def usage(message: str) -> int:
    print(f"console_api.py: {message}", file=sys.stderr)
    return 2


def main(argv: list[str]) -> int:
    if not argv:
        return usage("missing command")
    command, rest = argv[0], argv[1:]
    if command not in {
        "sessions", "graph", "search", "concept", "neighborhood",
        "reviews", "approve", "rollback", "audit",
    }:
        return usage(f"unknown command: {command}")

    db_path = (os.environ.get("HORON_DB") or "").strip()
    if not db_path:
        return usage("HORON_DB is not set")
    if not os.path.isfile(db_path) or os.path.getsize(db_path) == 0:
        return emit(404, {"detail": "记忆库文件不存在。"})

    # `index.js` runs this script with cwd = Horon runtime root and PYTHONPATH containing it.
    for root in (os.environ.get("HORON_ROOT"), os.getcwd()):
        if root and os.path.isdir(os.path.join(root, "backend")) and root not in sys.path:
            sys.path.insert(0, root)

    try:
        try:
            from fastapi import HTTPException
        except Exception:  # the runtime venv ships fastapi; keep the import optional for bare hosts
            class HTTPException(Exception):  # type: ignore[no-redef]
                def __init__(self, status_code: int = 500, detail=None):
                    self.status_code = status_code
                    self.detail = detail
                    super().__init__(str(detail))

        from backend import web_api
        from backend._db_common import OFFLINE_DEV_SESSION_ID
        from backend.db import HoronDB
    except Exception as error:  # missing source or dependencies
        return usage(f"cannot import Horon backend: {error}")

    def arg(index: int, default: str = "") -> str:
        return rest[index] if len(rest) > index else default

    session = arg(1, OFFLINE_DEV_SESSION_ID) or OFFLINE_DEV_SESSION_ID
    if command in {"search", "concept", "neighborhood"} and not arg(0):
        return usage("missing argument")
    if command in {"approve", "rollback"} and not arg(0):
        return usage("missing concept id")

    try:
        db = HoronDB(db_path=db_path, session_id=session, plugins_enabled=True)
    except Exception as error:
        return emit(500, {"detail": f"cannot open Horon database: {error}"})

    try:
        if command == "sessions":
            body = web_api.get_sessions(db)
        elif command == "graph":
            body = web_api.get_graph(db)
        elif command == "search":
            body = web_api.search_concepts(q=arg(0), db=db)
        elif command == "concept":
            body = web_api.get_concept(int(arg(0)), db)
        elif command == "neighborhood":
            body = web_api.get_neighborhood(int(arg(0)), db)
        elif command == "reviews":
            body = web_api.get_reviews(db)
        elif command == "approve":
            body = web_api.approve_review(int(arg(0)), db)
        elif command == "rollback":
            body = web_api.rollback_review(int(arg(0)), db)
        elif command == "audit":
            body = web_api.audit_database(db)
        else:  # pragma: no cover - guarded above
            return usage(f"unknown command: {command}")
    except HTTPException as exc:
        return emit(exc.status_code, {"detail": exc.detail})
    except ValueError as exc:
        return emit(404, {"detail": str(exc)})
    except Exception as exc:
        return emit(500, {"detail": str(exc)})
    finally:
        try:
            db.close()
        except Exception:
            pass

    return emit(200, body)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
