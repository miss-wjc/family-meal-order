# 多 AI 并行开发 · 任务分工与协作协议 v1.0（S2 第一波）

| 项 | 内容 |
|---|---|
| 日期 | 2026-12-21 |
| 阶段 | S1 已完成（tag `v0.1.0-s1`，commit `37fb820`）→ **S2 菜品库与步骤（F-12~F-21 + F-52）** |
| 唯一接口依据 | `docs/S2_菜品库与步骤_接口契约_v1.0.md`（冻结；本文只定分工与边界，字段/错误码以契约为准） |
| 目标 | 多个 AI 同时开工且**零文件重叠、零重复 RPC、零重复样式/规则**；任一 AI 可独立自测后交接，由主控集成验收 |
| 本轮完成定义 | S2 无图部分 9 项（F-12、F-13、F-15~F-21）通过 SQL 测试 + 模拟器验收并核对 TC；F-14、F-52 因 T-10 上传通道未决**不派发**，验收记录如实标阻塞 |

---

## 一、车道与任务总览（谁做什么、谁能改什么）

| 车道 | AI 角色 | 本轮任务 | 唯一可写范围（其他一律只读） | 任务卡（整份投喂） |
|---|---|---|---|---|
| **M0** | 主控 / 集成（本会话） | 契约冻结、共享文件预埋、路由占位、入口、最终集成验收、文档与提交/打标 | `docs/` 全部（除 `docs/tasks/**_AI_任务卡.md` 内文由各自执行者只读）、`miniprogram/app.json`、`miniprogram/app.wxss`、`miniprogram/utils/{rpc,format,session,analytics,cloud,cloud-config}.js`、既有页面 `pages/index|family|meal|join|privacy`、`README.md`、`package.json`、git 操作 | `docs/tasks/S2_00_主控集成_任务卡.md` |
| **L1** | 数据层 AI（DB） | S2 5 个 RPC 迁移 + ACL + SQL 事务测试；**唯一允许写云数据库的 AI** | `db/**`（新建目录：迁移 SQL、测试 SQL、README）；云数据库 `migrate/write` 仅限 S2 5 个函数相关迁移与事务回滚测试 | `docs/tasks/S2_01_数据层AI_任务卡.md` |
| **L2** | 菜品库 UI AI | P-06 列表、P-07 编辑、P-09 详情；F-12/13/15/16/17/18；`dish-validate` 纯函数与单测 | `miniprogram/pages/dish/{library,edit,detail}.{js,json,wxml,wxss}`、`miniprogram/utils/dish-validate.js`、`tests/unit/dish-validate.test.js` | `docs/tasks/S2_02_菜品库UI_AI_任务卡.md` |
| **L3** | 步骤编辑 UI AI | P-08 步骤编辑；F-19/20/21；`step-validate` 纯函数与单测 | `miniprogram/pages/dish/steps.{js,json,wxml,wxss}`、`miniprogram/utils/step-validate.js`、`tests/unit/step-validate.test.js` | `docs/tasks/S2_03_步骤编辑UI_AI_任务卡.md` |
| **L4** | 验收 QA AI | 独立验收：TC 清单、SQL 读核对、模拟器端到端复验、缺陷回报与验收记录 | `docs/S2_菜品库与步骤_验收记录.md`、`.workbuddy/s2_qa_*.jpg`（截图，git 忽略） | `docs/tasks/S2_04_验收QA_AI_任务卡.md` |

### 本轮不派发（防止越界/返工）

| 项 | 原因 | 何时启动 |
|---|---|---|
| F-14 菜品图片上传、F-52 图片内容安全 | T-10 未解除：SDK `createMiniProgramFetch` 不支持二进制 body；用户此前明确「T-10 先不管」 | 用户就上传通道做出决策后（见文末决策请求） |
| S3 菜单快照/关联（F-22/F-23）、S4 点单与汇总、S5 采购、S6 厨房与导出 | 依赖 S2 先验；本轮只做 S2。`utils/rules/*` 已有快照/采购纯函数，**不得提前实现**；RPC 名称见 `docs/D1_数据层与权限映射.md` §7.4 预留，其他 AI 不得抢跑 | S2 验收后按下一波分工表派发（§七） |

---

## 二、不互相干扰的硬规则（所有 AI 必守）

1. **单写者原则**：只写自己车道列出的文件；严禁改别人车道、M0 共享文件、既有页面、既有测试、`docs/` 冻结文档。发现别处有 bug → **不直接改**，在回报里写「文件 + 现象 + 建议」，交主控路由给对应 owner。
2. **共享文件清单（只读，改了即冲突/返工）**：`miniprogram/app.json`、`miniprogram/app.wxss`、`miniprogram/utils/rpc.js`、`format.js`、`session.js`、`analytics.js`、`cloud.js`、`cloud-config.js`、`miniprogram/utils/rules/**`、`pages/index/**`、`pages/family/**`、`pages/meal/**`、`pages/join/**`、`pages/privacy/**`、`docs/PRD*`、`docs/P0任务清单*`、`docs/项目档案.md`、`docs/D1_数据层与权限映射.md`、`docs/S1_*`、`README.md`、`package.json`、`project.config.json`、`tests/unit/{meal-state,permission,purchase-rules,snapshot-rules}.test.js`、`tests/smoke/**`。
   - 现有 `pages/dish/*` 四个占位页（library/edit/detail/steps）已由主控预埋：**L2 覆盖 library/edit/detail，L3 覆盖 steps，互不越界**；`app.json` 已注册 4 个路由，不得再动。
3. **契约冻结**：RPC 名、参数名、返回字段、错误码、路由/query 参数、字段归一化只以 `docs/S2_菜品库与步骤_接口契约_v1.0.md` 为准。不得自行加 RPC/字段/错误码/页面；发现契约缺口 → 立即在回报中列「阻塞项」，等主控发契约 v1.x 再续，不先斩后奏。
4. **git 红线**：只有主控执行 `git add/commit/tag/checkout/reset/clean/stash`。其他 AI **禁止任何 git 写操作**（可 `git status/diff -- <自己的文件>` 只读自查），避免同一工作树暂存区互相污染。主控在闸门处统一提交。
5. **数据库红线**：
   - 仅 L1 可调用 `genie-baas` 的 `migrate` / `write`；L2/L3/L4 只能 `read`（或通过小程序 RPC 正常读写业务数据）。
   - L1 只增/改 S2 5 个函数；**不得**改表结构、RLS、S1 的 34 个函数、不得 DELETE 既有演示数据。SQL 测试一律在 `migrate` 模式 DO 块内 `SET LOCAL ROLE authenticated` + 事务回滚（`RAISE EXCEPTION 'S2_*_PASS'`），测后库净增 0 行。
   - 其他 AI 不做任何 DDL/DML 清理；测试数据由主控最终清理。
6. **模拟器（微信开发者工具）是独占资源**：同一时刻只允许 1 个 AI 操作 IDE 自动化。
   - 使用前原子抢锁：`mkdir -p .workbuddy/locks && mkdir .workbuddy/locks/devtools.lock 2>/dev/null`；返回失败表示占用，等 1~2 分钟重试或先做静态工作。锁目录内写 `owner.txt`（AI 名 + 时间）；超过 15 分钟视为陈旧，可 `rm -rf` 后重抢。用完立即 `rm -rf .workbuddy/locks/devtools.lock`。
   - 工具 CLI：`D:/微信web开发者工具/wechatide.cmd -c WorkBuddy <tool> --project "P:/Program Files/2026-12-20-21-05-10/miniprogram"`（模拟器/编译调用以当前环境实测为准）。
   - `.workbuddy/` 已被 git 忽略，不在其中放交付物（除截图/锁/日志）。
   - 模拟器测试数据**只建在各自测试家庭**（名称前缀 `S2验证-菜品AI` / `S2验证-步骤AI` / `S2验证-QA`，用小程序内创建家庭/新建菜品正常流程产生），**不得改动演示家庭 #11「云上一家人」及其聚餐、成员、邀请码**。测试家庭由主控最终统一清理。
   - 截图命名各自前缀：`s2_dish_*.jpg`（L2）、`s2_steps_*.jpg`（L3）、`s2_qa_*.jpg`（L4），不覆盖 S1 的 `s1_*.jpg`。
   - 自动化限制沿用 S1 经验：`wx.showModal` 弹窗可截图但自动化点不了确认按钮，确认分支可调页面方法直调（同一 RPC），但 UI 上按钮确实绑定到该方法需核对；带 `&` 的 query 用 `automation_evaluate` 里 `wx.redirectTo` 跳转；`showModal` 取消/确认路径如实标注验证方式。
7. **不重复造轮子**：
   - 先读 `miniprogram/utils/rpc.js`（`rpc`/`messageOf`/`codeOf`）、`utils/format.js`（`initialOf`/`formatDateTime`）、`utils/rules/*`、`app.wxss` 既有共享类（见契约 §五.2）、既有页面 `pages/family/home.*` 与 `pages/meal/edit.*` 的写法，再动笔。
   - 页面只新增本页专属样式；不得改 `app.wxss`；不得复制一套 `rpc`/format/按钮全宽覆盖。
   - 纯函数按契约 §六分文件：L2 只写 `dish-validate.js`，L3 只写 `step-validate.js`；不互相引用对方文件（步骤页只依赖自身与 RPC）。
   - 客户端校验用于提示，服务端校验是权威；两侧规则以契约为同一份口径，不各写各的。
8. **进度与交接**：开工时先读本卡 + 契约 + 相关冻结文档，再动手。完成后给一段回报（格式见每张任务卡「回报模板」），主控按闸门验收。中途被契约/依赖阻塞 → 立刻说明「卡在哪、需要什么」，不擅自扩权，不“顺手改一下别人的文件”。

---

## 三、主控在第 0 波已完成的预埋（各 AI 开工即可用，不用等）

| 项 | 实际落点（文件） | 状态 |
|---|---|---|
| 4 个菜品页面路由注册 | `miniprogram/app.json`（`pages/dish/library|edit|detail|steps`） | ✅ |
| 4 个可编译占位页（含各自路由 query 解析骨架） | `miniprogram/pages/dish/{library,edit,detail,steps}.{js,json,wxml,wxss}` | ✅（L2/L3 覆盖实现） |
| S2 错误码 + 中文文案（19 个） | `miniprogram/utils/rpc.js` `KNOWN_CODES` / `MESSAGES` | ✅ |
| 家庭主页「家庭菜品库」入口 → `/pages/dish/library?familyId=` | `miniprogram/pages/family/home.{js,wxml}` | ✅（M0 所有，其他 AI 不改） |
| 接口契约 v1.0 / 分工协议 / 5 份任务卡 | `docs/S2_菜品库与步骤_接口契约_v1.0.md`、本文、`docs/tasks/S2_*.md` | ✅ |

> 主控提交见 git log（本文件所在提交）；此后任何 AI 不得把占位页改回/删除。

---

## 四、执行波次与闸门

```
Wave0 主控预埋 ✅（本文提交）
        │
Wave1 并行（同时开工）
  L1 数据层 AI：写 db/migrations/s2_dish_rpc.sql + 应用数据库 + db/tests/s2_*.sql 自测
  L2 菜品库 UI AI：先写 dish-validate + 单测；再写 library/edit/detail（可先静态完成，等 L1 就绪后模拟器联测）
  L3 步骤 UI AI：先写 step-validate + 单测；再写 steps 页（同上）
  L4 QA AI：先写验收计划骨架与 TC 对照（只写自己的验收记录文件）；等 M0 通知后做最终端到端
        │
闸门 G1（数据层就绪，主控核对）
  - db/ 迁移与测试文件齐；public 函数 34→39；5 个函数 SECURITY DEFINER + search_path + ACL(authenticated only)
  - SQL 测试至少 4 组通过（S2_CORE / VALIDATE / PERM / LIMIT）+ 回滚后 dishes 行数净增 0；S1 既有数据未变
  - 主控放行后 L2/L3 才把“模拟器联测”算通过（此前只能用占位/静态/单测结果，回报需区分）
        │
闸门 G2（UI 就绪 + 集成）
  - L2/L3 各自回报文件、单测、模拟器步骤、TC 通过清单；主控检查无越界改动（git status 逐文件核对）
  - 主控跑 `node --test tests/unit/*.test.js`（既有 30 项不得回归；新增用例通过）
        │
闸门 G3（QA 独立验收，主控在旁支持）
  - QA 按 `docs/S2_菜品库与步骤_验收记录.md` 跑端到端并贴 TC-DISH 结果；缺陷回主控路由修复再复验
  - 主控更新 docs/P0任务清单、项目档案、D1 文档、README、记忆日志；清理 S2 测试家庭；提交
  - S2 无图 9 项可标 ✅；F-14/F-52 标 ⛔待 T-10 决策（不伪造完成）；正式 tag 待用户确认收口口径
```

---

## 五、责任矩阵速查（防扯皮）

| 议题 | 拍板 / 执行 |
|---|---|
| RPC/字段/错误码/路由语义 | 主控（契约 v1.x）；DB AI 按契约实现，UI 按契约调用 |
| SQL 迁移/ACL/SQL 测试 | L1 数据层 AI（唯一 DB 写者）；M0 复核 |
| 页面 UI/交互/页面内校验 | L2（library/edit/detail）、L3（steps）各自负责 |
| `app.json`/`app.wxss`/`utils/rpc.js` 等共享文件 | 主控唯一修改；他人提需求不直接改 |
| 跨页面跳转入口（家庭主页→菜品库） | 主控已预埋；菜品子页之间跳转由 L2 内部负责（library↔edit/detail，edit/detail→steps 的入口链接由 L2 写，跳 `/pages/dish/steps?dishId=`；L3 只实现被跳入页） |
| 模拟器验证时间片 | 抢 `.workbuddy/locks/devtools.lock`；QA 最终阶段由主控协调优先 |
| 测试数据清理 | 主控最终清理 S2 测试家庭/用户 |
| git 提交/tag/文档归档 | 主控 |

---

## 六、如何把任务交给每个 AI（复制即可）

在 WorkBuddy 打开本仓库目录为工作区的新会话，发送：

```text
项目目录：P:/Program Files/2026-12-20-21-05-10（家庭聚餐点单微信小程序，方案 A）。
请先完整阅读并严格执行任务卡：docs/tasks/<对应任务卡文件名>。
同时必读：docs/S2_菜品库与步骤_接口契约_v1.0.md、docs/多AI并行开发_任务分工_v1.0.md、docs/PRD_v1.1_范围冻结版.md 对应章节、docs/项目档案.md。
只写任务卡「唯一可写范围」内的文件，不碰共享文件，不执行 git 写操作，不越界实现其他车道/S3+ 功能。
完成后按任务卡回报模板汇报：先说改了什么文件、跑通什么、没跑通什么，不虚构运行结果。
```

- L1 → `docs/tasks/S2_01_数据层AI_任务卡.md`
- L2 → `docs/tasks/S2_02_菜品库UI_AI_任务卡.md`
- L3 → `docs/tasks/S2_03_步骤编辑UI_AI_任务卡.md`
- L4 → `docs/tasks/S2_04_验收QA_AI_任务卡.md`（需等 M0 在 G1/G2 后通知「可验」，可先读卡做准备）

---

## 七、后续波次预留（本轮不要做，只约定所有权避免将来重复造轮子/改错文件）

| 阶段 | 预计车道 | 预留唯一写范围 | 预留 RPC（以 `docs/D1_数据层与权限映射.md` §7.4 为准，S2 完成后由主控发契约） |
|---|---|---|---|
| S3 菜单快照与锁定（F-22/F-23） | 数据层 AI + 菜单/聚餐 UI AI | 新增 `miniprogram/pages/meal/menu*`、`pick-dish*`（待定）；DB `db/migrations/s3_*.sql` | `add_meal_dish`、`remove_meal_dish`、`sync_meal_dish_snapshot` + 菜单读聚合（待契约） |
| S4 点单与汇总（F-30~F-34、F-24、F-43） | 数据层 AI + 点单/汇总 UI AI | 新增 `pages/order/**`、`pages/summary/**` | `delete_my_order`、`remove_member_order` + 汇总读；复用既有 `submit_order`/`generate_shopping_list` |
| S5 采购清单（F-36~F-41、F-44） | 数据层 AI + 采购 UI AI | 新增 `pages/shopping/**` | `update_shopping_item`、`add_manual_item`、`delete_shopping_item`；复用 `generate_shopping_list` 与 `utils/rules/purchase.js` |
| S6 厨房模式与导出（F-25/F-45/F-46） | 厨房/导出 UI AI（+ 主控 canvas 兼容评估） | 新增 `pages/kitchen/**`、`utils/export-*.js` | 读快照即可，无新表；优先复用 `snapshot-rules` |

- 本轮所有 AI 对上述模块**只读文档、不写代码**；不要提前在 `app.json` 加路由，不要提前创建 `utils/` 下与后续阶段同名的文件。
- 后续阶段沿用同一套协议：契约先行、单写者、DB 单写、共享文件归主控、独占资源抢锁、QA 独立验收。

---

## 八、遗留决策（交给用户，不在本轮 AI 范围）

- **T-10 / F-14 / F-52**：上传通道三选一（需你确认后再派发，否则 S2 保持「无图 9/11」）：
  1. 继续等/复测 SDK 是否支持二进制上传（当前 dev & latest 均不支持 `ArrayBuffer` body）；
  2. 改走其他经批准的上传路径（如自有/托管对象存储签名直传，需评估密钥与成本）；
  3. 首版接受无图（菜品/步骤用首字占位），把 F-14/F-52 降级移入 P1 并登记档案（触发 PRD 第 12 节降级阶梯第 5/6 项，需你确认）。
