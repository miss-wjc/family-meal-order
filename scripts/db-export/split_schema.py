#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""Split pg_restore plain SQL into statements, classify them, emit JSON buckets.

Handles $$ ... $$ function bodies correctly (semicolons inside are not boundaries).
Strips psql meta-commands (\restrict / \unrestrict) and leading SET/SELECT set_config
session statements (db_exec_sql is a fresh session each call, these are not needed).

Output: db/export/schema_buckets.json with keys in dependency order:
  tables, sequences, constraints, indexes, functions, policies, rls_enable, comments
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "db" / "export" / "schema_clean.sql"
OUT = ROOT / "db" / "export" / "schema_buckets.json"


def split_statements(sql: str):
    """Yield statements, respecting $$ ... $$ dollar-quoted bodies."""
    stmts = []
    buf = []
    i = 0
    n = len(sql)
    in_dollar = False
    dollar_tag = "$$"
    line_comment = False
    block_comment = False
    while i < n:
        c = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""
        if line_comment:
            buf.append(c)
            if c == "\n":
                line_comment = False
            i += 1
            continue
        if block_comment:
            buf.append(c)
            if c == "*" and nxt == "/":
                buf.append(nxt)
                i += 2
                block_comment = False
                continue
            i += 1
            continue
        # start comments
        if c == "-" and nxt == "-":
            line_comment = True
            buf.append(c)
            i += 1
            continue
        if c == "/" and nxt == "*":
            block_comment = True
            buf.append(c)
            i += 1
            continue
        # dollar-quote detection: $$ or $tag$
        if c == "$":
            m = re.match(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$", sql[i:])
            if m:
                tag = m.group(0)
                if not in_dollar:
                    in_dollar = True
                    dollar_tag = tag
                    buf.extend(list(tag))
                    i += len(tag)
                    continue
                elif tag == dollar_tag:
                    in_dollar = False
                    buf.extend(list(tag))
                    i += len(tag)
                    continue
        buf.append(c)
        if c == ";" and not in_dollar:
            s = "".join(buf).strip()
            if s:
                stmts.append(s)
            buf = []
        i += 1
    tail = "".join(buf).strip()
    if tail:
        stmts.append(tail)
    return stmts


def classify(stmt: str):
    s = stmt.strip()
    # strip leading comments
    while s.startswith("--"):
        nl = s.find("\n")
        if nl == -1:
            return None, None
        s = s[nl + 1:].strip()
    up = s.upper()
    if up.startswith("\\"):
        return None, None
    if up.startswith("SET ") or up.startswith("SELECT PG_CATALOG.SET_CONFIG"):
        return None, None
    if up.startswith("CREATE TABLE"):
        return "tables", s
    if up.startswith("CREATE SEQUENCE"):
        return "sequences", s
    if up.startswith("SELECT PG_CATALOG.SETVAL") or up.startswith("SELECT SETVAL"):
        return "sequences", s
    if up.startswith("ALTER TABLE") and " ADD CONSTRAINT " in up:
        return "constraints", s
    if up.startswith("CREATE INDEX") or up.startswith("CREATE UNIQUE INDEX"):
        return "indexes", s
    if up.startswith("CREATE FUNCTION") or up.startswith("CREATE OR REPLACE FUNCTION"):
        return "functions", s
    if up.startswith("CREATE POLICY"):
        return "policies", s
    if up.startswith("ALTER TABLE") and "ENABLE ROW LEVEL SECURITY" in up:
        return "rls_enable", s
    if up.startswith("COMMENT ON"):
        return "comments", s
    if up.startswith("ALTER TABLE") and " OWNER TO " in up:
        return None, None
    # anything else (grants, force rls, etc.) - keep as misc
    return "misc", s


def main():
    sql = SRC.read_text(encoding="utf-8")
    statements = split_statements(sql)
    buckets = {
        "tables": [], "sequences": [], "constraints": [], "indexes": [],
        "functions": [], "policies": [], "rls_enable": [], "comments": [], "misc": [],
    }
    for st in statements:
        bucket, cleaned = classify(st)
        if bucket and cleaned:
            buckets[bucket].append(cleaned)
    OUT.write_text(json.dumps(buckets, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Statement counts:")
    for k, v in buckets.items():
        print(f"  {k:12s}: {len(v)}")
    print(f"\nWrote {OUT}")


if __name__ == "__main__":
    main()
