# 家庭聚餐点单微信小程序

面向家庭聚餐的轻量协作工具：只解决「点菜收集 / 采购汇总 / 烹饪步骤查看」三件事。按 PRD v1.1 范围冻结版（已签字）开发，发布计划为**体验版优先**（不备案、不审核）。

## 当前状态（2026-12-21 更新：S3 已收口 `v0.1.0-s3`；旧云数据已重建到新应用，S4 数据层部署 + SQL 测试通过；S4 端到端与 S5 云端待办）

| 项 | 状态 |
|---|---|
| 范围 | PRD v1.1 已冻结、已签字。逐行核对：**P0 = 44 项 / P1 = 10 项**（原文“40 项 / 80%”少计 4 项，见 `docs/项目档案.md` E-01；清单未变） |
| 后端路线 | **方案 A：WorkBuddy 云服务**（托管 PostgreSQL + 文件存储 + 登录），用户已确认 |
| 云环境 | ✅ **已激活（新应用）**：「家庭聚餐点单」`wbapp_puMEsbiCA4kHG3E9E0gGhE`（active / normal / assigned）；`endpoint = https://mp-api.app.workbuddy.host`，`publishableKey` 已切到新应用并写入 `miniprogram/utils/cloud-config.js`。旧应用 `wbapp_e8Y1cNYFIW2bMmazzX7PAl` 属其他账号、无权访问，其业务数据已导出重建，详见 `docs/云端重建_执行记录.md` |
| D1 数据层 | ✅ 10 张表（PRD 9 张 + `analytics_events`）+ 9 条 RLS SELECT 策略 + 13 个函数（业务 RPC 7：`app_login`/`submit_order`/`generate_shopping_list`/`delete_meal`/`restore_meal`/`delete_account`/`track_event`；辅助判定 5；内部 `gen_invite_code` 1）；客户端 `authenticated` 仅 SELECT，写操作全部走 SECURITY DEFINER RPC；SQL 事务级越权/锁单/折算/保护/软删/注销/埋点测试通过（详见 `docs/D1_数据层与权限映射.md`） |
| D1 客户端 | ✅ `utils/cloud.js`（单例 + 诊断适配）、`utils/analytics.js`、首页（隐私弹窗 → 登录 → 头像昵称 → 我的家庭空态）、隐私页（含注销）；npm 构建 SDK `0.1.4-dev.7a7e653.202612091055` 通过 |
| 登录 | ✅ 已打通（用户 23:24 完成小程序绑定）：`wx.login → signInWithWechat` 成功，`analytics_events` 写入 `login`（`user_id = wx:oXbhPxpJfMzirvS0kjhW2E90YYak`），`users` 建档；`reLaunch` 会话恢复直接进首页；失败分支正确停在「登录失败 / 重试登录」 |
| 运行态权限与资料 | ✅ 真实 JWT：首页 `families` 查询返回 `[]` 空态（RLS 读放行）；`from('families').insert` 被拒 `DATABASE_42501`；昵称保存 `users.nickname = '云上小家'`（`app_login` upsert） |
| 图片上传（T-10 已解除） | ✅ D13（2026-12-21）：SDK `0.1.4` 仍不支持二进制 body，改用原生 `wx.request` ArrayBuffer 直传 `/.cloud/storage/object/runtime/<path>`（实测 200）+ SDK `createSignedUrl`/`remove`；`utils/storage.js` 封装选图→压缩（长边≤1280、≤500KB，最多 6 次）→内容安全→上传→签名→清理；`dishes.image_url` 存对象 path（契约 v1.1）；模拟器实测上传/签名/`getImageInfo` 解码/删除后失效/越权路径/坏文件/本地 mock 中转拦截 |
| F-52 图片内容安全（A 方案） | ✅ 云托管已部署且真机联调闭环（2026-12-21 14:58）：`utils/content-check.js` + `server/content-check-relay/`（零依赖 Node 中转微信 `img_sec_check`）；微信云托管 `content-check-relay`（环境 `prod-d1guwt0mtaac044da`、端口 80、版本 005）启动 `mock=false creds=true`、`/health {"ok":true,"mock":false}`；502 根因（开放接口服务自签证书劫持）已通过关闭该开关解决；真机上传走私有链路 `wx.cloud.callContainer` 免配域名并实测通过，公网直连仅模拟器兜底、两者皆不可用 fail-closed（详见 `docs/F52_云托管配置核对清单.md`、`docs/F52_联调记录.md`）。剩余用户侧：默认公网域名 12-22 11:59 续期或绑自定义域名、生产绑自定义域名+HTTPS；换正式 AppID 后需在 WorkBuddy 应用卡重新绑定建档 |
| 头像上传 | 🟨 通道已就绪（同上 `utils/storage.js`），F-01 使用微信官方头像昵称填写能力，头像文件上传非 P0 必需；如需上传可复用同一工具 |
| 小程序骨架 | ✅ `miniprogram/` 基于内置模板 `workbuddy-native-basic@1.0.0`，9 个文件 sha256 与 manifest 全部一致（展开过程见下） |
| 微信开发者工具 | ✅ 已接通：`D:\微信web开发者工具`（v2.02.2612010），服务端口开（22818），已登录，skill v0.3.16；模拟器验证隐私弹窗 / 同意 / 拒绝 / 登录失败态 / 登录成功 / 会话恢复 / 昵称保存 |
| 小程序 AppID | ✅ 当前正式小程序：**`wxf37a2696788d5b07`**（2026-12-21 用户新注册正式小程序，已写入 `miniprogram/project.config.json`；历史依次为 `wx7f4cf718beb0cea0` → 测试号 `wx8bf6454572e6bffa`，均以工程当前值为准）；projectname `family-meal-order`，本地 `urlCheck:false`；真机/体验版前需配置 request 合法域名 `https://mp-api.app.workbuddy.host`；换正式 AppID 后需在 WorkBuddy 应用卡重新「绑定已有小程序」并重新登录建档 |
| 版本基线 | ✅ git 已初始化，`a0eb768` + tag `v0.1.0-baseline`；**D1 完成：tag `v0.1.0-d1`；S1 完成：tag `v0.1.0-s1`；S2 完成：tag `v0.1.0-s2`；S3 完成：tag `v0.1.0-s3`**（已忽略 node_modules / miniprogram_npm / project.private.config.json / .workbuddy） |
| 规则与图片单测 | ✅ `miniprogram/utils/rules/`（30 项）+ `tests/unit/*.test.js`（含 rules 层与 image-rules / content-relay / content-check-client / dish-validate / step-validate / s3-menu-ui / recommend / order-ui / ingredient-category / shopping-ui 等）：`node --test tests/unit/*.test.js` → **161 tests / 150 pass / 0 fail / 11 todo**（S5 新增 ingredient-category 15 + shopping-ui 13 全过；待办 todo 为服务端越权 10 条 + 并发 1 条，已在 SQL 事务测试中覆盖对应断言） |
| 测试 / 上线方案 | ✅ 已出：`docs/测试保障方案_v1.0.md`、`docs/上线发布方案_v1.1_体验版优先.md` |
| **S1 数据层** | ✅ `meal_members.removed_at`；`can_view_meal` / `is_meal_manager` 按 S1 口径调整；新增 21 个 RPC（家庭：`create_family`、`preview_family_invite`、`join_family`、`reset_family_invite_code`、`remove_family_member`、`transfer_family_owner`、`leave_family`、`get_family_home`、`list_family_meals`；聚餐：`create_meal`、`update_meal`、`set_meal_status`、`archive_meal`、`sweep_meals`、`preview_meal_invite`、`join_meal`、`get_meal_detail`、`remove_meal_member`、`transfer_meal_owner`、`reset_meal_invite_code`、`list_deleted_meals`）+ 改造 `delete_meal`/`restore_meal`/`submit_order`/`generate_shopping_list`；4 组 SQL 事务测试（FAMILY/MEAL/STATE/ORDER_GATE）全通过且回滚零残留 |
| **S1 客户端** | ✅ 7 个新页面：`family/create`（P-02）、`family/home`（P-03）、`family/members`（P-05）、`meal/create`（P-10）、`meal/edit`、`meal/home`（P-11）、`join/join`（P-04，直达隐私门 + 家庭/聚餐邀请确认）；共享工具 `utils/rpc.js`（错误码→中文文案）、`utils/format.js`、`utils/session.js`；首页接入家庭点击/创建入口/懒归档 `sweep_meals`；`app.wxss` 抽共享样式并覆盖微信 button 默认宽度 |
| **S1 验证** | ✅ 模拟器 24 步端到端：创建家庭 → 家庭主页 → 成员管理（移除弹窗）→ 创建聚餐 → 编辑 → 结束点单（弹窗）→ 编辑被拒 → 重开 → 归档 → 重开被拒 → 删除 → 最近删除恢复 → 重置邀请码 → 旧码失效 → 直达隐私门 → 加入家庭/加入聚餐（临时第二用户行，验证后已清理）→ 只读/失效/已删/非家庭分支 → 分享路径；埋点 `family_create`/`meal_create`/`family_join`/`meal_join`/`join_fail` 落库；详见 `docs/S1_家庭与聚餐_验收记录.md` |
| **S1 遗留与 T-10** | S1 遗留（不阻塞）：真机/体验版与真实第二账号运行态（需配置 request 合法域名）；TC-MEAL-010 真并发压测（留待 S4）；原生模态框确认按钮自动化点击受限（确认分支由页面方法直调验证）。**T-10 已解除**（见上）；新增待办：`shared/` 跨账号签名读权限待真实第二账号复验；真实 5MB 相册图压缩与选图器待真机；TC-NET-004 无百分比进度（原生 `wx.request` 无进度回调，仅上传中态+失败可重试） |
| **S2 并行准备（2026-12-21，契约 v1.1）** | ✅ `docs/S2_菜品库与步骤_接口契约_v1.0.md`（内部 v1.1：5 RPC / 19 错误码 / 路由 / 埋点 / **`imageUrl` 存存储 path 校验 + §2.5 图片口径**）与 `docs/多AI并行开发_任务分工_v1.0.md`（4 车道 + 5 份任务卡 `docs/tasks/`）；`app.json` 已注册 4 个菜品路由；`utils/rpc.js` 已补 S2 错误码文案；家庭主页已加「进入菜品库」入口；主控预埋图片上传与 F-52 中转工具 |
| **S2 数据层（L1）** | ✅ `db/migrations/s2_01~06_*.sql`（5 个 SECURITY DEFINER RPC + ACL）、`db/tests/s2_{core,validate,perm,limit}_test.sql`、`db/README.md`；函数 34→39，4 组 SQL 事务测试全 PASS，测试后净增 0 |
| **S2 客户端（L2/L3）** | ✅ `pages/dish/{library,edit,detail,steps}.*` 四页实现；`utils/dish-validate.js`（20 项单测）/ `utils/step-validate.js`（16 项单测）；F-14 图片上传/预览/替换清理（`utils/storage.js`）、菜品与步骤乐观锁、`step_view`/`step_save_fail` 埋点；L2 因 429 失败由主控接管复核（见 `docs/S2_L2_交接与补验记录.md`） |
| **S2 验收（L4）** | ✅ `docs/S2_菜品库与步骤_验收记录.md`：13 步端到端 + 17 张截图，TC-DISH-001~005/007/009 通过，006/008/TC-NET-004 部分验证，无阻断缺陷；测试家庭与云存储对象已清理，演示家庭 #11 原样 |
| **S3 数据层** | ✅ `db/migrations/s3_01~05_*.sql`：`add_meal_dish`/`remove_meal_dish`/`sync_meal_dish_snapshot`/`list_meal_menu` 4 个 SECURITY DEFINER RPC + ACL（函数 39→43；无新增表/列/RLS，未改 S1/S2 既有函数）；`db/tests/s3_{core,lock,perm,snapshot,validate}_test.sql` 5 组事务测试主控实跑全 PASS、回滚净增 0 |
| **S3 客户端** | ✅ P-10 `pages/meal/menu.*`（列表/快照步骤只读展开/同步最新/移出/锁单提示）、P-11 `pages/meal/dish-picker.*`（复用 `list_dishes` 分页/分类/搜索，已在菜单置灰）；`utils/rpc.js` 补 `MENU_LOCKED`/`DISH_NOT_IN_MENU` 文案；聚餐主页「管理菜单」入口；`tests/unit/s3-menu-ui.test.js` 11 项 |
| **S3 验收** | ✅ `docs/S3_菜单快照与锁定_验收记录.md`：主控独立复跑 5 组 SQL 全 PASS + 只读核对（43 函数/ACL/9 策略/11 表/残留 0/#11 原样）+ 模拟器真实 UI 端到端 11 步（加菜 → 步骤只读 → 库改快照不漂移 → 同步 → 首单锁单 → 旧菜 `MENU_LOCKED` → 锁后加新菜 → 移出）；临时家庭 #40/聚餐 #27、#28/菜品 #718、#719 已清理；未验证项见验收记录第六节 |
| **S4 点单与汇总** | 🟨 **代码 + 本地验证 + 新应用数据层部署/SQL 测试通过；端到端待实测**。契约 `docs/S4_点单与汇总_接口契约_v1.0.md` 冻结；4 个 RPC 迁移 + ACL + 1 组 SQL 事务测试落盘并已在 `wbapp_puMEsbiCA4kHG3E9E0gGhE` 实跑；选菜页 `pages/order/pick` + 我的点单 `pages/order/mine` + 汇总页 `pages/summary/summary` + 推荐/UI 纯函数 + S5/S6 路由占位；`app.json` 加 5 路由无 tabBar、`rpc.js` 补 3 错误码、聚餐详情加点单入口。本地实跑：单测 133/122/0/11（S4 新增 20 项全过）、WXML/WXSS 全编译通过、整页编译 console 无错。云端实跑：`s4_01`~`s4_05` 全成功、函数 43→47、`s4_core_test.sql` 返回 `S4_CORE_PASS` 且回滚零残留、#11 原样。**待办**：模拟器端到端 / 双账号合并 / 首单锁菜单 / closed 只读，详见 `docs/S4_点单与汇总_验收记录.md` |
| **S5 采购清单** | 🟨 **代码 + 本地验证完成，云端部署与端到端验收待办**（不提前打 tag）。契约 `docs/S5_采购清单_接口契约_v1.0.md` 冻结（D-S5-1~D-S5-9：不改表结构/不扩单位枚举/折算规则复用/手动调类仅本页展示态/`pendingUpdate` 实时比对不新增列）；4 个 RPC 迁移（`get_shopping_list`/`update_shopping_item`/`add_manual_item`/`delete_shopping_item`，函数 47→51）+ ACL + `db/tests/s5_core_test.sql` 落盘；`utils/ingredient-category.js`（465 词条 7 类词典 + 分组）、`utils/shopping-ui.js`（来源标签/统计/校验/页面态纯函数）、`pages/shopping/shopping.*` 重写为按类别分组的外卖清单式页面（勾选/改量/增删/生成/重生成/F-41 提示条/空态/archived 只读/closed 可写不可生成）、`rpc.js` 补 5 错误码、汇总页"采购清单"出口改为真跳转；本地实跑：单测 **161/150/0/11**（S5 新增 28 项全过、S1~S4 零回归）、`node --check` 5 JS 全 OK、`shopping.json` 解析 OK、WXML 标签配对 0 错。**待办**：本会话无云数据库写权限（`does not belong to caller`），5 条迁移 + SQL 测试 + 只读核对 + 模拟器端到端与 WXML/WXSS 编译须主控在有权限环境执行，详见 `docs/S5_采购清单_验收记录.md` |

## 目录

```
2026-12-21-11-00-52/
├─ docs/                        # 冻结文档与配置（AI 只读；改口径必须走变更）
│  ├─ AI开发配置与技能建议.md
│  ├─ PRD_v1.1_范围冻结版.md
│  ├─ 测试保障方案_v1.0.md
│  ├─ 上线发布方案_v1.1_体验版优先.md
│  ├─ 家庭聚餐点单小程序_产品评审报告.md
│  ├─ 项目档案.md
│  ├─ 项目指令定稿_v1.0.md
│  ├─ P0任务清单_v1.0.md
│  ├─ D1_数据层与权限映射.md      # 表/RLS/RPC、25 行权限矩阵对照、验证记录、S1 增量
│  ├─ S1_家庭与聚餐_验收记录.md   # S1 新增：RPC 表、权限对照、SQL 测试、模拟器 24 步、TC 对照
│  ├─ S2_菜品库与步骤_接口契约_v1.0.md   # S2 冻结契约：5 RPC / 校验归一化 / 错误码 / 路由 / 埋点
│  ├─ S2_菜品库与步骤_验收记录.md   # L4 独立验收：13 步 + 17 截图 + TC 对照
│  ├─ S2_L2_交接与补验记录.md     # L2 因 429 失败后主控接管复核的证据与交接
│  ├─ S3_菜单快照与锁定_接口契约_v1.0.md   # S3 冻结契约：4 RPC / 快照归一化 / 冻结语义 / 错误码
│  ├─ S3_菜单快照与锁定_验收记录.md   # S3 主控独立验收：5 组 SQL + 模拟器 11 步 + TC 对照
│  ├─ S4_点单与汇总_接口契约_v1.0.md   # S4 冻结契约：4 RPC / 三页 / 错误码 / 降级路径 / 口径澄清
│  ├─ S4_点单与汇总_验收记录.md   # S4：本地通过 + 新应用 SQL 测试通过 + 端到端待实测（不虚构）
│  ├─ S4_旧环境导出与重建方案.md   # 归属校验失败后的导出/重建方案（历史路径）
│  ├─ 云端重建_执行记录.md       # 新应用实际恢复明细：11 表/43+4 函数/9 策略/ACL/9 行数据/测试/交接
│  ├─ S5_采购清单_接口契约_v1.0.md   # S5 冻结契约：4 RPC / 页面契约 / 纯函数 / D-S5-1~9
│  ├─ S5_采购清单_验收记录.md   # S5：本地实跑通过 + 云端待实测清单（不虚构）
│  ├─ 外卖式点单UI规划_v1.0.md    # S4/S5/S6 三件套定稿（菜品卡第二行/底部条/采购分组）
│  ├─ F52_云托管配置核对清单.md / F52_联调记录.md / F52_部署方案.md   # F-52 云托管中转部署与联调
│  ├─ 跨账号签名复验记录.md       # T5 真实双账号：核心 #2 闭环，#3 存储层不鉴权残余风险
│  ├─ 多AI并行开发_任务分工_v1.0.md     # 4 车道所有权矩阵、不干扰红线、闸门、后续阶段预留
│  ├─ tasks/                    # S2/S3/S4 各 AI 任务卡（S2_00~04、S3_00~02、S4_PRE/00/01，整份投喂）
│  └─ 开发启动_D1_scaffold指令与验收检查点.md
├─ db/                          # 数据层 AI 专属：migrations/ S2 5 + S3 4 + S4 4 + S5 4 个 RPC 与 ACL；tests/ S2 4 + S3 5 + S4 1 + S5 1 组回滚测试（47→51 函数）
├─ miniprogram/                 # 小程序工程（原生）
│  ├─ app.js / app.json / app.wxss / project.config.json / sitemap.json
│  ├─ pages/index/              # 首页：隐私弹窗 → 微信登录 → 头像昵称 → 我的家庭（列表/空态）
│  ├─ pages/family/             # 创建家庭、家庭主页（邀请/菜品库入口/聚餐列表/最近删除）、成员管理（S1）
│  ├─ pages/dish/               # 菜品库（S2 已实现）：library 列表 / edit 编辑（含 F-14 图片）/ detail 详情 / steps 步骤编辑
│  ├─ pages/meal/               # 创建聚餐、编辑聚餐、聚餐主页（S1）+ menu 菜单管理 / dish-picker 选菜（S3）
│  ├─ pages/order/              # S4：pick 选菜页（分类锚点/缩略图放大/做过次数/底部条）+ mine 我的点单
│  ├─ pages/summary/            # S4：点单汇总（按菜/按人切换，只读合并视图）
│  ├─ pages/shopping/           # S5：采购清单页（按配料类别分组、勾选/改量/增删/生成/重生成提示、空态与只读态）
│  ├─ pages/kitchen/            # S6 厨房模式路由占位（功能未交付）
│  ├─ pages/join/               # 邀请加入确认页：家庭/聚餐、隐私门、失效/移除/非家庭/只读分支（S1）
│  ├─ pages/privacy/            # 隐私保护指引 + 注销账号入口
│  ├─ utils/cloud.js            # 云 SDK 单例（publicConfig 初始化 + 诊断适配）
│  ├─ utils/cloud-config.js     # 公开配置（endpoint / publishableKey / contentCheckEndpoint / contentCheckToken）
│  ├─ utils/analytics.js        # 埋点统一入口（track_event RPC）
│  ├─ utils/rpc.js              # RPC 封装 + 错误码→中文文案（S1，含 S2/S3/S4/S5 错误码，S5 补 SHOPPING_*/INVALID_SHOPPING_* 5 码）
│  ├─ utils/recommend.js        # S4 推荐道数纯函数 clamp(round(n*1.25),2,15) + 推进文案（11 项单测）
│  ├─ utils/order-ui.js         # S4 点单/汇总 UI 纯函数（9 项单测）
│  ├─ utils/ingredient-category.js  # S5 配料类别词典映射（7 类 / 465 词条，具体词优先、泛词兜底、未命中归"其他"）+ 分组（15 项单测）
│  ├─ utils/shopping-ui.js      # S5 采购 UI 纯函数（来源标签/归一化/分组 override/权限与只读态/统计文案/前端校验，13 项单测）
│  ├─ utils/format.js           # 时间/状态徽标/首字头像格式化（S1）
│  ├─ utils/session.js          # 隐私同意标记 + 直达页静默登录（S1）
│  ├─ utils/image-rules.js      # 图片类型/压缩计划/存储路径/ArrayBuffer 判定纯函数（T-10）
│  ├─ utils/storage-errors.js   # 上传/存储/内容安全错误码中文文案（T-10）
│  ├─ utils/storage.js          # 选图→压缩→内容安全→原生二进制直传→签名→清理（T-10）
│  ├─ utils/content-check.js    # F-52 客户端内容安全适配（中转调用；dev 未配置放行，trial/release fail-closed）
│  ├─ utils/dish-validate.js    # 菜品表单纯校验（L2；20 项单测）
│  ├─ utils/step-validate.js    # 步骤纯校验与增删改排序（L3；16 项单测）
│  └─ utils/rules/              # 纯函数规则层（purchase / meal-state / snapshot / permission）
├─ server/
│  └─ content-check-relay/      # F-52 内容安全中转（零依赖 Node：微信 img_sec_check，token 缓存/刷新/mock，含 README）
├─ tests/
│  ├─ README.md
│  ├─ unit/                     # 纯函数/中转单测（161 tests / 150 pass / 0 fail / 11 todo；含 dish-validate 20 + step-validate 16 + image-rules 9 + content-relay 9 + s3-menu-ui 11 + content-check-client 7 + recommend 11 + order-ui 9 + ingredient-category 15 + shopping-ui 13）
│  └─ smoke/                    # 提测冒烟清单（9 步）
├─ scripts/
│  ├─ demo-data.js              # 演示数据（演示家庭 / 3 道菜 / 2 条点单）
│  ├─ seed-demo-family.js       # 演示数据写入脚本（骨架，待 S2 菜品 RPC 落地后接入）
│  └─ db-export/                # 旧环境导出重建工具：一键导出 SQL / DO 块包装 / COPY→INSERT

├─ .workbuddy/memory/           # 项目指令（MEMORY.md）与工作日志
└─ README.md
```

## 怎么继续

1. **当前阶段 S5 采购清单（F-36~F-41/F-44，代码 + 本地验证完成，云端待实测）**：S0~S3 已完成（tag `v0.1.0-d1` → `v0.1.0-s1` → `v0.1.0-s2` → `v0.1.0-s3`，P0 累计验收通过 26/44）。S4 与 S5 均已落盘：S4 = 契约 v1.0 + 4 个 RPC 迁移 + ACL + `s4_core_test.sql` + 选菜页/我的点单/汇总页 + 推荐/UI 纯函数；S5 = 契约 v1.0 + 4 个 RPC 迁移（函数 47→51）+ ACL + `s5_core_test.sql` + `ingredient-category.js`/`shopping-ui.js` + 采购清单页 + `rpc.js` 5 错误码 + 汇总页采购出口真跳转；本地单测 **161/150/0/11**（S4 新增 20 + S5 新增 28 全过）。**下一步**：S4 已在新应用 `wbapp_puMEsbiCA4kHG3E9E0gGhE` 部署完成（`s4_01`~`s4_05` 全成功、`s4_core_test.sql` 返回 `S4_CORE_PASS`、函数 43→47、回滚零残留；重建过程见 `docs/云端重建_执行记录.md`），剩余 S4 模拟器端到端待实测；随后按序部署 S5（`db/migrations/s5_01`~`s5_05` → `db/tests/s5_core_test.sql` 期望 `S5_CORE_PASS`，函数 47→51）并做只读核对与端到端（S4 见 `docs/S4_点单与汇总_验收记录.md`，S5 见 `docs/S5_采购清单_验收记录.md`），全部通过后分别打 `v0.1.0-s4`、`v0.1.0-s5` tag。**注意**：旧应用 `wbapp_e8Y1cNYFIW2bMmazzX7PAl` 属其他账号（归属校验失败），已改用新应用；不虚构未执行的端到端结论。E-02 派生 T1~T6 已收口（T5 核心 #2 通过、#3 残余风险）；F-52 中转已部署且真机联调闭环。
2. **真机 / 体验版域名**：微信公众平台 → 开发管理 → 开发设置 → 服务器域名，把 `https://mp-api.app.workbuddy.host`（以及 F-52 部署后的中转域名）加入 request 合法域名（开发者工具本地用 `urlCheck:false`，仅在模拟器有效）。
3. **F-52 中转部署（待用户/主控）**：按 `server/content-check-relay/README.md` 公网部署（`WX_APPID`/`WX_APPSECRET` 仅服务端环境变量）→ 回填 `miniprogram/utils/cloud-config.js` 的 `contentCheckEndpoint`（可选 `contentCheckToken` 对应 `RELAY_TOKEN`）→ 合法域名 → 真机/体验版实测官方检测通过与拒绝。
4. **读文档**：`docs/S1_家庭与聚餐_验收记录.md`（S1 RPC/权限/验证）、`docs/D1_数据层与权限映射.md`（表/RLS/RPC、25 行权限对照）与 `docs/项目指令定稿_v1.0.md`。
5. **纯函数单测**：`node --test tests/unit/*.test.js` → 161 tests / 150 pass / 0 fail / 11 todo。
6. **本地验证工程**：`D:/微信web开发者工具/wechatide.cmd -c WorkBuddy simulator_refresh --project "P:/Program Files/2026-12-21-11-00-52/miniprogram"`。

## 骨架展开说明（环境偏差记录）

内置展开工具 `workbuddy_miniprogram_scaffold` 报 `template_unavailable: 模板文件哈希不匹配 app.js`。排查结论：本机安装的模板文件是 CRLF 换行，manifest 的 sha256 按 LF 计算（已实测：LF 归一化后的 `app.js` 哈希与 manifest 完全一致）。处理：按模板 `manifest.json` 逐文件展开并做 LF 归一化写入 `miniprogram/`，9/9 文件哈希校验通过——等价于展开工具的成功结果，未手造任何基础文件。换机或修复安装后应重新用工具展开对齐。

## 相关文档

- 范围口径：`docs/PRD_v1.1_范围冻结版.md`
- 决策与债务：`docs/项目档案.md`（D1~D18、E-01/E-03/E-04、T-01~T-10；T-10 已解除）
- F-52 云托管中转：`server/content-check-relay/README.md`、部署与联调 `docs/F52_部署方案.md` / `docs/F52_云托管配置核对清单.md` / `docs/F52_联调记录.md`
- T5 跨账号签名复验：`docs/跨账号签名复验记录.md`（真实双账号核心 #2 通过、#3 残余风险）
- D1 数据层与权限：`docs/D1_数据层与权限映射.md`
- S1 家庭与聚餐验收：`docs/S1_家庭与聚餐_验收记录.md`
- S2 接口契约（冻结）：`docs/S2_菜品库与步骤_接口契约_v1.0.md`
- S2 独立验收：`docs/S2_菜品库与步骤_验收记录.md`；L2 中断交接：`docs/S2_L2_交接与补验记录.md`
- S3 接口契约（冻结）：`docs/S3_菜单快照与锁定_接口契约_v1.0.md`；主控独立验收：`docs/S3_菜单快照与锁定_验收记录.md`
- S4 接口契约（冻结）：`docs/S4_点单与汇总_接口契约_v1.0.md`；验收记录：`docs/S4_点单与汇总_验收记录.md`（本地通过 + 新应用 SQL 测试通过 + 端到端待实测）
- S5 接口契约（冻结）：`docs/S5_采购清单_接口契约_v1.0.md`；验收记录：`docs/S5_采购清单_验收记录.md`（本地通过 + 云端待实测）
- **S4 云端解锁与重建**：`docs/S4_旧环境导出与重建方案.md`（归属校验失败与历史方案）、`docs/云端重建_执行记录.md`（新应用实际恢复结果、错误与未完成交接）
- 多 AI 并行分工与任务卡：`docs/多AI并行开发_任务分工_v1.0.md`、`docs/tasks/`
- 测试：`docs/测试保障方案_v1.0.md`（67 条用例、门禁 G-01~G-12）
- 发布：`docs/上线发布方案_v1.1_体验版优先.md`（体验版当天可发；正式版升级见附录 A）
