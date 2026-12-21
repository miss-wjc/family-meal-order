# 提测冒烟清单（9 步主链路）· 方案 A

依据 `docs/测试保障方案_v1.0.md` §二②冒烟（9 步）、E-02-21/23（已签字生效）。方案 A 下没有云函数本地调试：底层用 SQL 事务测试（`migrate` 角色 DO 块 + `SET LOCAL ROLE` + `request.jwt.claims`，结尾 `RAISE EXCEPTION '*_PASS'` 回滚），上层用微信开发者工具模拟器端到端，规则层用 `node --test`。**每一步都要贴证据**（PASS 原文 / 截图路径 / console 行），不贴不算通过。

## 提测准入判据

9 步全通才接测；任一步不通直接打回并记录提测失败次数。测试家庭用 `S2验证-*` / `E02验证-*` 命名，绝不改演示家庭 #11「云上一家人」；数据测后清理（主控统一）。

## 工具与锁

- DB：`mcp__genie-baas__workbuddy_cloudservice_db_exec_sql`，`applicationId = wbapp_e8Y1cNYFIW2bMmazzX7PAl`，`read`/`migrate` 模式，单次一条语句。
- 模拟器：CLI `MSYS_NO_PATHCONV=1 "D:/微信web开发者工具/wechatide.cmd" -c WorkBuddy <tool> --project "P:/Program Files/2026-12-20-21-05-10/miniprogram"`；**独占资源**，用前抢 `.workbuddy/locks/devtools.lock`，用完释放。
- 单测：`bash scripts/run-unit-tests.sh`（期望 93 tests / 82 pass / 0 fail / 11 todo）。

## 9 步主链路

| # | 步骤 | 执行方式 | 预期证据 |
|---|---|---|---|
| 0 | 单测基线 | `bash scripts/run-unit-tests.sh` | exit 0；93/82/0/11 与基线一致 |
| 1 | 登录 | 模拟器打开 `pages/index/index`，微信登录（AppID `wxf37a2696788d5b07`） | `analytics_events` 有 `login`（`user_id = wx:oXb...`）；截图 `smoke_01_login.jpg`；console 无 error |
| 2 | 建家庭 | 首页 → 创建家庭，填名 `S2冒烟-<日期>` | `families` 新增 1 行、`family_members` owner 1 行；`family_create` 落库；截图 |
| 3 | 邀成员 | 家庭主页 → 重置/复制邀请码 | `preview_family_invite` 返回邀请码；`join_family` 用 **SQL 临时第二用户**或真实第二号加入（如实标注方式） |
| 4 | 建聚餐 | 家庭主页 → 创建聚餐（open） | `meals` 新增 1 行（status=open, menu_locked=false）；`meal_create` 落库；截图 |
| 5 | 分享加入 | 生成聚餐邀请码 → 加入页确认 | `meal_join(result=ok)` 落库；`meal_members` 新增；截图 |
| 6 | 点单 | 聚餐详情 → 点菜 → 选 1 道菜 → 数量 1 | `submit_order` RPC 成功；`orders` 新增 1 行；**首单置 `menu_locked=true`**；`order_submit` 落库；截图 |
| 7 | 生成采购 | 聚餐详情 → 生成采购清单 | `generate_shopping_list` 成功；`shopping_items` 有行；`shopping_generate` 落库；截图 |
| 8 | 看步骤 | 菜品详情 → 步骤区曝光 | `step_view` 落库（`props.dishId` 正确）；截图 |
| 9 | 锁单 | 聚餐详情 → 设 closed | `set_meal_status` 成功；closed 后再点单返回 `MEAL_LOCKED`；截图 + SQL 断言 |

## 已知限制（如实标注，不伪装通过）

- 原生 `wx.showModal` 的确认按钮无法用自动化点击；确认分支通过页面方法直调验证，截图记录，如实标注「页面方法直调」。
- 真实第二微信号本机单账号无法覆盖，SQL 临时用户模拟要写明；真实跨账号留 E02-T5。
- `TC-NET-004` 无上传百分比进度（原生 `wx.request` 直传限制），仅上传中态 + 失败重试；按 E-02-18 口径对齐，不算降级。
- F-52 真实官方检测待中转部署（E02-T6）；未配置前体验版 fail-closed，冒烟阶段关注"不误放行"。

## 底层 SQL 冒烟（接口层，先于 UI 9 步）

按顺序执行、逐条贴 PASS 原文；测试事务回滚，库净增 0：

1. D1 基线：`docs/D1_数据层与权限映射.md` §6.1 的越权/首单锁菜单/点单边界/采购折算/软删恢复/注销/埋点断言。
2. S1：`db` 实际测试脚本（FAMILY/MEAL/STATE/ORDER_GATE 四组）。
3. S2：`db/tests/s2_{core,validate,perm,limit}_test.sql`（CORE/VALIDATE/PERM/LIMIT_PASS）。
4. E02-T1：`db/tests/t1_rate_limit_test.sql`（T1_RATE_LIMIT_PASS，待 T1 完成后纳入）。
5. S3/S4：后续阶段补充，当前无。

## 证据台账格式

```
冒烟日期 / 执行人 / 基线 commit+tag：
- 步骤 1：通过/失败 — 截图 .workbuddy/smoke_01_*.jpg — console 关键行 — SQL 证据
- ...
- 结论：9 步全通 / 第 N 步失败（原因、是否打回）
```
