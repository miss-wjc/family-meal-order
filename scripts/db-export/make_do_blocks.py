#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""Wrap classified SQL statements into DO blocks for db_exec_sql.

Reads schema_buckets.json. For each requested bucket, emits one or more DO blocks,
each wrapping N statements as `EXECUTE $q$ <stmt> $q$;` inside `DO $do$ BEGIN ... END $do$;`.
Prints base64 of each block (one per line with a label) so the agent can pass via sqlBase64.

Usage: python make_do_blocks.py tables misc constraints indexes  --max-bytes 14000
"""
import base64
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUCKETS = ROOT / "db" / "export" / "schema_buckets.json"


def wrap(statements):
    parts = ["DO $do$ BEGIN"]
    for s in statements:
        s = s.strip().rstrip(";")
        parts.append(f"EXECUTE $q$ {s} $q$;")
    parts.append("END $do$;")
    return "\n".join(parts)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    max_bytes = 14000
    for i, a in enumerate(sys.argv[1:]):
        if a == "--max-bytes" and i + 1 < len(sys.argv):
            max_bytes = int(sys.argv[i + 2])
    data = json.loads(BUCKETS.read_text(encoding="utf-8"))
    for bucket in args:
        stmts = data.get(bucket, [])
        if not stmts:
            continue
        # greedy pack by byte size
        batches = []
        cur = []
        cur_size = 0
        for s in stmts:
            sz = len(s.encode("utf-8")) + 40
            if cur and cur_size + sz > max_bytes:
                batches.append(cur)
                cur = []
                cur_size = 0
            cur.append(s)
            cur_size += sz
        if cur:
            batches.append(cur)
        for bi, batch in enumerate(batches):
            block = wrap(batch)
            b64 = base64.b64encode(block.encode("utf-8")).decode("ascii")
            print(f"=== {bucket} batch {bi + 1}/{len(batches)} ({len(batch)} stmts, {len(block)} chars) ===")
            print(b64)
            print()


if __name__ == "__main__":
    main()
