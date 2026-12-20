# 开发启动 · D1 指令与验收检查点（方案 A）

| 项 | 内容 |
|---|---|
| 日期 | 2026-12-20 |
| 依据 | `docs/PRD_v1.1_范围冻结版.md`（已签字）、`docs/P0任务清单_v1.0.md`（44 项）、`docs/项目指令定稿_v1.0.md`、`docs/测试保障方案_v1.0.md` |
| 当前路线 | 方案 A：微信小程序原生 + WorkBuddy 云服务（托管 PostgreSQL + 存储 + 登录） |
| 一句话状态 | **D1 已完成（2026-12-20 23:30，tag `v0.1.0-d1`）**：云服务已开通（`wbapp_e8Y1cNYFIW2bMmazzX7PAl`）；10 表 + 9 条 RLS + 13 函数、`utils/cloud.js`、隐私弹窗/隐私页/首页/埋点；用户绑定小程序后登录成功、会话恢复、`app_login` 建档、昵称保存、运行态 RLS 读/直写被拒均实测通过；唯一遗留 T-10：SDK 小程序端暂不支持二进制上传 → 头像上传暂未验证（见 1.7） |

---

## 一、今天已完成的（含偏差记录，必须知晓）

### 1.1 小程序骨架：已展开（内置工具报错，按模板校验展开）

- 调用内置展开工具 `workbuddy_miniprogram_scaffold`（目标 `miniprogram`）返回：
  `template_unavailable: 模板文件哈希不匹配 app.js`。
- 排查：本机安装目录里的模板文件是 **CRLF** 换行，manifest 的 sha256 按 **LF** 计算。实测 `app.js` 去掉 `\r` 后哈希 = manifest 中的 `9b623119…e4b7`，完全一致 → 是换行符环境问题，不是模板内容被改。
- 处理：按 `assets/templates/native-basic/1.0.0/manifest.json` 逐文件展开并做 LF 归一化写入 `miniprogram/`，**9/9 文件哈希校验通过**。没有手造 `project.config.json` / `app.json` / 首页等基础文件。
- 结果：`miniprogram/` = 模板 `workbuddy-native-basic@1.0.0` 基线（`appid: touristappid`、首页占位、loading/empty/error 三态示例）。业务页面从 D1 开始增量改。
- 换机/修复安装后，建议重新用内置工具展开一次对齐。

### 1.2 微信开发者工具：已确认安装（2026-12-20 22:30 更新）

- 用户提供路径 `D:\微信web开发者工具`；安装诊断 `compatible: true`，版本 **2.02.2612010**，入口 `D:\微信web开发者工具\wechatide.cmd`；当前进程在运行（窗口：项目列表）。
- CLI 目前不可用：`check_wechatide_status` 返回 `CONNECT_ERROR`（授权超时）。定位到本地设置 `security.enableServicePort = false` → **需在开发者工具「设置 → 安全设置」打开服务端口**，然后再跑 `wechatide auth -c WorkBuddy` 授权。
- IDE 自带 skill 版本 v0.3.16，agent 侧已下载 wechatide-skill v0.3.10（`~/.workbuddy/references/wechatide-skill`）；首次连接后按 `versionRelation` 从安装目录单向同步到 `equal`。

### 1.3 云服务：未开通 ⚠️

- 调用 `workbuddy_cloud_service { action: "inspect" }` → 本会话 0 个应用。
- 调用 `activate`（`applicationMode: create`、`appType: miniprogram`、`appName: 家庭聚餐点单`、`domainPrefix: family-meal-order`）→
  **返回 `declinedByUser: true`，message：“User chose not to enable cloud service; continue with a local implementation.”**
- 结论：**云环境没有创建**，没有 `publicConfig`（无 `endpoint` / `publishableKey`）。
- 因此现在**没有写** `miniprogram/utils/cloud.js` 或任何依赖云端运行时的代码（按 cloud-service 技能：未确认激活前不写云依赖代码；不使用匿名/本地假会话冒充）。

> 需要你决定：**重新发起开通**（在弹窗里点同意即可），还是**改走方案 B（微信云开发，原 PRD 路线）**，还是**先只做不依赖云端的纯函数与单测**（可立即开工，不阻塞）。

### 1.4 规则纯函数层：已落地（不依赖云环境，2026-12-20）

- 新增 `miniprogram/utils/rules/`：`purchase.js`（PRD §5.3 采购折算/合并/保护）、`meal-state.js`（§5.1 状态机/软删/归档）、`snapshot.js`（§5.2 快照与一致性校验）、`permission.js`（§3 25 行权限矩阵展示层）、`index.js`。
- 单测：`node --test tests/unit/*.test.js` → **30 通过 / 0 失败 / 11 todo**（todo = 10 条 TC-SEC 服务端越权 + TC-MEAL-010 并发，必须 DB 集成验证，未假装通过）。
- 实现口径（PRD 未写死处的取舍，已写入模块注释，需你复评确认）：
  1. 采购**先按菜品配料折算取整，再同名同单位合并**（跟 PRD §5.3 条目顺序）；
  2. `manual` 手动项与系统行同名同单位时**各自保留**、不合并覆盖；`checked/edited/deleted` 系统项无需求时也保留；
  3. 快照在 PRD 字段外**新增 `dietaryTags`**（过敏原随快照冻结，避免菜品库后续修改影响本餐提示）。

- **AppID 与原始ID**：用户提供的 `gh_6ccebcf63608`（小程序疑似原始ID）与 `gh_71c991c811ac`（公众号原始ID）**都不是 AppID**；IDE 新建项目表单里已填过候选 AppID `wx7f4cf718beb0cea0`（路径 `R:\家庭点菜系统`，空目录），待用户确认后写入 `project.config.json`。公众号不能当小程序 AppID 使用。

### 1.5 2026-12-20 22:47 用户确认后的进展（D9）

- 服务端口已由用户打开（`enableServicePort=true`，port 22818），开发者工具已登录（昵称"故中人"）。
- `wechatide` CLI 已连通：`versionRelation` 由 `agent_behind` 同步内置 skill 到 **v0.3.16** 后为 `equal`；`loginExpired: false`。
- 工程已在开发者工具打开并验证：`cli.bat open --project .../miniprogram` 成功；`simulator_open_page --page pages/index/index` 返回 `success: true`。
- **AppID 已确认**：`wx7f4cf718beb0cea0` → 写入 `miniprogram/project.config.json`（`projectname: family-meal-order`）；未写任何 AppSecret。
- git 基线：`.gitignore` 已建（排除 node_modules、project.private.config.json、.workbuddy 等）；`git init` + 提交 `a0eb768`（33 文件）+ tag **`v0.1.0-baseline`**。
- ⚠️ **用户明确：云服务暂时不开通** → `publicConfig` 不可用，D1（建表/RLS/RPC/登录/埋点）无法开工；未写任何云依赖代码。
- 待用户选定恢复路线：
  - **A 等待**：开通云服务后再开工 D1（零返工，周期顺延）。
  - **B 先做页面层**：页面/交互 + `services/` 接口按 PRD 先写，服务适配器留空并显式报"云服务未接入"，云端开通后只补适配器；可先在模拟器看静态页面，真机联调仍需云。
  - **C 改方案 B（微信云开发）**：不依赖 WorkBuddy 云服务，但需重写数据层设计（云函数/云数据库/安全规则）并需在微信侧开通云开发环境。

### 1.6 2026-12-20 22:55~23:10 云服务开通 + D1 基座落地（D10）

- **云服务**：用户确认后激活成功 → 应用「家庭聚餐点单」`wbapp_e8Y1cNYFIW2bMmazzX7PAl`（`activated: true`、`lifecycleState: active`、`billingStatus: normal`）；`endpoint = https://mp-api.app.workbuddy.host`、`publishableKey` 写入 `miniprogram/utils/cloud-config.js`（仅公开值，服务端密钥未落仓库/日志）。`inspect` 另显示 LLM 默认开启（`accessMode: anonymous` / `followMode: authenticated`）——本项目 P0 不使用 LLM，未做任何改动。
- **依赖与构建**：`miniprogram/package.json` 增 `@tencent-ai/workbuddy-cloud-sdk: dev` → 实装 `0.1.4-dev.7a7e653.202612091055`；`build_npm` 生成 `miniprogram_npm/.../miniprogram.js`（171206 B，含 `createMiniProgramWorkBuddyCloud`）；`utils/cloud.js` 单例（`createMiniProgramWorkBuddyCloud` + `createDiagnosticWx(wx)`），页面不直接调 fetch。
- **数据层（详见 `docs/D1_数据层与权限映射.md`）**：10 张表（PRD 9 张 + `analytics_events`）、9 条 RLS SELECT 策略、13 个函数（辅助判定 5 + 业务 RPC 7 + 内部 `gen_invite_code`）；`authenticated` 对 9 张业务表**仅 SELECT**，无任何 INSERT/UPDATE/DELETE 授权；写操作只能走 SECURITY DEFINER RPC（`app_login`、`submit_order`、`generate_shopping_list`、`delete_meal`、`restore_meal`、`delete_account`、`track_event`）。
- **测试（SQL 事务级，DO 块内切角色 + `request.jwt.claims`，结尾回滚，库内净增 0 行）**：访客读/写被拒、跨家庭读不可见 + `FAMILY_MISMATCH`、成员调管理 RPC → `FORBIDDEN`、前端直写敏感表 → `42501`；首单锁菜单 `menu_locked=true`、重复 upsert 不增行、`closed/archived` → `MEAL_LOCKED`、数量 0/21 → `INVALID_QUANTITY`、不在菜单 → `DISH_NOT_IN_MENU`；采购折算（五花肉 1250g / 鸡蛋 1 个 / 盐 适量 NULL / 蒜 4 个）与重生成保护（手改/勾选/已删/手动项保留、无需求未保护项移除）；`closed` 重新生成 → `MEAL_LOCKED`、`open` 重新生成成功；软删 7 天内恢复、超期 `RESTORE_EXPIRED` 物理清理；注销规则（Owner → `TRANSFER_OWNER_FIRST`，成员 → 清资料退出家庭）；埋点匿名/登录写入、非法事件名拒绝、超大 props 归一 `{}`。
- **模拟器（v2.02.2612010 / 基础库 3.18.2）**：首启隐私弹窗 →「同意并继续」→ `privacy_agree`、`login_fail` 落库（`user_id NULL`）；「不同意」→ 不发起登录、无新埋点、停留在阻断页；登录 `wx.login → signInWithWechat` → **403 `access_denied「小程序未授权给 WorkBuddy」`** → 页面进入「登录失败 / 重试登录」态（符合 PRD 5.7 未登录分支）。截图：`.workbuddy/sim_d1_consent.jpg`、`sim_d1_login_error.jpg`、`sim_d1_declined.jpg`。
- **取舍（待复评）**：① `track_event` 对 `anon` 开放（仅 INSERT，`user_id` 归一为 NULL；为满足门禁第 4 条失败埋点可查，见 T-09）② `generate_shopping_list` 仅 `open` 可调用（对齐 PRD 5.1 closed 允许清单）③ `can_view_meal` 按「所属家庭在册成员」判定（对齐 D1 与权限矩阵 #12）④ 受保护采购项与新值同名同单位时保留原项不合并。
- **当前阻塞与解阻**：① 在 WorkBuddy 打开「家庭聚餐点单」应用卡预览面板 → 右上角「分享」→「绑定已有小程序」→ 小程序管理员微信扫码授权 `wx7f4cf718beb0cea0`；核对云服务管理页「微信登录」开关为开启 → 我重试模拟器登录，完成 D1 剩余验收（登录成功、`getSession` 恢复、`app_login` 建档、家庭列表、头像上传/签名 URL）② 真机/体验版需在微信公众平台把 `https://mp-api.app.workbuddy.host` 加入 request 合法域名（本地 `urlCheck:false` 仅模拟器有效）。

### 1.7 2026-12-20 23:24~23:35 绑定小程序 + D1 收尾验收（D11）

- **绑定**：用户 23:24 回复「已绑定小程序」→ 模拟器重试登录成功：`wx.login → signInWithWechat` 建立会话 → `app_login` 建档 → `analytics_events` 写入 `login`（`user_id = wx:oXbhPxpJfMzirvS0kjhW2E90YYak`），`users` 1 行（`created_at 23:21:04`，说明 23:21 已首次成功）。
- **AppID 变更（重要）**：`miniprogram/project.config.json` 的 `appid` 在 23:21:00（绑定流程）被自动从 `wx7f4cf718beb0cea0` 改为 **`wx8bf6454572e6bffa`**；登录时客户端用 `wx.getAccountInfoSync().miniProgram.appId` 取到的是新值，且登录成功 → 以 **`wx8bf6454572e6bffa`** 为当前绑定的小程序。`wx7f4cf718beb0cea0` 不再使用（用户如有异议请告知）。真机/体验版配置合法域名时需用新 AppID 登录微信公众平台。
- **会话恢复**：保留存储 `reLaunch` 直接进首页（无隐私弹窗/无失败态，`sim_d1_session_restore.jpg`）；23:28:31 冷启动再次 `login` 成功、无 `login_fail`。
- **资料**：昵称输入框 +「保存」→ `app_login` → `users.nickname = '云上小家'`，UI 同步为「云上小家」/ 头像首字「云」（`sim_d1_nickname_saved.jpg`）。
- **运行态权限**：首页 `families` 查询登录态返回 `[]` → 空态正常（RLS 合法读放行）；页面上下文 `from('families').insert(...)` → `DATABASE_42501 permission denied for table families`（直写被拒）。
- **平台限制 T-10（新增）**：当前 SDK（dev `0.1.4-dev.7a7e653.202612091055` 与 npm latest `0.1.4` 均已核对）小程序 `createMiniProgramFetch` 仅支持字符串 body → `cloud.storage.upload(path, ArrayBuffer)` 报 `暂不支持非字符串 body（ArrayBuffer/FormData 待补）`；且 `metadata` 选项会走 `btoa`（小程序无此全局）→ 已去掉 `metadata` 传参。**头像上传 / `createSignedUrl` 显示未验证**，代码保留失败提示，待 SDK 支持后补验；不影响 D1 其余验收。
- **文档/提交**：`docs/D1_数据层与权限映射.md` §6/§7 已更新；提交后打 tag `v0.1.0-d1`；`tests/unit` 保持 30 通过 / 0 失败 / 11 todo。

---

## 二、D1 开工前你要做的 3 件事

| # | 事项 | 状态与说明 |
|---|---|---|
| 1 | **云服务**（方案 A 前提） | ✅ 已开通（2026-12-20 22:55，`wbapp_e8Y1cNYFIW2bMmazzX7PAl`，active / normal），D1 已据此开工并落地主体（见 1.6） |
| 2 | **微信开发者工具** | ✅ 已接通：服务端口 22818、已登录（故中人）、skill v0.3.16；`cli open`、`simulator_open_page`、`simulator_refresh`、`automation_evaluate`、`automation_element_action`、`simulator_screenshot` 均已实测 |
| 3 | **小程序 AppID 与绑定** | ✅ 已完成：绑定流程于 23:21 自动将 `miniprogram/project.config.json` 的 appid 改为 **`wx8bf6454572e6bffa`**（此前用户提供的 `wx7f4cf718beb0cea0` 被替换，以工程当前值为准）；用户 23:24 确认绑定完成，模拟器登录成功（见 1.7）。⚠️ 真机/体验版前仍需在微信公众平台（对应 `wx8bf6454572e6bffa`）把 `https://mp-api.app.workbuddy.host` 加入 request 合法域名（不要发 AppSecret） |

---

## 三、D1 开工指令（云服务开通后，新会话直接粘贴）

```text
按 docs/项目指令定稿_v1.0.md 与 docs/P0任务清单_v1.0.md 的 S0 阶段开工（D1：F-51、F-01、F-50、F-53 + 数据层）。

前提：云服务已激活，publicConfig 可用（endpoint / publishableKey）。先读 docs/PRD_v1.1_范围冻结版.md 第 3、5、6 节，docs/测试保障方案_v1.0.md 的 TC-FAM-001/002/010 与 TC-SEC-001~010，以及 cloud-service 技能（数据库/登录/存储的 code-generation 文档）。

本会话按顺序交付，每步先贴结果再进下一步：
1) 数据层设计（先给我看，再执行）：users / families / family_members / meals / meal_members / dishes / meal_dishes / orders / shopping_items 9 张表；字段按 PRD 第 6 节；列出唯一索引（orders 的 mealId+userId+dishId 等）与 CHECK（quantity 1~20、state 枚举、unit 枚举）。
2) 25 行权限矩阵逐行对照：每一行写明由「RLS 策略 / 约束 / 事务函数(RPC) / 前端只做展示」中的哪一项强制，哪些必须禁止前端直写。
3) 事务函数：首条订单 + menuLocked 快照冻结（同事务）；采购生成与重新生成（保护 manual/checked/edited/deleted）；软删与 7 天恢复。函数体不得跳过鉴权。
4) miniprogram/utils/cloud.js：从 publicConfig 读取 endpoint 与 publishableKey，用 @tencent-ai/workbuddy-cloud-sdk/miniprogram 的 createMiniProgramWorkBuddyCloud 初始化一次，含诊断适配；禁止写死 endpoint、禁止手写 fetch。
5) 页面只做：隐私协议弹窗/隐私页（P-16）、首页空态（P-01）、登录引导。头像昵称用官方填写能力。
6) 埋点：统一事件函数 + login 成功/失败事件（其余事件随模块补）。
7) 自检：逐条贴 TC 编号的通过/未通过清单；没跑过的写“未验证”，不许写通过。
```

> 若云服务暂时不开通：可继续开“纯函数会话”——规则层已落地 30 条单测通过、11 条 todo（10 条 TC-SEC + TC-MEAL-010 需 DB 集成）；剩余可先做的只有等云环境开通后的数据层/D1 页面。不写本地假数据层。

---

## 四、D1 验收检查点（全部满足才算 D1 完成；2026-12-20 23:35 状态：已通过，tag `v0.1.0-d1`）

- [x] 云服务已激活：`lifecycleState: active` / `billingStatus: normal`；`publicConfig` 已获取，`endpoint = https://mp-api.app.workbuddy.host`；`publishableKey` 属可公开值，随客户端 `utils/cloud-config.js` 入库；服务端密钥 / environment id 未落仓库、未进日志
- [x] 10 张表建成（PRD 9 张 + `analytics_events`），字段/约束/索引与 PRD 第 6 节一致（含 `orders(meal_id,user_id,dish_id)`、`meal_members(meal_id,user_id)`、`meal_dishes(meal_id,dish_id)` 唯一索引/约束）；明细见 `docs/D1_数据层与权限映射.md`
- [x] 权限矩阵 25 行 → RLS/RPC/约束逐行对照表已贴出（`docs/D1_数据层与权限映射.md` §5）；SQL 事务级验证 4 类越权（访客读/写、跨家庭读 + `FAMILY_MISMATCH`、member 调 owner 操作 → `FORBIDDEN`、前端直写敏感表 → `42501`）+ 运行态真实 JWT 复测：`families` 合法读返回空列表、`from('families').insert` → `DATABASE_42501`
- [x] `utils/cloud.js` 单一实例；`endpoint` 来自 `cloud-config.js`（publicConfig 值）；全局无 `createWorkBuddyCloud` 网页版初始化 / 手写 `fetch('/.cloud/...')` / 内联 SDK
- [x] 隐私协议：首启弹窗；「不同意」不登录、无埋点、不进业务（模拟器实测）；隐私页含注销入口（`delete_account` RPC 对接）
- [x] **登录**：`wx.login → signInWithWechat` 成功建立会话（绑定后实测），`getSession()` 冷启动可恢复，`app_login` 建档（`users` 1 行），失败分支有明确提示（绑定前已实测 403 失败态）；无 mock / 匿名替代
- [x] 埋点：`utils/analytics.js` 统一事件函数；`privacy_agree`、`login_fail`（`errCode: access_denied`，绑定前）、`login`（`user_id = wx:oXbhPxpJfMzirvS0kjhW2E90YYak`）均已在 `analytics_events` 查到
- [x] 开发者工具已就绪（CLI v0.3.16 `equal`、已登录、工程可编译）；已实测 `simulator_refresh` / `automation_evaluate` / `automation_element_action` / `simulator_screenshot` / `get_simulator_console`
- [x] 云服务已开通，未验证项已逐条标注（T-10 头像上传、真机/体验版、跨家庭运行态复测）
- [x] 隐私 manifest：`miniprogram/.wbapp_e8Y1cNYFIW2bMmazzX7PAl.privacy.json` 已按用到的能力（头像昵称 `UserInfo`）写明
- [x] 仓库：`v0.1.0-baseline` 已打；**`v0.1.0-d1` 已打**（D1 代码、文档、日志已提交；`tests/unit` 30 通过 / 0 失败 / 11 todo）
- [ ] 遗留（不阻塞 D1，登记 T-10）：头像上传（`cloud.storage.upload` 二进制 body）与头像 `createSignedUrl` 显示因 SDK 小程序适配层限制未验证，待 SDK 支持后补验

---

## 五、后续节奏（参考）

| 天 | 内容 | 对应任务清单阶段 |
|---|---|---|
| D1 | 云服务 + 数据层 + 权限 + 登录/隐私 + 埋点 | S0（#1~4） |
| D2~D3 | 家庭、邀请、成员、聚餐、状态机 | S1（#5~14） |
| D4~D5 | 菜品库、分类、图片、配料、标签、步骤编辑 + 快照/菜单 | S2（#15~25）+ S3（#26~27） |
| D6~D7 | 点单、改删、汇总双视图、汇总页 | S4（#28~34） |
| D8 | 采购清单（生成/勾选/手改/重生成/提示） | S5（#35~41） |
| D9 | 厨房模式、文本复制、长图导出、空/错/无权限态 | S6（#42~44） |
| D10 | 门禁 G-01~G-12、双端冒烟 9 步、上传设体验版、加成员发码 | — |

> 估算非承诺。开发第 2 周起监控降级三触发条件（完成度<60% / 关键人缺位>3 天 / 图片返工>3 次）；触发按 PRD 第 12 节顺序降级，当日登记档案。
