#!/usr/bin/env bash
# 一键跑规则层/纯函数单测（方案 A：无云函数本地调试，单测均为 node --test）
# 基线（2026-12-21）：93 tests / 82 pass / 0 fail / 11 todo
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

echo "=== unit tests: $(date '+%Y-%m-%d %H:%M:%S') ==="
node --test tests/unit/*.test.js
STATUS=$?
echo "=== exit status: $STATUS ==="
exit $STATUS
