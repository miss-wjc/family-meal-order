# S4 前置 · 数据层补齐任务卡（做过次数只读 RPC）

| 项 | 内容 |
|---|---|
| 编号 | S4-PRE（来自《外卖式点单UI规划 v1.0》§10.1 / §10.2 / §7-1、§7-3） |
| 角色 | 数据层 AI：唯一数据库写者 |
| 工作区 | `P:/Program Files/2026-12-20-21-05-10`（方案 A：WorkBuddy 云服务托管 PostgreSQL） |
| 时点 | **可与 S3 并行**；不阻塞 S4/S5 页面开发，页面按 §10 降级路径先做占位 |
| 唯一可写 | `db/**`（新增迁移与测试文件）；云数据库 DDL/DML 仅限本卡相关对象 |
| 绝对禁止 | 改任何业务表结构、RLS、S1 既有 34 函数与 S2 的 5 个函数签名；改 `miniprogram/**`、`docs/**` 冻结文档、`package.json`；git 写操作 |

## 背景与问题

用户定稿：菜品卡第二行显示 `标准 N 份 · 做过 K 次`、采购清单按配料类别分组。核查发现：
- `dishes`（17 列）与 `meal_dishes.snapshot` 均无"做过次数"字段，项目也无"标记做完"动作，无法靠埋点累加。
- `ingredients` 元素经 `s2_03_save_dish.sql` 归一只保留 `name/amount/unit`，无类别字段。

本卡在不破坏 S2 冻结契约的前提下补齐"做过次数"的只读来源，并约定配料类别词典的归属（本卡只定约定，词典实现归 S5 UI 卡）。

## 开工必读（按顺序）

1. `docs/外卖式点单UI规划_v1.0.md` §10.1 / §10.2 / §7 / §5 第 9 条
2. `docs/D1_数据层与权限映射.md` §2.7（meal_dishes 快照契约）、§2.8（orders）、§3（授权模型）、§6.1（SQL 事务测试写法）
3. `docs/多AI并行开发_任务分工_v1.0.md` §二第 5 条（DB 红线）、§七 S4 行（预留 RPC）
4. `db/migrations/s2_03_save_dish.sql`（确认 ingredients 归一后的三键结构，不得改动）

## 建议实现路径

- **新增只读 RPC** `get_dish_cook_counts(p_dish_ids jsonb) returns jsonb`：
  - `SECURITY DEFINER`，`SET search_path = public`，内部 `is_family_member(family_id)` 校验（复用既有判定，不新造权限逻辑）。
  - 定义："同一家庭内，该 dish 在 `status IN ('closed','archived')` 且 `deleted_at IS NULL` 的聚餐的 `meal_dishes` 中 `enabled=true` 出现的次数"——用菜单快照出现近似"做过"，不依赖 orders（订单可能删行但菜已做）。
  - 返回 `jsonb` 对象 `{ "<dish_id>": <count>, ... }`；入参 dish_ids 数组，上限 100，空数组返回 `{}`。
  - **`authenticated` 仅 EXECUTE**；不新增表、不改列、不改 RLS、不改任何既有函数签名。函数计数纳入主控函数总数台账，由主控复核。
  - 批量查询避免 N+1：一条 SQL 按 dish_id 分组聚合。
- **配料类别词典（仅约定，不落库）**：本卡确认"不新增 category 列、不改 save_dish、不回填历史菜品"；类别映射词典由 S5 采购 UI 卡以**前端常量**实现（肉禽蛋/水产/蔬菜/豆制品/调味/粮油/其他 + 关键词表）。本卡无需产出词典代码。
- **性能**：先复用现有 `meals_family_meal_time_idx (family_id, meal_time DESC) WHERE deleted_at IS NULL`；SQL 事务测试里用 `EXPLAIN` 观察，若历史聚餐量大导致全表扫描，回报主控评估是否加 `(family_id, status)` 部分索引，不自行加。

## 交付物（落到 `db/`）

```text
db/
├─ migrations/
│  ├─ s4_pre_get_dish_cook_counts.sql   # 一条 CREATE OR REPLACE FUNCTION + REVOKE/GRANT EXECUTE
│  └─ s4_pre_cook_counts_acl.sql        # 一条 DO 块：ACL 收口（authenticated EXECUTE，anon 无）
└─ tests/
   └─ s4_pre_cook_counts_test.sql       # 一条 DO 块，结尾 RAISE EXCEPTION 'S4_PRE_COOK_COUNTS_PASS'
```

每个迁移文件是一条可在 `migrate` 模式直接执行的语句；测试文件结尾 `RAISE EXCEPTION` 触发回滚，库净增 0 行。

## SQL 测试要求（事务回滚，库净增 0）

- 同一家庭：建 2 场 closed/archived 聚餐（用测试家庭，不碰演示家庭 #11），A 菜出现 2 次、B 菜 1 次 → 返回 `{"A":2,"B":1}`。
- open 状态的聚餐里出现的菜**不计入**（断言 count 不含 open）。
- `enabled=false` 的 meal_dish 不计入。
- 跨家庭隔离：另一家庭的成员调用只拿到本家庭数据；非家庭成员调用返回 `FAMILY_MISMATCH` 或 `{}`（按 D1 既有口径，回报说明选哪种）。
- 入参空数组 → `{}`；入参 >100 → 可读错误（如 `INVALID_DISH_IDS`）。
- ACL：`authenticated` 可执行；`anon` 无 EXECUTE；客户端无任何业务表写权限（回归 TC-SEC-004）。
- **回归**：S1 的 34 + S2 的 5 个既有函数仍可正常调用，签名未变。

## 验收标准

- [ ] RPC 可判定 §10.1 的"做过 K 次"口径，批量返回无 N+1
- [ ] 不改表结构 / RLS / 既有函数签名；函数总数台账已回报主控
- [ ] SQL 测试结尾 `RAISE EXCEPTION` 回滚，库净增 0 行
- [ ] 跨家庭隔离与 ACL 符合 D1 §3

## 回报模板（粘贴后填写）

```text
【S4_PRE 回报】
新增函数：名称 / 签名 / 返回结构 / ACL
函数总数：改前 N → 改后 M（主控复核）
口径实现：closed/archived + enabled + deleted_at 的过滤位置
SQL 测试：结尾标记 / 通过项 / 跨家庭与 ACL 断言
性能：EXPLAIN 结果摘要；是否建议加索引（建议则写明，不自行加）
配料类别约定：确认不改 save_dish / 不加列 / 词典归 S5
未决/移交主控：______
```

## 边界

- 只补齐"做过次数"只读来源与类别约定，**不实现 UI、不写词典代码、不改采购折算规则**。
- 与 PRD v1.1 / 项目档案 / D1 数据层文档冲突时，以后三者为准。
