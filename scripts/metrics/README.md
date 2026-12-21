# 指标查询脚本 · 方案 A（analytics_events + 业务表）

用途：把 PRD v1.1 §2 的北极星指标 + 6 个指标 + 失败埋点固化为 SQL，T+7d 复盘直接跑，避免临期现写口径对不上埋点字段。依据 `docs/tasks/E02_T3_指标查询脚本_任务卡.md`、`docs/方案A口径勘误单_E-02.md` E-02-20/24（已签字生效）。

## 怎么用

1. 工具：`mcp__genie-baas__workbuddy_cloudservice_db_exec_sql`，`applicationId = wbapp_e8Y1cNYFIW2bMmazzX7PAl`，**mode = read**（只读，绝不写业务数据）。
2. 每个 SQL 里的 `/*START*/` 与 `/*END*/` 是两个 `timestamptz` 占位符，**执行前替换**为统计区间，例如：
   - T+7d 首读：`'2026-12-24T00:00:00+08:00'` 与 `'2026-12-31T00:00:00+08:00'`（左闭右开，按体验版发布日起 7 天）。
   - 统一区间：所有 8 个脚本用**同一对**起止值，否则分母分子对不上。
3. 单条语句一次执行；返回列名即本文件口径，读数记录格式见 `docs/指标读数说明.md`。

## 口径总表（与 PRD §2 逐条对齐）

| # | 指标 | 数据来源 | 分子 / 分母 | 目标（内测 4 周） |
|---|---|---|---|---|
| 01 | 聚餐创建数 | 业务表 `meals`（排除 deleted） | `meals` 在区间内新建数 | ≥15 场 |
| 02 | 场均加入成员数 | `analytics_events.meal_join` | `meal_join(result=ok)` 按 `mealId+userId` 去重数 ÷ 有加入的聚餐数 | 场均 ≥5 人 |
| 03 | 点单完成率 | `order_submit` ÷ `meal_join(ok)` | 提交 ≥1 单的成员数 ÷ 已加入成员数（均去重） | ≥80% |
| 04 | 采购清单使用率 | `shopping_generate/check/edit` | 发生过 check/edit 的聚餐数 ÷ 已生成清单的聚餐数 | ≥60% |
| 05 | 步骤查看次数 | `step_view` / `kitchen_open` | 区间内事件数（按人次） | 场均 ≥8 次 |
| 06 | 内测问题关闭率 | 内测问题表（非埋点） | 本脚本不覆盖，人工登记 | ≥90% |
| 07 | 失败埋点 | `*_fail` 事件 | 各失败事件按 `errCode` 分布 | 不设 KPI |
| 08 | 北极星：完成点单的聚餐数 | **业务表 `orders` + `meal_members`** | ≥3 名在册成员且 ≥1 条订单的聚餐数 | — |

## 关键实现约定（务必遵守）

- **统计区间**：一律 `created_at >= 起点 AND created_at < 终点`（左闭右开），事件表与业务表都按 `created_at`。
- **匿名事件不过滤**：`login_fail` 等在会话建立前发生，`user_id IS NULL`；查询**不得**因 `user_id` 为空而排除，否则门禁 G-09 查不到失败埋点。
- **props 取值**：公共属性 `mealId`/`role`/`result`/`errCode` 在 `props` JSONB 中，用 `props->>'mealId'` 等取；事件名正则见 D1 §2.10。
- **去重**：`meal_join` 按 `props->>'mealId' + user_id` 去重（匿名 join 事件 `user_id` 可能为空，按 mealId+user_id 组合，注：T+7d 复盘时 join 多发生在登录后，user_id 通常非空）；`order_submit` 因 upsert 会重复，按 `mealId+user_id` 去重。
- **北极星口径（已按用户决策固定）**：以**业务表**为准——`orders` 表存在 ≥1 条订单（`deleted_at` 口径：orders 无软删列，直接计数）；在册成员数取 `meal_members`（`removed_at IS NULL`）去重 ≥3；聚餐本身排除 `deleted_at IS NOT NULL`。不采用埋点口径（避免 upsert 计数漂移）。
- **目标值只作对照**，不设硬门槛（Q-03 默认，首版 4 周后回调）。

## 文件

`01_meal_create.sql` … `08_snapshot.sql`（见上表）。`08_snapshot.sql` 一次性输出全部指标的汇总行，供 T+7d 归档到项目档案。
