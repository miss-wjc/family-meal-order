# 开发启动 · D1 指令与验收检查点（方案 A）

| 项 | 内容 |
|---|---|
| 日期 | 2026-12-20 |
| 依据 | `docs/PRD_v1.1_范围冻结版.md`（已签字）、`docs/P0任务清单_v1.0.md`（44 项）、`docs/项目指令定稿_v1.0.md`、`docs/测试保障方案_v1.0.md` |
| 当前路线 | 方案 A：微信小程序原生 + WorkBuddy 云服务（托管 PostgreSQL + 存储 + 登录） |
| 一句话状态 | 骨架与规则层已就绪；**开发者工具已接通**（v0.3.16 / 已登录 / 工程编译通过）、**AppID 已写入** `wx7f4cf718beb0cea0`、git 基线 `v0.1.0-baseline` 已提交；**用户决定暂不开通云服务** → D1 暂缓，待选定恢复路线（见 1.5） |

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

---

## 二、D1 开工前你要做的 3 件事

| # | 事项 | 说明 |
|---|---|---|
| 1 | **云服务**（方案 A 前提）⏸ 用户暂缓 | 2026-12-20 22:47 用户决定"暂时不开通" → 无 `publicConfig`，D1 暂缓。恢复时回复"开通云服务"并点同意；或改选 B/C 路线（见 1.5） |
| 2 | **微信开发者工具** ✅ 已接通 | 服务端口已开（22818）、已登录（故中人）、skill v0.3.16 `equal`；`cli open` 打开工程、`simulator_open_page` 编译首页成功 |
| 3 | **小程序 AppID 与绑定** ✅ AppID 已写入 / ⚠️ 待绑定 | `wx7f4cf718beb0cea0` 已写入 `miniprogram/project.config.json`。真机预览 / 体验版 / 方案 A 微信登录仍需：WorkBuddy 应用卡「分享 → 绑定已有小程序」扫码绑定 + 微信登录开关（云服务开通后再做；不要发 AppSecret） |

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

## 四、D1 验收检查点（全部满足才算 D1 完成）

- [ ] 云服务已激活：`billingStatus` 为 `normal`/`expiring`，`provisionStatus` 为 `assigned`；`publicConfig` 已获取（密钥类信息不落仓库、不进日志）
- [ ] 9 张表建成，字段与 PRD 第 6 节一致（含唯一索引 `(mealId,userId,dishId)`、`meal_members(mealId,userId)`、`meal_dishes(mealId,dishId)` 等）
- [ ] 权限矩阵 25 行 → RLS/RPC/约束的逐行对照表已贴出；至少验证 4 条越权：访客读、跨家庭读、member 调 owner 操作、前端直写敏感表——全部被拒
- [ ] `utils/cloud.js` 单一实例；`endpoint` 来自 `publicConfig`；全局 grep 无 `createWorkBuddyCloud` 硬编码/`fetch('/.cloud/...')` 手写
- [ ] 隐私协议：首启弹窗；点“不同意”不登录、不进业务；隐私页含注销入口
- [ ] 登录：`wx.login` → `signInWithWechat` 成功建立会话，`getSession()` 可恢复；失败有明确提示；无 mock / 匿名替代
- [ ] 埋点：事件函数落地；`login` / `login_fail` 可在后台查到
- [x] 开发者工具已就绪（CLI v0.3.16 `equal`、已登录、工程可编译）；2026-12-20 已验证 `simulator_open_page --page pages/index/index` 成功
- [ ] 云服务未开通期间：D1 及其后的落库/登录/越权/并发类项目，结果栏如实写"未验证（云服务未开通）"，不得写通过；规则层单测保持 `node --test tests/unit/*.test.js` 0 失败
- [ ] 隐私 manifest（首次使用隐私能力时）：`miniprogram/.wbapp_xxx.privacy.json` 已按用到的能力写明
- [ ] 仓库：`git init` + 首次提交 + tag `v0.1.0-d1`；`tests/unit` 可运行（`node --test tests/unit/*.test.js`）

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
