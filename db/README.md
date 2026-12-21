# S2 菜品库与步骤 · 数据层（`db/`）

> 接口唯一依据：`docs/S2_菜品库与步骤_接口契约_v1.0.md`（文件名不变，内部 **v1.1**：`p_image_url` 仅接受云存储对象 path）。
> 本目录只包含 S2 的 **5 个 RPC 函数迁移**、**函数级 ACL** 与 **4 组 SQL 事务级测试**；不改表结构 `public.dishes`、不改 RLS、不改 S1 既有 34 个函数（`public` 函数总数 34 → **39**）。

## 目录结构

```text
db/
├─ README.md                          # 本文件：应用顺序、测试方法、回滚/清理、函数与测试清单
├─ migrations/
│  ├─ s2_01_list_dishes.sql           # 单条 CREATE OR REPLACE FUNCTION public.list_dishes
│  ├─ s2_02_get_dish_detail.sql       # 单条 CREATE OR REPLACE FUNCTION public.get_dish_detail
│  ├─ s2_03_save_dish.sql             # 单条 CREATE OR REPLACE FUNCTION public.save_dish
│  ├─ s2_04_save_dish_steps.sql       # 单条 CREATE OR REPLACE FUNCTION public.save_dish_steps
│  ├─ s2_05_delete_dish.sql           # 单条 CREATE OR REPLACE FUNCTION public.delete_dish
│  └─ s2_06_acl.sql                   # 单条 DO 块：5 个签名 REVOKE PUBLIC/anon + GRANT authenticated
└─ tests/
   ├─ s2_core_test.sql                # S2_CORE_PASS      核心链路
   ├─ s2_validate_test.sql            # S2_VALIDATE_PASS  校验与边界
   ├─ s2_perm_test.sql                # S2_PERM_PASS      权限 / 跨家庭 / 软删可见性 / 移除成员
   └─ s2_limit_test.sql               # S2_LIMIT_PASS     单家庭在册菜品 ≤200 上限
```

## 应用顺序（云数据库，`migrate` 模式）

- 工具：`mcp__genie-baas__workbuddy_cloudservice_db_exec_sql`；`applicationId = wbapp_e8Y1cNYFIW2bMmazzX7PAl`；**单次调用只支持一条语句**（每个迁移/测试文件本身即一条语句，整文件作为 `sql` 传入即可；如遇转义问题可用 `sqlBase64`）。
- `mode` 语义：`read` 只读查询、`migrate` 管理员执行迁移/DO 块（绕过 RLS，测试块依赖该角色预置临时用户/家庭）。

严格按以下顺序执行：

1. 依次执行 5 个函数迁移（每个文件一条 `CREATE OR REPLACE FUNCTION`）：
   1. `db/migrations/s2_01_list_dishes.sql`
   2. `db/migrations/s2_02_get_dish_detail.sql`
   3. `db/migrations/s2_03_save_dish.sql`
   4. `db/migrations/s2_04_save_dish_steps.sql`
   5. `db/migrations/s2_05_delete_dish.sql`
2. 执行一次 `NOTIFY pgrst, 'reload schema';`（**单独一次调用**，不要与其他语句合并）。
3. 执行 ACL 迁移（一条 `DO $$ ... END $$;`）：
   `db/migrations/s2_06_acl.sql` —— 对 5 个完整签名 `REVOKE ALL ... FROM PUBLIC, anon;` 后 `GRANT EXECUTE ... TO authenticated;`。
4. 再执行一次 `NOTIFY pgrst, 'reload schema';`（**单独一次调用**）。
5. 只读核对（见下文「核对 SQL」）：函数总数 39、5 个函数属性与 ACL、`dishes` 表/RLS 未改动。

> 顺序原因：先有函数再 NOTIFY 刷新 PostgREST 函数缓存；ACL 在函数存在后执行并再次 NOTIFY，使权限变更立即生效。

### 回滚说明

- **正常情况无需回滚**：5 个函数为新增（`CREATE OR REPLACE` 仅覆盖同名同签名），不触碰已有对象与数据。
- 如需下线 S2 函数（会同时移除其 ACL），在 `migrate` 模式逐条执行（每条一次调用）：
  ```sql
  DROP FUNCTION IF EXISTS public.delete_dish(bigint);
  DROP FUNCTION IF EXISTS public.save_dish_steps(bigint, integer, jsonb);
  DROP FUNCTION IF EXISTS public.save_dish(bigint, bigint, text, text, jsonb, jsonb, jsonb, integer, text, text, integer, text);
  DROP FUNCTION IF EXISTS public.get_dish_detail(bigint);
  DROP FUNCTION IF EXISTS public.list_dishes(bigint, text, text, integer);
  ```
  之后执行一次 `NOTIFY pgrst, 'reload schema';`。**不要**通过删表/删数据回滚；本目录不新增、不修改表结构与 RLS。

## 测试方法（4 组 SQL 事务级测试）

- 每个 `db/tests/*.sql` 都是一条完整的 `DO $$ ... END $$;`：
  - 块内以管理员身份插入**临时用户**（`wx:s2-core-owner`、`wx:s2-core-member`、`wx:s2-val-owner`、`wx:s2-perm-*`、`wx:s2-limit-owner`）与**临时家庭**（邀请码 `S2CORE01`、`S2VAL001`、`S2PERM01`/`S2PERM02`、`S2LIMIT1`），仅本事务可见；
  - 通过 `PERFORM set_config('request.jwt.claims', json_build_object('sub', <uid>, 'role','authenticated')::text, true);` + `SET LOCAL ROLE authenticated;` 模拟各用户调用 RPC（切回管理员用 `RESET ROLE;`，切回用户再 `SET LOCAL ROLE authenticated;`）；
  - 断言失败一律 `RAISE EXCEPTION 'S2_*_FAIL: <用例> got=%', ...`（`SQLERRM` 透传真实错误码，便于定位）；每个「期望报错」用例用 `BEGIN ... EXCEPTION WHEN raise_exception THEN IF SQLERRM <> '期望码' THEN ... END` 精确比对错误码，并确认未误吞 `S2_*_FAIL`；
  - 结尾 `RAISE EXCEPTION 'S2_*_PASS';` 统一触发整块回滚。
- 执行方式：在云数据库工具以 `mode = "migrate"`、`sql = <测试文件全文>` 调用一次。
- **通过判据**：工具返回 HTTP 400、`"code":"DATABASE_P0001"`，且 `message` 以对应 PASS 字样开头（`RAISE EXCEPTION` 在云函数侧表现为 P0001 错误；同时事务已整体回滚）。若 `message` 以 `S2_*_FAIL` 开头，按提示的用例与 `got=` 错误码排查后重跑。
- 测试不读写演示家庭 #11 及任何既有业务数据；测后**库净增 0 行**（测试自带的临时用户/家庭/菜品全部随事务回滚）。

### 测试后行数核对（只读，`mode = "read"`）

```sql
SELECT 'users' AS t, count(*) FROM public.users
UNION ALL SELECT 'families', count(*) FROM public.families
UNION ALL SELECT 'family_members', count(*) FROM public.family_members
UNION ALL SELECT 'dishes', count(*) FROM public.dishes
UNION ALL SELECT 'meals', count(*) FROM public.meals
UNION ALL SELECT 'meal_members', count(*) FROM public.meal_members
UNION ALL SELECT 'meal_dishes', count(*) FROM public.meal_dishes
UNION ALL SELECT 'orders', count(*) FROM public.orders
UNION ALL SELECT 'shopping_items', count(*) FROM public.shopping_items
UNION ALL SELECT 'analytics_events', count(*) FROM public.analytics_events;
-- 残留检查（应均为 0）
SELECT count(*) AS s2_users_left FROM public.users WHERE id LIKE 'wx:s2-%';
SELECT count(*) AS s2_families_left FROM public.families WHERE invite_code IN ('S2CORE01','S2VAL001','S2PERM01','S2PERM02','S2LIMIT1');
-- 演示家庭 #11 原样
SELECT id, name, owner_id, invite_code, deleted_at FROM public.families WHERE id = 11;
```

- 本车道测试前基线：`users=1`、`families=1`（`id=11 云上一家人 / 2NDH2BZS / wx:oXbhPxpJfMzirvS0kjhW2E90YYak`）、`family_members=1`、`dishes=0`、`meals=1`、`meal_members=1`、`meal_dishes=0`、`orders=0`、`shopping_items=0`。
- 4 组测试执行后 `wx:s2-*` 用户与 `S2*` 家庭残留均为 **0**，`dishes` 中不含任何测试菜；`analytics_events` 为其他端/模拟器活动计数（不由本目录测试写入），以实际查询为准。
- 若测试失败（`S2_*_FAIL`），事务同样整体回滚，不会残留测试数据；修正后重跑即可。

## 函数清单（5 个，均 `LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public', 'pg_temp'`，返回 `jsonb`）

| 函数（完整签名） | 权限（开头 `uid := auth.uid()` 为空 → `UNAUTHENTICATED`） | 职责与关键语义 |
|---|---|---|
| `public.list_dishes(p_family_id bigint, p_category text DEFAULT NULL, p_query text DEFAULT NULL, p_page integer DEFAULT 1)` | `is_family_member(p_family_id)` 否则 `FORBIDDEN` | 家庭成员（含 Owner）可读。过滤：`category = NULLIF(btrim(p_category),'')`（空/空白不过滤）、`name ILIKE` 模糊（`p_query` 先 `btrim` 再截前 30 字，`% _ \` 转义 + `ESCAPE '\'`）、`deleted_at IS NULL`；排序 `updated_at DESC, id DESC`；固定每页 20，`p_page` NULL/`<1` 归一为 1，`hasMore = page*20 < total`。`categories` 对该家庭全部未删菜品聚合（不受 `p_category`/`p_query` 影响），`count DESC, name ASC`。返回 10 键：`ok, familyId, familyName, viewer{isOwner}, page, pageSize(20), total, hasMore, categories[{name,count}], items[{dishId,name,category,imageUrl,tags,dietaryTags,standardServings,cookware,difficulty,version,stepCount,updatedAt}]`（`imageUrl/cookware/difficulty` 空值返回 `""`）。 |
| `public.get_dish_detail(p_dish_id bigint)` | 查无 `DISH_NOT_FOUND` → `is_family_member(dish.family_id)` 否则 `FORBIDDEN` → 已软删 `DISH_DELETED` | 返回 3 键：`ok, dish{dishId,familyId,name,category,imageUrl,ingredients,tags,dietaryTags,standardServings,cookware,difficulty,steps,version,createdAt,updatedAt}, viewer{isOwner, canEdit}`（`canEdit = isOwner`；`steps` 为规范化 5 键对象数组）。 |
| `public.save_dish(p_family_id bigint, p_dish_id bigint DEFAULT NULL, p_name text DEFAULT NULL, p_category text DEFAULT NULL, p_ingredients jsonb DEFAULT NULL, p_tags jsonb DEFAULT NULL, p_dietary_tags jsonb DEFAULT NULL, p_standard_servings integer DEFAULT NULL, p_cookware text DEFAULT NULL, p_difficulty text DEFAULT NULL, p_version integer DEFAULT NULL, p_image_url text DEFAULT NULL)` | 先 `is_family_owner(p_family_id)` 否则 `FORBIDDEN` | **新建**（`p_dish_id IS NULL`）：`SELECT 1 FROM families WHERE id=p_family_id FOR UPDATE` 串行化 → 在册未删菜品数 `>= 200` → `FAMILY_DISH_LIMIT`（先于字段校验）→ 校验字段 → 插入 `steps='[]'`、`version=1`、`created_by=uid`；返回 `{ok,dishId,version,created:true,updatedAt}`。**更新**：锁菜品行 → 查无 `DISH_NOT_FOUND` → `family_id <> p_family_id` `FAMILY_MISMATCH` → 已删 `DISH_DELETED` → `p_version IS NULL` `INVALID_VERSION` → 不等 `VERSION_CONFLICT`（均先于字段校验）→ 校验字段 → 更新基础字段（不动 `steps`）、`version+1`、`updated_at=now()`；返回 `{ok,dishId,version,created:false,updatedAt}`。字段校验顺序与归一：`name`（trim 1~30 → `INVALID_DISH_NAME`）→ `category`（空→`未分类`，>20 → `INVALID_CATEGORY`）→ `standard_servings`（null→1，1~20 → `INVALID_SERVINGS`）→ `ingredients`（null→`[]`；数组 ≤50；逐项 object：`name` trim 1~20、`unit ∈ {g,ml,个,根,把,勺,适量}`、`amount` 为 ≥0 数值（`unit='适量'` 时不可为数字）或精确字符串 `"适量"`（归一 `unit='适量'`）；仅存 `{name,amount,unit}` → `INVALID_INGREDIENT`）→ `tags`/`dietary_tags`（各 null→`[]`；数组 ≤10；逐项 string、trim 后空项跳过、1~10 字、去重保序 → `INVALID_TAGS`）→ `cookware`（trim 空→NULL，≤20 → `INVALID_COOKWARE`）→ `difficulty`（trim 空→NULL，`easy/medium/hard` → `INVALID_DIFFICULTY`）→ `image_url`（trim 空→NULL；非空须 ≤500 字、匹配 `^(shared\|users)/[^/]+/[^/]+/[^/]+(/[^/]+)*$`、无空白/`?`/`#`/`\`、不含 `..`、不含 `//` → `INVALID_IMAGE_URL`；**不接受 `https://...`**，v1.1）。 |
| `public.save_dish_steps(p_dish_id bigint, p_version integer, p_steps jsonb)` | 锁行 → 查无 `DISH_NOT_FOUND` → `is_family_owner(family_id)` 否则 `FORBIDDEN` → 已删 `DISH_DELETED` | 再校验：`p_version IS NULL` `INVALID_VERSION` → 不等 `VERSION_CONFLICT` → `p_steps` 非数组/超 50 项/项非对象 `INVALID_STEP_LIST`；逐项：`order` 为数值、整数且 `= 下标+1`（`INVALID_STEP_ORDER`）；`text` string trim 1~500（`INVALID_STEP_TEXT`）；`durationMin` 缺省/null→`null`，否则数值整数 0~600（`INVALID_STEP_DURATION`）；`tip` 缺省/null→`""`，否则 string trim ≤200（`INVALID_STEP_TIP`）；`imageUrl` 缺省/null→`""`，否则 string trim ≤500（`INVALID_STEP_IMAGE`，仅透传保留，不校验 path）。只存 5 个规范键 `{order,text,durationMin,tip,imageUrl}`，重排 `order=1..n`。成功写 `steps`、`version+1`、`updated_at=now()`，返回 `{ok,dishId,version,stepCount,updatedAt}`；空数组允许（清空步骤）。 |
| `public.delete_dish(p_dish_id bigint)` | 锁行 → 查无 `DISH_NOT_FOUND` → `is_family_owner(family_id)` 否则 `FORBIDDEN` → 已删 `DISH_DELETED` | 软删：`deleted_at=now(), updated_at=now(), version+1`，不物理删除、不动 `steps`；返回 `{ok,dishId,deletedAt}`。 |

- 时间字段统一输出 UTC ISO 毫秒 `Z` 字符串：`to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`（与 `miniprogram/utils/format.js` 的 `new Date(iso)` 兼容）。
- 错误码仅使用契约 §四所列：既有 `UNAUTHENTICATED / FORBIDDEN / FAMILY_MISMATCH` + 新增 `DISH_NOT_FOUND、DISH_DELETED、FAMILY_DISH_LIMIT、INVALID_DISH_NAME、INVALID_CATEGORY、INVALID_INGREDIENT、INVALID_TAGS、INVALID_SERVINGS、INVALID_COOKWARE、INVALID_DIFFICULTY、INVALID_IMAGE_URL、INVALID_STEP_LIST、INVALID_STEP_ORDER、INVALID_STEP_TEXT、INVALID_STEP_DURATION、INVALID_STEP_TIP、INVALID_STEP_IMAGE、INVALID_VERSION、VERSION_CONFLICT`；不新增错误码、不新增 helper 函数。

### ACL（`s2_06_acl.sql`）

- 5 个完整签名：`REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon;` + `GRANT EXECUTE ON FUNCTION ... TO authenticated;`。
- 结果：`has_function_privilege('authenticated', oid, 'EXECUTE') = true`、`has_function_privilege('anon', oid, 'EXECUTE') = false`、`aclexplode(proacl)` 无 `grantee = 0`（PUBLIC）。

## 测试清单（4 组）

| 文件 | 通过标记 | 覆盖要点 |
|---|---|---|
| `tests/s2_core_test.sql` | `S2_CORE_PASS` | Owner 新建全字段菜（含合法 `imageUrl` path、`amount=0`/`"适量"` 归一、标签去空去重）→ version 1、`steps=[]`、`created_by`、`updatedAt` 格式；列表 10 键 / 条目 12 键 / `viewer.isOwner` / `familyName` / `imageUrl` 原样 path / 分类聚合；管理员直插 20 道辅助菜（21 道）验分页（page1=20、`hasMore=true`；page2=1、`false`）、`p_page` 归一（0/-3/NULL→1）、`updated_at` 回拨验 `updated_at DESC, id DESC` 排序；分类筛选（trim/空/不存在）；模糊搜索 `%`/`_` 字面转义、大小写不敏感、中文、组合过滤；`categories` 不受筛选/搜索影响；更新基础字段（version 2、`steps` 不动、换合法 path）；旧 version → `VERSION_CONFLICT` 且库不变；`save_dish_steps` 3 步（含 trim、忽略多余键、`durationMin` 0/600/null、`imageUrl` 透传、缺省 `tip`/`imageUrl` 存 `""`）→ version 3、`stepCount`；上移+删除重排 1..n → version 4；旧 version 存步骤 `VERSION_CONFLICT`；空数组清空 → version 5；`delete_dish` 软删（行保留、`deleted_at/updated_at`、version 6）、列表/分类/搜索隐藏、详情/再删 `DISH_DELETED`；`p_query` 最长 30 字截断。 |
| `tests/s2_validate_test.sql` | `S2_VALIDATE_PASS` | 全缺省/空白归一（`category='未分类'`、`servings=1`、`ingredients/tags/dietaryTags=[]`、`cookware/difficulty=NULL→""`、`image_url=NULL→""`）；逐码触发 `INVALID_DISH_NAME`（空/空白/31 字/NULL）、`INVALID_CATEGORY`（21 字）、`INVALID_SERVINGS`（0/21/-5）、`INVALID_INGREDIENT`（27 种非法 + 51 行，含非数组/非对象/负值/非枚举单位/数值配 `适量`/非精确 `"适量"`/缺键/null amount/超长名）、`INVALID_TAGS`（标签与忌口各 8 种非法：非数组、非字符串、11 字、11 项、嵌套等）、`INVALID_COOKWARE`（21 字）、`INVALID_DIFFICULTY`（`expert/EASY/简单/hardd/Medium`）、`INVALID_IMAGE_URL`（15 种：`https://`、`http://`、`other/...`、含 `..`、`//`、空白、`?`、`#`、反斜杠、段数不足、尾斜杠、前导 `/`、非 ASCII、超 500 字等）；边界通过：30 字名 / 20 字类 / servings 20 / 20 字厨具 / 10 项×10 字标签 / 50 行配料 / `amount=0`、小数 12.5、`"适量"` 归一、6 类单位、20 字配料名 / 合法 path（含 489 字与恰好 500 字）/ 空白图片归一 NULL / 标签 trim 去空去重保序；失败后库不变（仅 7 道成功落库）；`p_version` NULL→`INVALID_VERSION`；错误 version（含同时非法字段）→`VERSION_CONFLICT`；步骤：`INVALID_STEP_LIST`（NULL/对象/标量/布尔/元素非对象）、`INVALID_STEP_ORDER`（`[2]`、`[2,3]`、`[1,3]`、重复、0、-1、1.5、字符串、缺省、null）、`INVALID_STEP_TEXT`（空/空白/501 字/缺/null/数字）、`INVALID_STEP_DURATION`（-1/601/1.5/-0.5/600.5/字符串/布尔/数组/对象）、`INVALID_STEP_TIP`（201 字/数字/布尔）、`INVALID_STEP_IMAGE`（501 字/数字/数组）；失败后基础菜不变；边界通过：500 字 text / 200 字 tip / 500 字 imageUrl / duration 0、600、null → version 2；51 步 `INVALID_STEP_LIST` 不改库；50 步通过 → version 3、`stepCount=50`、`steps[49].order=50`；5 个函数查无行 → `DISH_NOT_FOUND`。 |
| `tests/s2_perm_test.sql` | `S2_PERM_PASS` | 未登录（claims 清空为 `{}`）调用 5 个函数（含查无行、非成员家庭、多参数）→ 全部 `UNAUTHENTICATED`；Outsider 对甲/乙家列表/详情/新建/更新/存步骤/删除 → 全部 `FORBIDDEN` 且库不变；普通成员（`role='member'`）可读列表（`viewer.isOwner=false`，`viewer` 仅 1 键）与详情（`isOwner=false, canEdit=false`，回显 steps/version），但 `save_dish` 新建/更新（含查无行、跨家庭）、`save_dish_steps`、`delete_dish` 均 `FORBIDDEN` 且库不变；成员读乙家 → `FORBIDDEN`；乙家 Owner 用 `p_family_id=乙家` 改甲家菜品 → `FAMILY_MISMATCH`，甲家 Owner 用 `p_family_id=甲家` 改乙家菜品 → `FAMILY_MISMATCH`，甲家 Owner 操作乙家（新建/更新/存步骤/删/读）→ `FORBIDDEN`；Owner 软删后行保留（`deleted_at=updated_at`、`version+1`、`steps` 保留、不物理删除）、列表/分类/搜索隐藏，Owner 再详情/更新（版本正确/NULL/过期）/存步骤（正确/过期）/再删 → `DISH_DELETED` 且库不变；成员对已删菜品：详情 `DISH_DELETED`，写操作 `FORBIDDEN`（权限先于已删判断）；置 `family_members.removed_at` 后成员读/写全部 `FORBIDDEN`，Owner 读取不受影响。 |
| `tests/s2_limit_test.sql` | `S2_LIMIT_PASS` | Owner 经 RPC 建种子菜 + 管理员补插 199 道 → 在册 200；满 200 列表分页（total=200、第 10 页 20 条 `hasMore=false`、第 11 页空）；满 200 新建第 201 道 → `FAMILY_DISH_LIMIT`（6 种调用：普通、全字段、空名、坏份数、`https://` 图、超长标签，证明上限校验先于字段校验）且行数不变；满额时更新已有菜品仍成功（version 1→2，上限只约束新建）；软删 1 道（在册 199）后可补建 1 道回到 200，再建 → `FAMILY_DISH_LIMIT`；再软删 2 道（在册 198）可连续补建 2 道（198→199→200），第 3 道 → `FAMILY_DISH_LIMIT`；重复软删已删菜品 → `DISH_DELETED` 且不释放名额；收尾在册 200 / 软删 3 / 物理行 203，列表 total=200、分类聚合 `未分类 197 / 素菜 2 / 家常菜 1`（`count DESC`）、按 `素菜` 筛选 total=2。 |

## 核对 SQL（只读，`mode = "read"`）

```sql
-- 1) public 函数总数（应为 39）与 SECURITY DEFINER 数量（38：S1 既有 34 含 1 个非 definer 的 gen_invite_code + S2 5 个均 definer）
SELECT count(*) AS public_fn_count FROM pg_proc WHERE pronamespace = 'public'::regnamespace;
SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND NOT prosecdef;  -- 仅 gen_invite_code

-- 2) 5 个 S2 函数属性 + ACL
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef,
       p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS public_grant,
       p.proacl::text
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('list_dishes','get_dish_detail','save_dish','save_dish_steps','delete_dish')
ORDER BY p.proname;
-- 期望：每行 prosecdef=true、proconfig=["search_path=public, pg_temp"]、anon_exec=false、auth_exec=true、public_grant=false；
--       proacl 仅 authenticated=X/...（及 service_role、函数 owner）。
```

## 备注与约束

- 不修改 `public.dishes` 表结构、约束、索引、RLS 策略；不修改 S1 的 34 个函数；不新增 helper 函数（`public` 函数总数保持 39）。
- 测试只在事务内写入临时数据并回滚；**不对任何既有业务数据做 DELETE/UPDATE**（测试内对 `family_members.removed_at` 的更新仅作用于本事务新建的临时成员行）。
- 若库中同时存在其他车道/模拟器写入的数据（例如 `analytics_events` 增长、其他验证家庭），与本目录测试无关；核对本车道净增请以 `wx:s2-*` 用户、`S2*` 邀请码家庭、`dishes` 归属为准。

---

## S3 菜单快照与锁定（`s3_*`，新增 4 RPC + ACL）

> 接口唯一依据：`docs/S3_菜单快照与锁定_接口契约_v1.0.md`（冻结 v1.0）。本目录追加 S3 的 **4 个 RPC 迁移**、**1 个函数级 ACL** 与 **5 组 SQL 事务级测试**；不改表结构、不改 RLS、不改 S1/S2 既有函数（含 `get_meal_detail`/`submit_order`/`generate_shopping_list`）；`public` 函数总数 39 → **43**。首单锁菜单由既有 `submit_order` 实现，S3 不改。
>
> **验收状态（2026-12-21，tag `v0.1.0-s3`）**：主控独立实跑 5 组测试全 PASS（`S3_CORE_PASS`/`S3_LOCK_PASS`/`S3_PERM_PASS`/`S3_SNAPSHOT_PASS`/`S3_VALIDATE_PASS`，事务回滚净增 0）；只读核对函数 43、4 RPC 属性与 ACL 正确、表 11 / RLS 策略 9 未变、演示家庭 #11 原样。证据见 `docs/S3_菜单快照与锁定_验收记录.md`（在旧工作区 `0cc4f92` 基线实跑，S3 代码产物与本工作区 hash 一致，结论对等有效）。

### S3 应用顺序（云数据库，`migrate` 模式，逐条单语句）

1. 依次执行 4 个函数迁移（每个文件一条 `CREATE OR REPLACE FUNCTION`）：
   1. `db/migrations/s3_01_add_meal_dish.sql`
   2. `db/migrations/s3_02_remove_meal_dish.sql`
   3. `db/migrations/s3_03_sync_meal_dish_snapshot.sql`
   4. `db/migrations/s3_04_list_meal_menu.sql`
2. 执行一次 `NOTIFY pgrst, 'reload schema';`（单独一次调用）。
3. 执行 ACL 迁移（一条 DO 块）：`db/migrations/s3_05_acl.sql` —— 4 个完整签名 `REVOKE ALL ... FROM PUBLIC, anon;` + `GRANT EXECUTE ... TO authenticated;`。
4. 再执行一次 `NOTIFY pgrst, 'reload schema';`（单独一次调用）。
5. 逐条跑 5 组测试（整文件作 `sql`，`mode=migrate`）。
6. 只读核对（见 S3 核对 SQL）：函数总数 43、4 函数 `prosecdef/search_path/ACL`、表/RLS 未变、测试用户/家庭净增 0、演示家庭 #11 原样。

### S3 函数清单（4 个，均 `LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public', 'pg_temp'`，返回 `jsonb`）

| 函数（完整签名） | 权限（开头 `uid := auth.uid()` 判空 → `UNAUTHENTICATED`） | 职责与关键语义 |
|---|---|---|
| `public.add_meal_dish(p_meal_id bigint, p_dish_id bigint)` | 被本餐移除 `REMOVED`；非（聚餐 owner 或家庭 owner）`FORBIDDEN`；`status<>'open'` → `MEAL_LOCKED`；菜品查无/软删/跨家庭 → `DISH_NOT_FOUND`/`DISH_DELETED`/`FAMILY_MISMATCH` | 从 `dishes` 当前值生成快照写 `meal_dishes.snapshot`（§2.1 全字段，`imageUrl` 存 path、空值归一 `""`、`dishVersion=dishes.version`）；`dish_version=version`、`snapshot_at=now()`、`enabled=true`、`sort_order=最大+1`（重新启用保留原值）。幂等：已启用行直接返回不重写快照（首单后旧菜冻结）；软移除行重新启用刷新快照。返回 `{ok,mealId,dishId,enabled,sortOrder,menuLocked,snapshot}`。 |
| `public.remove_meal_dish(p_meal_id bigint, p_dish_id bigint)` | 同上；`menu_locked=true` → `MENU_LOCKED`；菜不在启用菜单 → `DISH_NOT_IN_MENU` | 软移除：`enabled=false`，保留行与快照（不物理删，避免历史订单/采购引用丢失）。返回 `{ok,mealId,dishId,enabled:false,menuLocked}`。 |
| `public.sync_meal_dish_snapshot(p_meal_id bigint, p_dish_id bigint)` | 同上；`menu_locked=true` → `MENU_LOCKED`；菜不在启用菜单 `DISH_NOT_IN_MENU`；菜品库查无/软删 `DISH_NOT_FOUND`/`DISH_DELETED` | 按 §2.1 全量重写 `snapshot`/`dish_version`/`snapshot_at=now()`；不动 `enabled`/`sort_order`/`orders`。返回 `{ok,mealId,dishId,dishVersion,snapshotAt,snapshot}`。 |
| `public.list_meal_menu(p_meal_id bigint)` | `can_view_meal(p_meal_id)` 否则 `FORBIDDEN` | 读 `meal_dishes WHERE enabled=true ORDER BY sort_order,id`；快照直接取 `meal_dishes.snapshot`（**不读 dishes 实时值**）；每项附 `orderedQty=COALESCE(SUM(orders.quantity),0)`（全体成员合计）。`canManage=(owner 或家庭 owner) AND status='open'`。返回 `{ok,mealId,menuLocked,status,canManage,items[...]}`；`snapshotAt` 为 UTC ISO 毫秒 `Z` 串。 |

错误码仅用契约 §四：`MENU_LOCKED`/`DISH_NOT_IN_MENU`/`FAMILY_MISMATCH` + 既有 `UNAUTHENTICATED`/`MEAL_NOT_FOUND`/`MEAL_DELETED`/`MEAL_LOCKED`/`FORBIDDEN`/`REMOVED`/`NOT_MEAL_MEMBER`/`DISH_NOT_FOUND`/`DISH_DELETED`，不新增其他码。

### S3 测试清单（5 组，通过判据同 S2：`400 / DATABASE_P0001` 且 message 以 PASS 字样开头）

| 文件 | 通过标记 | 覆盖要点 |
|---|---|---|
| `tests/s3_core_test.sql` | `S3_CORE_PASS` | owner 加菜（全字段/极简空值归一）→ 聚合读含快照/排序/`orderedQty`/`canManage`/`snapshotAt` 格式 → 库改字段+步骤后同步刷新全字段与版本 → 软移除（行保留、快照在）→ 重新加入（刷新快照、保留 sort_order、enabled=true）。 |
| `tests/s3_lock_test.sql` | `S3_LOCK_PASS` | 首单前加两菜 → `submit_order` 置 `menu_locked=true` → 旧菜同步/移出均 `MENU_LOCKED` → 新菜仍可加入（即时快照）→ 库改旧菜后幂等加入旧菜不重写快照。 |
| `tests/s3_perm_test.sql` | `S3_PERM_PASS` | 未登录 4 函数 `UNAUTHENTICATED`；普通成员写 `FORBIDDEN` 但可读（`canManage=false`）；路人读/写 `FORBIDDEN`；被餐移除者写 `REMOVED`；越权后库不变；`closed` 状态写 `MEAL_LOCKED`。 |
| `tests/s3_snapshot_test.sql` | `S3_SNAPSHOT_PASS` | 库改全字段+步骤后旧快照不变（不读实时值）→ 同步后全字段刷新且 `dish_version` 更新→ 软删菜品不影响已快照菜单读、软删后同步 `DISH_DELETED`。 |
| `tests/s3_validate_test.sql` | `S3_VALIDATE_PASS` | 不存在 `DISH_NOT_FOUND`/软删 `DISH_DELETED`/跨家庭 `FAMILY_MISMATCH`；重复加入幂等（库改后快照不重写、行仍 1）；`orderedQty` 多用户点单 + 同人改单 upsert 聚合（1+3=4）。 |

测试自带临时用户 `wx:s3-*`、家庭邀请码 `S3??????`、聚餐邀请码 8 位，仅本事务可见；结尾 `RAISE EXCEPTION 'S3_*_PASS'` 回滚，测后**库净增 0 行**，不读写演示家庭 #11。

### S3 核对 SQL（只读，`mode = "read"`）

```sql
-- 1) public 函数总数（应为 43）与非 definer 列表（仍仅 gen_invite_code）
SELECT count(*) AS public_fn_count FROM pg_proc WHERE pronamespace = 'public'::regnamespace;
SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND NOT prosecdef;

-- 2) 4 个 S3 函数属性 + ACL
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef,
       p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS public_grant
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('add_meal_dish','remove_meal_dish','sync_meal_dish_snapshot','list_meal_menu')
ORDER BY p.proname;
-- 期望：每行 prosecdef=true、proconfig=["search_path=public, pg_temp"]、anon_exec=false、auth_exec=true、public_grant=false。

-- 3) 残留检查（应均为 0）与演示家庭 #11 原样
SELECT count(*) AS s3_users_left FROM public.users WHERE id LIKE 'wx:s3-%';
SELECT id, name, owner_id, invite_code, deleted_at FROM public.families WHERE id = 11;
```

---

## S4 点单与汇总（新应用已部署 + SQL 测试通过；端到端待实测）

> 接口唯一依据：`docs/S4_点单与汇总_接口契约_v1.0.md`（冻结 v1.0）。本目录追加 S4 的 **4 个 RPC 迁移**、**1 个函数级 ACL** 与 **1 组 SQL 事务级测试**；不改表结构、不改 RLS、不改 S1/S2/S3 既有函数（含 `submit_order`/`generate_shopping_list`/`list_meal_menu`）；`public` 函数总数 43 → **47**。首单锁菜单仍由既有 `submit_order` 实现，S4 不改。
> 复用既有 `submit_order`（点单 upsert）与 `list_meal_menu`（菜单+orderedQty）；新增 `get_dish_cook_counts`（做过次数只读）、`delete_my_order`（删自己单）、`remove_member_order`（Owner 删他人单，F-34）、`list_order_summary`（按菜/按人汇总只读，含 `viewer`）。

### S4 文件清单
```text
db/migrations/
├─ s4_01_get_dish_cook_counts.sql     # 只读聚合：closed/archived + enabled + 家庭隔离，上限 100
├─ s4_02_delete_my_order.sql          # 删自己单 + summary_version+1
├─ s4_03_remove_member_order.sql      # Owner 删他人单（F-34）
├─ s4_04_list_order_summary.sql       # 按菜/按人汇总 + viewer + 推荐数
└─ s4_05_acl.sql                      # 函数级 ACL：anon 无、authenticated EXECUTE
db/tests/
└─ s4_core_test.sql                   # 事务回滚测试，结尾 RAISE EXCEPTION 'S4_CORE_PASS'（库净增 0）
```

### S4 应用顺序（云数据库，`migrate` 模式，逐条单语句）
1. `s4_01_get_dish_cook_counts.sql`
2. `s4_02_delete_my_order.sql`
3. `s4_03_remove_member_order.sql`
4. `s4_04_list_order_summary.sql`
5. `s4_05_acl.sql`
6. 事务测试：`s4_core_test.sql`（末尾 `S4_CORE_PASS` 触发回滚，库净增 0）
7. 只读核对（见下）：函数总数 47、4 函数属性与 ACL 正确、表/RLS 未变、测试用户净增 0、演示家庭 #11 原样。

### S4 核对 SQL（只读，`mode = "read"`）
```sql
-- 1) public 函数总数（应为 47）
SELECT count(*) AS public_fn_count FROM pg_proc WHERE pronamespace = 'public'::regnamespace;

-- 2) 4 个 S4 函数属性 + ACL
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef,
       p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('get_dish_cook_counts','delete_my_order','remove_member_order','list_order_summary')
ORDER BY p.proname;
-- 期望：每行 prosecdef=true、proconfig=["search_path=public, pg_temp"]、anon_exec=false、auth_exec=true。

-- 3) 残留检查（应均为 0）与演示家庭 #11 原样
SELECT count(*) AS s4_users_left FROM public.users WHERE id LIKE 'wx:s4-%';
SELECT id, name, owner_id, invite_code, deleted_at FROM public.families WHERE id = 11;
```

> **验收状态（2026-12-21）**：🟨 **新应用 `wbapp_puMEsbiCA4kHG3E9E0gGhE` 已部署并完成 SQL 实测**。`s4_01`~`s4_05` 全成功；`s4_core_test.sql` 返回 `S4_CORE_PASS`，回滚后 `users=3 / families=2 / meals=1 / orders=0 / dishes=0`、`wx:s4-%` 净增 0、演示家庭 #11 原样；函数总数 47。前端纯函数单测与 WXML/WXSS 编译此前已本地通过。剩余模拟器端到端 / 双账号合并 / 首单锁菜单 / closed 只读待实测，详见 `docs/S4_点单与汇总_验收记录.md` 与 `docs/云端重建_执行记录.md`。**不虚构未执行的端到端结论。**

---

## S5 采购清单（迁移已落盘，**待云端部署与实测**）

> 接口唯一依据：`docs/S5_采购清单_接口契约_v1.0.md`（冻结 v1.0）。本目录追加 S5 的 **4 个 RPC 迁移**、**1 个函数级 ACL** 与 **1 组 SQL 事务级测试**；不改表结构、不改 RLS、不改 S1~S4 既有函数（含 `generate_shopping_list` / `submit_order` / `list_order_summary`）；`public` 函数总数 47 → **51**。生成/重生成复用既有 `generate_shopping_list`（S5 不改）；折算口径与保护语义沿用既有实现，分类只是前端展示维度。

### S5 文件清单
```text
db/migrations/
├─ s5_01_get_shopping_list.sql        # 只读：清单项 + status/menuLocked/viewer/stats/hasOrders/pendingUpdate
├─ s5_02_update_shopping_item.sql     # 勾选/取消（F-37）；改量/改单位（F-38，edited=true）
├─ s5_03_add_manual_item.sql          # 手动新增（F-39，source='manual'，不参与折算）
├─ s5_04_delete_shopping_item.sql     # 删除（F-38）：手填物理删 / 系统项软删 deleted=true
└─ s5_05_acl.sql                      # 函数级 ACL：anon 无、authenticated EXECUTE
db/tests/
└─ s5_core_test.sql                   # 事务回滚测试，结尾 RAISE EXCEPTION 'S5_CORE_PASS'（库净增 0）
```

### S5 函数清单（4 个，均 `LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public', 'pg_temp'`，返回 `jsonb`）

| 函数（完整签名） | 权限（开头 `uid := auth.uid()` 判空 → `UNAUTHENTICATED`） | 职责与关键语义 |
|---|---|---|
| `public.get_shopping_list(p_meal_id bigint)` | `can_view_meal` 否则 `FORBIDDEN`；`MEAL_NOT_FOUND` / `MEAL_DELETED`；被本餐移除者 `REMOVED`；已加入但不可见 `FAMILY_MISMATCH` | 采购页唯一数据源。返回 `ok, mealId, status, menuLocked, viewer{userId,isMealOwner,isFamilyOwner,isManager,canGenerate,canWrite,readOnly}, items[]（含 deleted 墓碑，含 checkedByName/checkedAt ISO）, stats{total,checked,manual,edited,deleted}, hasOrders, pendingUpdate`。`pendingUpdate` = "重生成会改变清单"：CTE 按 PRD §5.3 同口径实时折算（`g/ml` 四舍五入、`个/根/把/勺` 向上取整、"适量"不折算、同名同单位合并）并比对三类差异（会新增 / 会改量 / 会清理未受保护系统项），受保护项（manual/checked/edited/deleted）不触发。 |
| `public.update_shopping_item(p_item_id bigint, p_checked boolean DEFAULT NULL, p_amount numeric DEFAULT NULL, p_unit text DEFAULT NULL)` | 取项 → 锁聚餐 `FOR UPDATE` → `MEAL_NOT_FOUND`/`MEAL_DELETED` → `REMOVED` → `FAMILY_MISMATCH` → `can_view_meal` 否则 `FORBIDDEN` → `archived` 则 `MEAL_ARCHIVED` → 重取项 `FOR UPDATE`（不存在或 `deleted=true` → `SHOPPING_ITEM_NOT_FOUND`） | `p_checked` 非空 → 勾选/取消（`true` 写 `checked_by=uid, checked_at=now()`；`false` 清空；不改 `edited`）。`p_unit`/`p_amount` 任一非空 → 改量：单位须枚举 `g/ml/个/根/把/勺/适量` 否则 `INVALID_SHOPPING_UNIT`；`适量` → `amount=NULL`；否则 `p_amount` 必填且 `round(...,2)` 后 `>0` 且 `<=99999999.99` 否则 `INVALID_SHOPPING_AMOUNT`；成功置 `edited=true`、`updated_by=uid`。两者均空 → `INVALID_SHOPPING_ACTION`。返回 `{ok:true, item:{id,name,amount,unit,checked,checkedBy,checkedByName,checkedAt,source,edited,deleted,updatedAt}}`。 |
| `public.add_manual_item(p_meal_id bigint, p_name text, p_unit text, p_amount numeric DEFAULT NULL)` | 锁聚餐 `FOR UPDATE` → `MEAL_NOT_FOUND`/`MEAL_DELETED` → `REMOVED` → `FAMILY_MISMATCH` → `can_view_meal` 否则 `FORBIDDEN` → `archived` → `MEAL_ARCHIVED` | 品名 `btrim` 后 1~30 → 否则 `INVALID_SHOPPING_NAME`；单位/数量校验同 `update_shopping_item`；`INSERT shopping_items(source='manual', checked=false, edited=false, deleted=false, source_dish_ids='[]', updated_by=uid)`；不触碰 `meals.summary_version`；返回完整 item。 |
| `public.delete_shopping_item(p_item_id bigint)` | 同 `update_shopping_item` 鉴权顺序 | `source='manual'` → 物理 `DELETE`（`mode:'physical'`）；`source='dish'` → 软删 `deleted=true, updated_by=uid`（`mode:'soft'`，墓碑保留，重生成不复活不重置）；已 `deleted=true` 再删 → `SHOPPING_ITEM_NOT_FOUND`。返回 `{ok:true, itemId, source, mode}`。 |

错误码仅用契约 §3：`SHOPPING_ITEM_NOT_FOUND`、`INVALID_SHOPPING_NAME`、`INVALID_SHOPPING_UNIT`、`INVALID_SHOPPING_AMOUNT`、`INVALID_SHOPPING_ACTION` + 既有 `UNAUTHENTICATED`/`FORBIDDEN`/`FAMILY_MISMATCH`/`REMOVED`/`MEAL_NOT_FOUND`/`MEAL_DELETED`/`MEAL_ARCHIVED`/`MEAL_LOCKED`，不新增其他码。

### S5 应用顺序（云数据库，`migrate` 模式，逐条单语句）
1. `s5_01_get_shopping_list.sql`
2. `s5_02_update_shopping_item.sql`
3. `s5_03_add_manual_item.sql`
4. `s5_04_delete_shopping_item.sql`
5. `NOTIFY pgrst, 'reload schema';`（单独一次调用）
6. `s5_05_acl.sql`
7. `NOTIFY pgrst, 'reload schema';`（单独一次调用）
8. 事务测试：`db/tests/s5_core_test.sql`（末尾 `S5_CORE_PASS` 触发回滚，库净增 0）
9. 只读核对（见下）：函数总数 51、4 函数属性与 ACL 正确、表/RLS 未变、测试用户净增 0、演示家庭 #11 原样。

### S5 测试清单（1 组，12 组用例）

| 文件 | 通过标记 | 覆盖要点 |
|---|---|---|
| `tests/s5_core_test.sql` | `S5_CORE_PASS` | 初始空清单与 `pendingUpdate`；复用 `generate_shopping_list` 折算（五花肉 400g / 鸡蛋 1 / 盐 适量 / 葱 两条同名不同单位行（根 1、g 50）/ 豆腐向上取整）；勾选与取消；改量及"适量"互转（盐 5g→适量、豆腐 1→2）；参数校验（`INVALID_SHOPPING_AMOUNT`/`INVALID_SHOPPING_UNIT`/`INVALID_SHOPPING_ACTION`/`INVALID_SHOPPING_NAME`）；手动新增（纸巾 / 垃圾袋 适量 / 保鲜膜）；订单变化 `pendingUpdate=true` 且不自动改清单；显式重生成保护（manual/checked/edited/deleted 保留）；删除（系统软删不复活 / 手填物理删 / 重复删 `SHOPPING_ITEM_NOT_FOUND`）；权限（外人 `FORBIDDEN` / 未加入 / 被移除 `REMOVED`）；closed 可写不可生成；archived `MEAL_ARCHIVED`；未登录/anon；测后库净增 0。 |

### S5 核对 SQL（只读，`mode = "read"`）
```sql
-- 1) public 函数总数（应为 51）
SELECT count(*) AS public_fn_count FROM pg_proc WHERE pronamespace = 'public'::regnamespace;

-- 2) 4 个 S5 函数属性 + ACL
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef,
       p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS public_grant
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('get_shopping_list','update_shopping_item','add_manual_item','delete_shopping_item')
ORDER BY p.proname;
-- 期望：每行 prosecdef=true、proconfig=["search_path=public, pg_temp"]、anon_exec=false、auth_exec=true、public_grant=false。

-- 3) 残留检查（应均为 0）与演示家庭 #11 原样
SELECT count(*) AS s5_users_left FROM public.users WHERE id LIKE 'wx:s5-%';
SELECT id, name, owner_id, invite_code, deleted_at FROM public.families WHERE id = 11;
```

> **验收状态（2026-12-21）**：🟨 **迁移与测试 SQL 已落盘，尚未部署到新应用、未实测**。旧应用归属校验失败（`does not belong to caller`）的问题已通过重建新应用 `wbapp_puMEsbiCA4kHG3E9E0gGhE` 解决，当前新应用函数总数为 47（S4 已部署，S5 未部署、未到 51）；5 条 S5 迁移 + 1 组事务测试仍待执行；前端纯函数单测（`ingredient-category` 15 项 + `shopping-ui` 13 项）已本地通过（全量 161 tests / 150 pass / 0 fail / 11 todo），详见 `docs/S5_采购清单_验收记录.md`。**不虚构运行结果。**
