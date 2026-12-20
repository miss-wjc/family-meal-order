# S2 任务卡 · L3 步骤编辑 UI AI

| 项 | 内容 |
|---|---|
| 角色 | 小程序 UI AI：S2 菜品步骤编辑页（P-08）+ 步骤纯校验模块；F-19 录入、F-20 增删改/上移下移、F-21 整体保存校验 + 乐观锁 |
| 工作区 | `P:/Program Files/2026-12-20-21-05-10`（`miniprogram/` 原生小程序；无外部 UI 组件库） |
| 唯一可写 | `miniprogram/pages/dish/steps.{js,json,wxml,wxss}`、`miniprogram/utils/step-validate.js`、`tests/unit/step-validate.test.js` |
| 绝对禁止 | 改 `pages/dish/{library,edit,detail}.*`（L2 所有）、`app.json`、`app.wxss`、`utils/rpc.js`/`format.js`/`session.js`/`analytics.js`/`rules/**`、`pages/family|meal|join|index|privacy/**`、`docs/**`、`tests/unit/` 既有 4 个测试文件；git 操作；任何 DB 写 SQL；实现 S3+ 功能或图片上传/计时器（F-27 P1） |

> 占位页 `pages/dish/steps.*` 已存在（含 query 解析骨架），直接覆盖。菜品编辑/详情页面归 L2；他们会在页面内链接到 `/pages/dish/steps?dishId=<id>`，你只负责被跳入的步骤编辑页。

## 开工必读

1. `docs/S2_菜品库与步骤_接口契约_v1.0.md`（**全部**；重点 §2.3、§3.4、§五.4/五.8 埋点）
2. `docs/多AI并行开发_任务分工_v1.0.md`（红线 §二）
3. `docs/PRD_v1.1_范围冻结版.md` §3（权限矩阵 #4/#5/#21）、§4.3（F-19~F-21、D2 聚餐内只读）、§7（P-08 四态）
4. `docs/测试保障方案_v1.0.md` TC-DISH-003、004、005、006
5. 现成代码：`miniprogram/utils/rpc.js`、`format.js`、`utils/analytics.js`、`app.wxss`、`pages/meal/edit.*`（编辑页表单/只读态/保存中禁用写法）

## 交付物与功能要求

### A. `miniprogram/utils/step-validate.js` + 单测（先做）

纯函数（不 require wx/cloud），至少导出：
- `createStep(order)` → `{ order, text: '', durationMin: null, tip: '', imageUrl: '' }`（新步骤空模板；`imageUrl` 允许保留既有值）
- `normalizeSteps(steps)` → 按 index 重排 `order = index+1`，规范化每项为 `{order,text,durationMin,tip,imageUrl}`（供提交前用；不修改输入数组）
- `validateSteps(steps)` → `{ ok, value|undefined, errors:[{index, field, code}], firstError:{index, field, code} }`，规则同契约 §2.3/§3.4：
  - steps 必须数组，≤50 项；每项对象
  - `order` 必须等于 `index+1`
  - `text` trim 后 1~500 字（`INVALID_STEP_TEXT`）；保存前可 trim
  - `durationMin`：null/''/undefined → null；否则必须整数 0~600（字符串数字如 `'5'` 可转数字；`'5.5'`、`1.5`、`-1`、`601`、非数字 → `INVALID_STEP_DURATION`）
  - `tip` ≤200 字（`INVALID_STEP_TIP`，trim）
  - `imageUrl` ≤500 字（`INVALID_STEP_IMAGE`，trim）
- 操作类纯函数（用于 F-20 与单测）：`addStep(steps)`（追加空步，最多 50；返回新数组）、`removeStep(steps, index)`（删后重排 order 1..n）、`moveStep(steps, index, direction)`（`'up'|'down'`，边界不动；返回新数组并重排）、`updateStep(steps, index, patch)`（更新字段，返回新数组）；均做浅拷贝不改原数组。
- 单测 `tests/unit/step-validate.test.js`（`node:test` + `assert`，风格参考 `tests/unit/meal-state.test.js`），覆盖：合法 1~3 步；空数组合法；空文本/501 字；duration 边界 0/600 通过，-1/601/1.5/非数字拒；tip 200/201；order 非连续（[1,3] / 从 0 / 重复）拒；>50 步拒；`addStep` 最多 50；`removeStep` 后重排（TC-DISH-003 场景：4 步→上移第 4 步两次→删第 2 步→order 连续 1..n 且顺序正确）。
- 运行 `node --test tests/unit/step-validate.test.js` 与全量 `node --test tests/unit/*.test.js`（既有 30 项不得回归）。

### B. P-08 菜品步骤编辑页 `pages/dish/steps.*`

- 路由 `/pages/dish/steps?dishId=<id>`；缺 `dishId` → 错误态「缺少菜品参数」+ 返回。
- `onLoad` 记 dishId；`onShow` 调 `rpc('get_dish_detail', { p_dish_id })`（首次及返回页刷新；注意不要覆盖用户未保存内容：仅在没有未保存编辑时 onShow 重载，或只在首次 onLoad 加载、保存/刷新动作时再拉取——二选一并写清行为）。
- 状态：
  - 加载中（spinner/骨架）
  - 错误 + 重试（`messageOf(err)`）
  - `FORBIDDEN` → 无权限态「你不在该家庭」+ 返回/回首页
  - `DISH_NOT_FOUND` / `DISH_DELETED` → 专属文案 + 返回
  - `viewer.canEdit === false`（普通家庭成员）→ 只读/无权限态「仅家庭 Owner 可编辑步骤」+ 「查看菜品详情」按钮（`/pages/dish/detail?dishId=`）；不渲染可编辑控件、不提供保存
  - 正常：可编辑步骤列表
- 顶部菜品上下文：菜名、分类、标准份数（来自 `get_dish_detail`），说明「步骤仅家庭 Owner 可编辑；聚餐里的步骤均为只读快照」。
- 步骤列表（`steps` 为本地编辑数组；每步用本地唯一 `key` 做 `wx:key`）：
  - 序号显示 `index+1`
  - `text`：`textarea`（`maxlength=500`，可设 `auto-height`），必填；placeholder「例如：五花肉切块，冷水下锅焯水」
  - `durationMin`：输入（`type="number"` 或 `digit`，允许空），placeholder「耗时（可选，0~600 分钟）」；显示「分钟」单位；`''`→null
  - `tip`：`input`（`maxlength=200`），placeholder「小贴士（可选）」，空串允许
  - `imageUrl`：本轮不提供上传/编辑控件；若既有值非空则保留在数据中随保存原样回传（页面可显示小字「步骤图片暂未开放」）
  - 行内操作：「上移」（首项禁用）、「下移」（末项禁用）、「删除」（从本地数组移除并重排序号；可不用二次确认，但需避免误触：建议删除按钮用小号危险样式并留间距；如使用 `showModal` 确认，自动化可用页面方法直调验证并如实标注）；操作都走 `step-validate` 的纯函数
  - 「添加一步」按钮：追加空步骤（最多 50；达到上限提示），建议滚动到新步骤（可选）
- 空态（steps 为空）：文案「还没有步骤」+ 主按钮「添加第一步」（点击追加）；仍可编辑/保存。
- 保存按钮（`disabled={{saving}}` 防连点；文案「保存中…」）：
  1. 用 `validateSteps` 校验本地步骤（先 `normalizeSteps` 重排 order = index+1）；不通过：显示 `messageOf(code)`（可加行内错误标记/定位到对应步骤字段；用 `wx.pageScrollTo` 或 `scroll-into-view` 定位更佳）；**调一次 `track('step_save_fail', { result:'fail', dishId, errCode: code })`**，不发 RPC；
  2. 通过：`rpc('save_dish_steps', { p_dish_id: dishId, p_version: version, p_steps: normalized })`，其中 `version` 为最近一次 `get_dish_detail`/保存成功返回的版本；
  3. 成功：用返回的 `res.version` 更新本地 `version`；用返回/规范化步骤更新本地数组（保留 key 或重建）、清脏标记；toast「已保存」；停留本页（再次编辑可继续）；
  4. 失败：`code = codeOf(error)`；`track('step_save_fail', { result:'fail', dishId, errCode: code })`；
     - `VERSION_CONFLICT`：`wx.showModal({ title:'内容已被更新', content:'内容已被更新，请刷新查看最新', confirmText:'刷新最新', cancelText:'保留当前' })`；确认→重新 `get_dish_detail` 覆盖本地步骤与 version；取消→保留本地内容并显示提示条「内容已被更新，请刷新后再保存」（旧 version 保留）。**不得自动覆盖用户内容**；弹窗/刷新方法保持可被自动化调用。
     - `DISH_DELETED`/`DISH_NOT_FOUND`：提示后返回/回列表；`FORBIDDEN`：提示无权限；`INVALID_VERSION`：提示刷新并重载；其他：`messageOf(err)` 展示 + 保留已填内容。
- 埋点：只添加 `step_save_fail`（契约 §五.8）；不添加其他事件；使用 `const { track } = require('../../utils/analytics')`。
- 样式：优先复用 `app.wxss` 的 `.page` `.card` `.field*` `.btn-*` `.state-*` `.notice-bar` `.empty-tip` 等；步骤专属样式写在本页 `steps.wxss`（不修改 `app.wxss`）。适配窄屏，按钮可点区域 ≥44px。

## 自测与回报

1. 静态：`node --check` 改动的 JS；`node --test tests/unit/step-validate.test.js`；全量 `node --test tests/unit/*.test.js`（既有 30 项全过）。
2. 模拟器（抢 `.workbuddy/locks/devtools.lock`，用完释放；测试家庭名 `S2验证-步骤AI`，**不动演示家庭 #11、不动 L2 的测试家庭数据**）：
   - 前置：需要一道测试菜品。优先在自己测试家庭内用 L2 的 `/pages/dish/edit` 新建（若 L2 页面/接口尚未就绪：先完成纯函数单测与页面静态，等主控 G1 协调；不要直接写库/不要改 L2 页面）。
   - 步骤：详情/编辑 → 进入步骤页 → 空态「添加第一步」→ 新增 4 步（含不同耗时/小贴士）→ 上移第 4 步两次 → 删除第 2 步 → 保存 → 刷新/退出再进确认 order 1..n 且顺序正确（TC-DISH-003）；非法输入（空文本、耗时 -1/999/小数）被拦截并提示（TC-DISH-004）；保存中按钮禁用；冲突提示若无法自行制造第二写者，先静态核对并标「待主控/QA 复验」；TC-DISH-006 普通成员无入口/直调被拒由 QA 用 SQL/第二用户验证（你不需假装验证）。
   - 截图存 `.workbuddy/s2_steps_*.jpg`（至少：只读/无权限态、空态、4 步编辑、保存成功、校验错误提示）；console 无 error。
3. TC 对照：TC-DISH-003、004、005（UI 部分；冲突制造见上）、006（只读/无权限态 + 服务端拒绝由 QA 补证）逐条写通过/未通过/未验证。
4. 埋点：成功/失败保存路径会在 console 输出 `[analytics] step_save_fail ...`；数据库落库由 QA 核对（你可只验 console 与代码路径，如实写）。

## 回报模板

```
【L3 步骤编辑 UI AI · 完成回报】
改动文件：…
单测：step-validate N pass / 0 fail；全量既有 30 pass 未回归（贴命令与摘要）
跑通（模拟器步骤，附截图路径）：…
TC 对照：TC-DISH-003/004/005/006 → 通过/未通过/未验证 + 证据
没跑通/未验证：…
偏差/契约疑问：…（没有写“无”）
待主控集成事项：…
```

- 不执行 git；不改契约；发现 RPC 返回与契约不符 → 回报「RPC 名 + 期望/实际 + 请求参数」，交主控路由 L1，不自己绕。
