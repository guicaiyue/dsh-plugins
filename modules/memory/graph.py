#!/usr/bin/env python3
"""Print the full Horon concept graph as JSON for the dsh-horon cockpit graph page.

This mirrors `get_graph` from the pinned upstream `backend/web_api.py`: concepts become nodes
with circuit/degree metadata and tags, and links carry compose members (`directed` for CHAIN,
`or` for OR, `undirected` for AND), inhibition edges, and each node's two strongest reading
associations. It only reads the database; no Horon HTTP service is involved.

Usage:
    HORON_DB=/path/to/horon.db python graph.py [--session SESSION]

Output (stdout, JSON only):
    {
      "nodes": [{id, name, role, is_active, lifespan, activation_type, when_to_read,
                 degree, tags, byte_size}],
      "links": [{source, target, relation_id, status, kind}],
      "stats": {nodes, links, plain, sensors, logic, guards, tags, lit}
    }

`stats.tags` counts distinct tags attached to concepts and `stats.lit` counts nodes active in
the requested session. Errors go to stderr with a non-zero exit code.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from collections import Counter


DEFAULT_SESSION = "devonly"
MAX_SESSION_CHARS = 200


def fail(message: str, code: int = 1) -> int:
    print(f"graph.py: {message}", file=sys.stderr)
    return code


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="graph.py",
        description="Print the Horon concept graph (nodes, links, stats) as JSON.",
    )
    parser.add_argument(
        "--session",
        default=DEFAULT_SESSION,
        help=f"session id used to evaluate activation state (default: {DEFAULT_SESSION})",
    )
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    session_id = (args.session or "").strip() or DEFAULT_SESSION
    if len(session_id) > MAX_SESSION_CHARS or any(ch in session_id for ch in "\r\n\t\x00"):
        return fail(f"invalid session id (max {MAX_SESSION_CHARS} characters, no control characters)", 2)

    db_path = (os.environ.get("HORON_DB") or "").strip()
    if not db_path:
        return fail("HORON_DB is not set; point it at an existing Horon database", 2)
    if not os.path.isfile(db_path) or os.path.getsize(db_path) == 0:
        return fail(f"Horon database not found or empty: {db_path}", 2)

    # `index.js` runs this script with cwd = Horon runtime root and PYTHONPATH containing it.
    # Fall back to the same root from HORON_ROOT / cwd so direct runs work as well.
    candidates = [os.environ.get("HORON_ROOT"), os.getcwd()]
    for root in candidates:
        if root and os.path.isdir(os.path.join(root, "backend")) and root not in sys.path:
            sys.path.insert(0, root)

    try:
        from backend.db import HoronDB
        from backend.evaluator import load_active_states
    except Exception as error:  # missing source or dependencies
        return fail(f"cannot import Horon backend: {error}", 2)

    try:
        db = HoronDB(db_path=db_path, session_id=session_id, plugins_enabled=True)
    except FileNotFoundError as error:
        return fail(str(error), 2)
    except Exception as error:
        return fail(f"cannot open Horon database {db_path}: {error}", 2)

    try:
        concepts = db.get_all_concepts()
        states = load_active_states(db.conn, db.session_id)

        degree: Counter[int] = Counter()
        links: list[dict] = []

        # 1. compose / chain relations (CHAIN, AND, OR)
        rows = db.conn.execute(
            "SELECT c.id AS parent_id, c.name, c.activation_type, cm.member_concept_id, cm.order_index "
            "FROM compose_members cm "
            "JOIN concepts c ON cm.parent_concept_id = c.id "
            "ORDER BY cm.parent_concept_id, cm.order_index"
        ).fetchall()

        for r in rows:
            pid = r["parent_id"]
            mid = r["member_concept_id"]
            atype = r["activation_type"]
            status = "active" if states.get(pid) else "inactive"

            if atype == "CHAIN":
                kind = "directed"
            elif atype == "OR":
                kind = "or"
            else:
                kind = "undirected"

            links.append({
                "source": mid,
                "target": pid,
                "relation_id": pid,
                "status": status,
                "kind": kind,
            })
            degree[mid] += 1
            degree[pid] += 1

        # 2. inhibition edges
        inh_rows = db.conn.execute(
            "SELECT target_concept_id, inhibitor_concept_id FROM inhibitions"
        ).fetchall()
        for r in inh_rows:
            src = r["inhibitor_concept_id"]
            tgt = r["target_concept_id"]
            links.append({
                "source": src,
                "target": tgt,
                "relation_id": tgt,
                "status": "inhibition",
                "kind": "inhibition",
            })
            degree[src] += 1
            degree[tgt] += 1

        # 3. each node's two strongest reading associations; skip pairs already linked above
        reading_rows = db.conn.execute(
            "SELECT from_concept_id, to_concept_id FROM ("
            "SELECT ct.from_concept_id, ct.to_concept_id, "
            "ROW_NUMBER() OVER (PARTITION BY ct.from_concept_id "
            "ORDER BY ct.weight DESC, ct.to_concept_id) AS rank "
            "FROM concept_transitions ct "
            "JOIN concepts a ON a.id = ct.from_concept_id "
            "JOIN concepts b ON b.id = ct.to_concept_id "
            "WHERE ct.from_concept_id != ct.to_concept_id AND ct.weight > 0"
            ") WHERE rank <= 2"
        ).fetchall()
        connected = {tuple(sorted((link["source"], link["target"]))) for link in links}
        for row in reading_rows:
            source, target = row["from_concept_id"], row["to_concept_id"]
            pair = tuple(sorted((source, target)))
            if pair in connected:
                continue
            connected.add(pair)
            links.append({
                "source": source,
                "target": target,
                "relation_id": source,
                "status": None,
                "kind": "association",
            })
            # Reading paths do not contribute to degree; degree reflects circuit wiring only.

        # 4. concept tags
        tag_rows = db.conn.execute(
            "SELECT concept_id, tag FROM concept_tags ORDER BY concept_id, tag"
        ).fetchall()
        tags_by_cid: dict[int, list[str]] = {}
        for r in tag_rows:
            tags_by_cid.setdefault(r["concept_id"], []).append(r["tag"])

        nodes = []
        role_counts = {"plain": 0, "sensor": 0, "logic": 0, "guard": 0}
        lit = 0
        for c in concepts:
            cid = c.id
            active = bool(states.get(cid, 0))
            if active:
                lit += 1
            role = c.role or "plain"
            if role in role_counts:
                role_counts[role] += 1
            nodes.append({
                "id": cid,
                "name": c.name,
                "role": c.role,
                "is_active": 1 if active else 0,
                "lifespan": c.lifespan,
                "activation_type": c.activation_type,
                "when_to_read": c.when_to_read,
                "degree": degree.get(cid, 0),
                "tags": tags_by_cid.get(cid, []),
                "byte_size": c.byte_size,
            })

        stats = {
            "nodes": len(nodes),
            "links": len(links),
            "plain": role_counts["plain"],
            "sensors": role_counts["sensor"],
            "logic": role_counts["logic"],
            "guards": role_counts["guard"],
            "tags": len({tag for tags in tags_by_cid.values() for tag in tags}),
            "lit": lit,
        }

        # stdout must contain JSON only: no logs from this script, and any backend warnings are
        # kept out of the payload.
        sys.stdout.write(json.dumps({"nodes": nodes, "links": links, "stats": stats}, ensure_ascii=False))
        sys.stdout.write("\n")
        return 0
    except Exception as error:
        return fail(f"failed to build graph: {error}", 1)
    finally:
        try:
            db.close()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
