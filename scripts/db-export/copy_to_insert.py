#!/usr/bin/env python3
"""Convert PostgreSQL pg_dump text-format COPY sections into executable INSERT statements.

Usage:
  python scripts/db-export/copy_to_insert.py \
      --input db/export/public_schema.sql \
      --output db/export/data_inserts.sql

Notes:
  - Handles tab-separated COPY text format: \\N (null), \\t \\n \\r \\b \\f \\v, \\\\ escapes.
  - Uses OVERRIDING SYSTEM VALUE so exported IDs can be restored into
    GENERATED ALWAYS AS IDENTITY columns.
  - Emits setval() statements to advance identity sequences after data load.
"""
import argparse
import json
import re
import sys
from pathlib import Path

ESCAPE_MAP = {
    "b": "\b",
    "f": "\f",
    "n": "\n",
    "r": "\r",
    "t": "\t",
    "v": "\v",
    "\\": "\\",
}


def unescape_copy(value: str) -> str:
    """Decode one COPY text-format field."""
    out = []
    i = 0
    while i < len(value):
        ch = value[i]
        if ch != "\\":
            out.append(ch)
            i += 1
            continue
        i += 1
        if i >= len(value):
            out.append("\\")
            break
        nxt = value[i]
        if nxt in ESCAPE_MAP:
            out.append(ESCAPE_MAP[nxt])
            i += 1
        elif nxt.isdigit() or nxt in "xX":
            # octal / hex byte sequence
            j = i
            if nxt in "xX":
                j += 1
                while j < len(value) and value[j] in "0123456789abcdefABCDEF":
                    j += 1
                digits = value[i + 1 : j]
                base = 16
            else:
                while j < len(value) and j < i + 3 and value[j] in "01234567":
                    j += 1
                digits = value[i:j]
                base = 8
            try:
                out.append(chr(int(digits, base)))
            except ValueError:
                out.append(nxt)
            i = j
        else:
            # COPY: backslash followed by any other character denotes that character
            out.append(nxt)
            i += 1
    return "".join(out)


def sql_literal(raw: str, is_null: bool, cast: str | None) -> str:
    if is_null:
        return "NULL" + (f"::{cast}" if cast else "")
    escaped = raw.replace("'", "''")
    lit = "'" + escaped + "'"
    return lit + (f"::{cast}" if cast else "")


def parse(input_text: str):
    """Return list of {table, columns, rows} from COPY sections."""
    lines = input_text.splitlines()
    sections = []
    i = 0
    header_re = re.compile(
        r"^COPY\s+(?:(?P<schema>[A-Za-z_][\w]*)\.)?(?P<table>[A-Za-z_][\w]*)"
        r"\s*\((?P<cols>[^)]*)\)\s+FROM\s+stdin\s*;$",
        re.IGNORECASE,
    )
    while i < len(lines):
        m = header_re.match(lines[i].strip())
        if not m:
            i += 1
            continue
        schema = m.group("schema") or "public"
        table = m.group("table")
        cols = [c.strip() for c in m.group("cols").split(",")]
        i += 1
        rows = []
        while i < len(lines) and lines[i].strip() != "\\.":
            rows.append(lines[i].split("\t"))
            i += 1
        i += 1
        sections.append({"schema": schema, "table": table, "columns": cols, "rows": rows})
    return sections


def generate(sections):
    """Emit one multi-row INSERT per table, plus a setval() for identity PKs."""
    stmts = []
    for sec in sections:
        table = f"{sec['schema']}.{sec['table']}"
        cols = sec["columns"]
        col_list = ", ".join(f'"{c}"' for c in cols)
        value_rows = []
        parsed_ids = []
        for fields in sec["rows"]:
            if len(fields) != len(cols):
                raise ValueError(
                    f"{table}: expected {len(cols)} fields, got {len(fields)}: {fields!r}"
                )
            vals = []
            for raw in fields:
                is_null = raw == r"\N"
                vals.append(sql_literal("" if is_null else unescape_copy(raw), is_null, None))
            value_rows.append(f"  ({', '.join(vals)})")
            if "id" in cols:
                raw_id = fields[cols.index("id")]
                if raw_id != r"\N":
                    try:
                        parsed_ids.append(int(unescape_copy(raw_id)))
                    except ValueError:
                        pass
        if not value_rows:
            continue
        # OVERRIDING SYSTEM VALUE is only valid/needed for GENERATED ALWAYS identity ids
        override = " OVERRIDING SYSTEM VALUE" if parsed_ids else ""
        stmts.append(
            f"INSERT INTO {table} ({col_list}){override}\nVALUES\n"
            + ",\n".join(value_rows)
            + ";"
        )
        if parsed_ids:
            stmts.append(
                "SELECT setval(pg_get_serial_sequence("
                f"'{table}', 'id'), {max(parsed_ids)}, true);"
            )
    return stmts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--json", dest="json_out")
    args = ap.parse_args()

    sections = parse(Path(args.input).read_text(encoding="utf-8"))
    stmts = generate(sections)
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n\n".join(stmts) + "\n", encoding="utf-8")
    if args.json_out:
        Path(args.json_out).write_text(
            json.dumps(
                [
                    {
                        "table": f"{s['schema']}.{s['table']}",
                        "columns": s["columns"],
                        "rowCount": len(s["rows"]),
                    }
                    for s in sections
                ],
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    total = sum(len(s["rows"]) for s in sections)
    print(f"wrote {len(stmts)} statements / {total} rows to {out}")


if __name__ == "__main__":
    sys.exit(main())
