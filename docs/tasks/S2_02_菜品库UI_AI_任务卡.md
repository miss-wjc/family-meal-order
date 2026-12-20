# S2 任务卡 · L2 菜品库 UI AI

| 项 | 内容 |
|---|---|
| 角色 | 小程序 UI AI：S2 菜品库列表（P-06）、编辑（P-07）、详情（P-09）+ 菜品表单纯校验模块 |
| 工作区 | `P:/Program Files/2026-12-20-21-05-10`（`miniprogram/` 原生小程序；无 UI 组件库，纯 WXML/WXSS） |
| 唯一可写 | `miniprogram/pages/dish/library.{js,json,wxml,wxss}`、`edit.{js,json,wxml,wxss}`、`detail.{js,json,wxml,wxss}`、`miniprogram/utils/dish-validate.js`、`tests/unit/dish-validate.test.js` |
| 绝对禁止 | 改 `pages/dish/steps.*`（L3 所有）、`app.json`、`app.wxss`、`utils/rpc.js`/`format.js`/`session.js`/`analytics.js`/`rules/**`、`pages/family|meal|join|index|privacy/**`、`docs/**`、`tests/unit/` 既有 4 个测试文件；git 操作；任何 DB 写 SQL；实现 S3+ 功能或图片上传 |

> 占位页已存在（含 query 解析骨架），直接覆盖你负责的 3 个页面文件；`steps.*` 留给 L3，不要碰。

## 开工必读

1. `docs/S2_菜品库与步骤_接口契约_v1.0.md`（**全部**；RPC/路由/校验/错误码/埋点以它为准）
2. `docs/多AI并行开发_任务分工_v1.0.md`（红线 §二）
3. `docs/PRD_v1.1_范围冻结版.md` §3（权限矩阵 #2/#3）、§4.2、§6、§7（P-06/P-07/P-09 四态）、§8（分页 20 条）
4. `docs/测试保障方案_v1.0.md` TC-DISH-001~007、009
5. 现成代码：`miniprogram/utils/rpc.js`、`format.js`、`app.wxss`（共享类）、`pages/family/home.*`、`pages/meal/edit.*`（表单/错误/二次确认写法）

## 交付物与功能要求

### A. `miniprogram/utils/dish-validate.js` + 单测（先做）

- 纯函数（不 require wx/cloud），至少导出：
  - `DEFAULT_CATEGORIES = ['荤菜','素菜','汤','主食','凉菜','家常菜']`
  - `TAG_PRESETS = ['辣','凉','儿童','费时','快手']`
  - `DIETARY_PRESETS = ['花生','海鲜','蛋奶','麸质']`
  - `UNIT_OPTIONS = ['g','ml','个','根','把','勺']`（"适量"由用量控制）
  - `normalizeTags(list)`：trim/去空/去重保序/长度与数量校验（规则同契约 §2.2）
  - `normalizeIngredients(rows)`：纯空白行丢弃；`name` 必填 1~20；`amount` 数字≥0（空→0）或 `"适量"`；`unit` 枚举；`"适量"` 时 unit 归一 `"适量"`；最多 50 行；返回 `{ok, value|code, field, rowIndex}` 或等价结构（自行设计并写清单测）
  - `validateDishForm(form)`：校验 `name`（1~30）、`category`（1~20，空→未分类）、`standardServings`（整数 1~20，默认 1）、`cookware`（≤20）、`difficulty`（''/easy/medium/hard）、`imageUrl`（≤500）、配料、标签/忌口；返回 `{ok, payload, errors, firstError:{field, code}}`；`payload` 字段与 `save_dish` 参数一致（camelCase→由页面映射 p_*）
  - `buildDishPayload(form)` / `difficultyLabel(value)`（`''/easy/medium/hard` → 不设置/简单/中等/困难）
- 单测 `tests/unit/dish-validate.test.js`（用 `node:test` + `assert`，风格参考 `tests/unit/purchase-rules.test.js`），覆盖：合法全字段；空名/超长名；分类默认；配料混合（数字+单位、`适量`、`0`、空行丢弃、无名称有用量报错、负值/非法单位/51 行）；标签去重/11 项/11 字；份数 0/21/小数；厨具 21 字；难度非法；图片地址 501 字。
- 运行 `node --test tests/unit/dish-validate.test.js` 与全量 `node --test tests/unit/*.test.js`（既有 30 项不得回归）。

### B. P-06 菜品库列表 `pages/dish/library.*`

- 路由 `/pages/dish/library?familyId=<id>`；无 `familyId` → 错误态「缺少家庭参数」+ 回首页/返回。
- 首次 `onLoad` 记录 familyId；`onShow` 拉取第一页（返回该页后刷新；保留当前 familyId）；`onPullDownRefresh` 可选。
- 数据：`rpc('list_dishes', { p_family_id, p_category: category || null, p_query: query.trim() || null, p_page: page })`。
- 状态四态 + 拒绝态：加载（spinner/骨架）；错误（`messageOf(err)` + 重试）；`FORBIDDEN`（非成员/已退出：状态卡「你不在该家庭」+ 回首页）；空库（Owner：空态「还没有菜品，添加第一道菜」+ 主按钮「添加菜品」；非 Owner：只读空态无添加按钮）；筛选/搜索无结果（「没有找到菜品」+ 「清除筛选」，区别于空库）。
- 顶部：`familyName` + 「菜品库」标题；Owner 显示「＋ 添加菜品」（去 `/pages/dish/edit?familyId=<id>`），非 Owner 不显示任何写入口。
- 分类筛选：横向 chips「全部（total）」+ 接口 `categories`（`name` + `count`）；点击切换 `category` 重新请求 `page=1`；当前项高亮（用本页 wxss 类）。
- 搜索：`input` 输入名称，300ms 防抖后重新请求 `page=1`（清空旧列表）；清除按钮复位。
- 列表项（卡片/行，复用 `.list-row`/`.card` 等）：首字占位（`initialOf(name)`）或 `imageUrl`（有值用 `<image>`，`binderror` 回退到首字占位）；名称；分类小标；标签 badges；忌口/过敏 badge（醒目标识，如「含 蛋奶」）；`标准 X 份`、`Y 步` 等摘要可自定；点整项进入 `/pages/dish/detail?dishId=<id>`。
- 分页：`pageSize=20`；`hasMore` 时页面底部「加载更多」按钮或 `onReachBottom` 加载 `page+1`，追加去重、`loadingMore` 防连点、`hasMore=false` 显示「没有更多了」或停止；切换分类/搜索重置 `page=1`、清空旧 items。
- 权限：**不要**使用后端 DB 直读；只走 RPC。

### C. P-07 菜品编辑 `pages/dish/edit.*`

- 路由 `/pages/dish/edit?familyId=<id>[&dishId=<id>]`；缺 `familyId` → 错误态。
- 编辑模式：`rpc('get_dish_detail', { p_dish_id })` → 回填全部字段与 `version`；`FORBIDDEN` → 无权限态；`DISH_NOT_FOUND`/`DISH_DELETED` → 状态卡 + 返回；`!dish.viewer` 的 `canEdit=false` → 只读/无权限态「仅家庭 Owner 可编辑菜品」+ 「查看详情」；不得显示保存可用。
- 新建模式：`rpc('list_dishes', { p_family_id: familyId, p_category: null, p_query: null, p_page: 1 })` 获取 `viewer.isOwner`/`familyName`/`categories`；`!viewer.isOwner` → 无权限态并阻断保存；`version` 为空。
- 表单字段与控件（`app.wxss` 已有 `.field*`）：
  - 名称 `input maxlength=30`；分类：预设/既有 `categories` 可点选 + 自定义输入（≤20，空则「未分类」）；
  - 标准份数：1~20 整数（输入或步进器，默认 1）；厨具（可选 ≤20）；难度选择（不设置/简单/中等/困难 ↔ `''/easy/medium/hard`）；
  - 配料动态行：每行「名称 + 用量 + 单位」；用量输入允许数字或文字「适量」（`input` 文本；提交时按纯函数归一：空/0→0，`适量`→`"适量"`）；单位选择 `g/ml/个/根/把/勺`，当用量为 `适量` 时单位显示/固定为 `适量` 且不作为有效单位提交；「添加配料」追加空行（上限 50 提示），每行「删除」；**全部空的行保存时忽略**；有名称但用量/单位非法的行按纯函数校验报错并定位字段（`form-error` + 页面滚动/高亮行均可）；
  - 标签 / 过敏原标签：预设 chips 点选 + 自定义输入添加（≤10 字、最多 10 个、去重）；已选可点掉；自定义非法给提示不加入；
  - 图片区：**仅占位**——有 `imageUrl` 显示图（失败回退首字 `initialOf(name)`），无则展示首字圆形占位 + 小字「图片上传暂未开放」；**不做**上传按钮/URL 输入框；提交时原样回传已有 `imageUrl`（新建 `''`）；
  - 编辑模式（Owner）提供「编辑步骤」次按钮 → `/pages/dish/steps?dishId=<id>`（不在此页编辑步骤；提示步骤需保存后单独编辑）。
- 保存（按钮 `disabled={{saving}}` 防连点）：
  1. 用 `dish-validate` 校验；失败显示对应 `messageOf(code, {[code]:...})` 或错误文案并定位字段，不发 RPC；
  2. 调 `rpc('save_dish', { p_family_id, p_dish_id: dishId||null, p_name, p_category, p_ingredients, p_tags, p_dietary_tags, p_standard_servings, p_cookware: form.cookware || null, p_difficulty: form.difficulty || null, p_version: dishId ? version : null, p_image_url: form.imageUrl || null })`；
  3. 成功：新建 `wx.redirectTo('/pages/dish/detail?dishId='+res.dishId)`；编辑更新 `version=res.version` 后 `wx.navigateBack()`（回到 detail/list，列表 onShow 刷新）；toast「已保存」；
  4. 失败：`VERSION_CONFLICT` → `wx.showModal({title:'内容已被更新', content:'内容已被更新，请刷新查看最新', confirmText:'刷新最新', cancelText:'保留当前', ...})`：确认→重新加载最新数据覆盖表单并更新 version；取消→保留当前表单内容并显示 `form-error` 提示需刷新后再保存；**不得自动覆盖**。`DISH_DELETED`/`DISH_NOT_FOUND` → 提示后返回；其他 → `messageOf(err)` 展示，保留已填内容；`FORBIDDEN` → 提示无权限。
- 页面文案/提示需清楚：名称、分类、配料、标签、份数等；适配窄屏（rpx）；不引入外部组件库/新依赖。

### D. P-09 菜品详情 `pages/dish/detail.*`

- 路由 `/pages/dish/detail?dishId=<id>`；无参 → 错误态。`onLoad` 取 dishId，`onShow` 拉 `rpc('get_dish_detail', { p_dish_id })`（返回时刷新）。
- 状态：加载；错误 + 重试；`FORBIDDEN` → 无权限态 + 回首页；`DISH_NOT_FOUND`/`DISH_DELETED` → 专属文案「菜品不存在/菜品已被删除」+ 返回（有上一页 `navigateBack`，否则 `reLaunch('/pages/index/index')`）。
- 展示（只读）：首字/图片占位（`<image>` 失败回退）、名称、分类、标签、忌口/过敏（醒目提示，不写医疗建议）、标准份数、厨具（有值才显示）、难度（中文）；配料清单（名称 + 用量 + 单位，`适量` 正常显示）；**标准步骤只读**：按 order 升序编号，text、`durationMin`（有值显示如「约 X 分钟」）、`tip`（有则显示）、`imageUrl`（有值显示图）；`steps.length===0` → 空态「这道菜还没有步骤」（Owner 额外显示「添加步骤」按钮）。
- 埋点：加载成功且 `steps.length > 0` 时 `track('step_view', { result:'ok', dishId, stepCount, source:'dish_detail' })`（每次页面曝光一次，不重复渲染重复报）；从 `utils/analytics` 引入。
- Owner 操作（仅 `viewer.canEdit === true` 显示）：
  - 「编辑菜品」→ `/pages/dish/edit?familyId=<familyId>&dishId=<id>`
  - 「编辑步骤」→ `/pages/dish/steps?dishId=<id>`
  - 「删除菜品」（`.btn-danger`，二次确认：说明软删不影响已写入聚餐的快照）→ `rpc('delete_dish', { p_dish_id })` → 成功 toast + 返回（若返回列表由列表 onShow 刷新）；`DISH_DELETED`/`DISH_NOT_FOUND` 同样 toast 后返回；`FORBIDDEN` toast 保留；**防连点**。
- 非 Owner：无编辑/步骤编辑/删除入口（只读）。

## 自测与回报

1. 静态：`node --check` 改动的 JS；`node --test tests/unit/dish-validate.test.js`；全量 `node --test tests/unit/*.test.js`（既有 30 项全过）。
2. 模拟器（抢 `.workbuddy/locks/devtools.lock` 独占，用完释放；测试家庭名 `S2验证-菜品AI`，**不动演示家庭 #11**）：
   - 创建自己的测试家庭 → 家庭主页「进入菜品库」→ 空库空态 → 新建菜品（全字段：分类、混合配料含`适量`/0/删行、标签、忌口、份数、厨具、难度）→ 详情回显 → 编辑保存 → 步骤只读入口（L3 页未完成前点入可见占位/空态不算失败，记录即可）→ 列表分类筛选/搜索/清除 → 详情删除二次确认 → 列表隐藏 → 直接访问已删详情/编辑错误态；非成员拒绝态可用路由传不存在的 familyId 验证 `FORBIDDEN` 文案（有真实第二用户 SQL 验证由 QA 做）。若 L1 RPC 尚未就绪：先完成纯函数单测与页面静态实现，把模拟器联测标「待 G1」，不要自己写库/改函数。
   - `VERSION_CONFLICT` UI：若无法自行制造第二写者，先实现并静态核对，回报中标记「待主控/QA 复验冲突弹窗」，不得声称已验证。
   - 截图存 `.workbuddy/s2_dish_*.jpg`（至少：空态、新建全字段、详情、列表筛选/搜索、删除确认/已删错误态）。console 无 error。
3. 对照 TC：TC-DISH-001（无图部分）、TC-DISH-002、007、009 逐条写通过/未通过/未验证；TC-DISH-003~006 属步骤（L3），不冒领。

## 回报模板

```
【L2 菜品库 UI AI · 完成回报】
改动文件：（逐一列出）
单测：dish-validate N pass / 0 fail；全量既有 30 pass 未回归（贴命令与摘要）
跑通（模拟器步骤，附截图路径）：…
TC 对照：TC-DISH-001（无图）/002/007/009 → 通过/未通过/未验证 + 证据
没跑通/未验证：…（如 VERSION_CONFLICT 待复验、图片 F-14/F-52 阻塞不适用）
偏差/契约疑问：…（没有写“无”）
待主控集成事项：…（如需要加共享样式/路由，实际未改）
```

- 不执行 git；不改契约；发现 L1 接口返回与契约不符 → 回报「RPC 名 + 期望/实际 + 请求参数」，由主控路由 L1 修，不自己绕。
