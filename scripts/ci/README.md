# CI 接入评估 · 方案 A（2026-12-21）

依据 E02-T2 任务卡与 E-02-21（已签字生效）。结论：**本轮不接入 CI**，理由与替代方式如下，不伪造 UI 自动化。

## 环境实测（2026-12-21）

| 能力 | 实测 | 结论 |
|---|---|---|
| 本机 `psql` | `command -v psql` → 无 | SQL 事务测试只能走 MCP `db_exec_sql`（`migrate` 角色 DO 块），无本地 psql 直连 |
| CI runner 上微信开发者工具 | 本机 `D:/微信web开发者工具/wechatide.cmd` 存在；CI runner 通常无 GUI/开发者工具 | UI 冒烟无法进 CI；强行做会伪造通过 |
| Node / npm | v22.23.4 / 10.9.9 | 单测与静态检查可进 CI |
| 现有 CI 配置 | 无 `.github/workflows` | 无构建即跑基础 |

## 可自动化边界（若将来接 CI）

| 层 | 能否进 CI | 方式 |
|---|---|---|
| 规则层单测 | ✅ | `bash scripts/run-unit-tests.sh`（exit 0 + 93/82/0/11） |
| JS 静态检查 | ✅ | `node --check` 遍历 `miniprogram/**/*.js` |
| SQL 事务测试 | ⚠️ 条件 | 需 MCP 凭据或等效 DB 直连；当前无 psql，CI 无凭据时不跑，标"人工执行"；有凭据时按 `scripts/smoke.md` 底层 SQL 顺序逐条贴 PASS |
| UI 9 步冒烟 | ❌ | 依赖微信开发者工具 + 登录态 + 模拟器锁，CI runner 不具备；标"人工执行"，主控本地跑并贴截图 |
| 真机 / 跨账号 / 官方检测 | ❌ | 外部依赖（E02-T5/T6），人工 |

## 替代方式（本轮采用）

1. 单测一键：`bash scripts/run-unit-tests.sh`，本地与将来 CI 同源。
2. SQL 冒烟：按 `scripts/smoke.md` 底层 SQL 顺序，用 `db_exec_sql` 逐条跑并贴 PASS 原文。
3. UI 冒烟：按 `scripts/smoke.md` 9 步，本地模拟器抢锁执行并贴截图/console。
4. 回归集：`scripts/regression.md` + `docs/回归集清单.md`（门禁 G-12 引用）。

## 将来接 CI 的最小配置（备而不用）

若环境具备 Node 且引入 DB 凭据，可加 `.github/workflows/ci.yml`：

```yaml
name: ci
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '22' }
      - run: bash scripts/run-unit-tests.sh
      - run: find miniprogram -name '*.js' -exec node --check {} \;
      # SQL 测试与 UI 冒烟标人工，不在此伪造
```

> 注意：Windows 下写 `.bat`/`.yaml` 一律用纯英文 ASCII，不写中文注释（工程铁律）；中文说明放本 .md。

## 边界

- 不把手工步骤包装成"自动化通过"；UI 自动化限制如实记录。
- 不改测试方案正文（勘误走 E-02）；门禁 G-12 引用 `docs/回归集清单.md`。
