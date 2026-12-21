# S3 车道卡 · 菜单 UI AI

| 项 | 内容 |
|---|---|
| 角色 | S3-L2 菜单 UI AI |
| 唯一可写 | `miniprogram/pages/meal/menu.{js,json,wxml,wxss}`、`miniprogram/pages/meal/dish-picker.{js,json,wxml,wxss}`、`tests/unit/s3-menu-*.test.js`（若需纯函数） |
| 只读 | `docs/S3_菜单快照与锁定_接口契约_v1.0.md`（唯一接口依据）、`docs/S2_菜品库与步骤_接口契约_v1.0.md`、`miniprogram/utils/rpc.js`、`utils/storage.js`、`utils/format.js`、既有 `pages/meal/*` 与 `pages/dish/library` 作风格参考 |
| 绝对禁止 | 改 `app.json`、`app.wxss`、`utils/rpc.js`、`utils/storage.js`、任何既有页面、任何 `db/**` 文件、git 操作、动演示家庭 #11 业务数据 |
| 模拟器 | 抢 `.workbuddy/locks/devtools.lock` 独占后再操作，用完释放 |

## 任务

按契约实现 2 个页面（共 8 文件），只调用契约中 4 个 RPC + `list_dishes`（选菜页）；不新增 RPC、不改后端。

### P-10 `/pages/meal/menu?mealId=<id>`
- 进入调 `list_meal_menu`；展示每项：菜名、分类、图片（用 `signDishImage(imageUrl)` 短签，失败首字占位）、标签/忌口高亮、标准份数、已点份数、步骤入口。
- Owner/家庭 Owner 且 `status='open'`：
  - `menuLocked=false`：每项显示「移出」「同步最新」，顶部「添加菜品」跳 dish-picker。
  - `menuLocked=true`：**不显示**已有菜的移出/同步，顶部仍可「添加菜品」（新菜即时快照），页面明确提示「已点单，菜单已锁定，仅可新增新菜」。
- 只读成员：`canManage=false`，全部操作按钮隐藏，只读展示（含步骤快照入口）。
- 步骤入口：展开/查看 `steps`（读快照，只读），不做编辑。

### P-11 `/pages/meal/dish-picker?mealId=<id>`
- 复用 `list_dishes(familyId=菜单所属家庭)` 分页列表 + 分类/搜索；已在菜单中的菜置灰不可重复添加（后端也幂等兜底）。
- 勾选后调 `add_meal_dish`，成功返回菜单页；失败用 `messageOf(err)` 提示。

## 交互与错误
- 所有 RPC 失败用 `messageOf(err)` 提示，不吞错；`MENU_LOCKED` 要给出明确文案（主控会把文案写进 `utils/rpc.js`）。
- 不直接操作 `meal_dishes` 表；不自己拼 SQL；不改 `dishes` 数据。
- 图片展示只调用主控 `utils/storage.js` 的 `signDishImage`，不重写存储逻辑。

## 自测
- 单测：若抽纯函数（如按钮可见性判定、已点份数格式化），用 `node --test tests/unit/s3-menu-*.test.js`。
- 模拟器：编译 2 页、截图、console 无 error；用真实家庭数据只读验证（可用演示家庭 #11 的聚餐 14 只读查看，不写）；写操作用新建验证聚餐/家庭并测后请求主控清理。
- **不得**用 SQL 临时用户行冒充真实双账号写验收结论（T5 教训）。

## 完成回报模板
```
【S3-L2 菜单 UI · 完成回报】
页面：2 页文件路径 + 截图路径（.workbuddy/s3_*.jpg）
功能：菜单读/移出/同步/锁单态/选菜/图片短签/步骤只读 逐项结论
单测：命令 + 结果
模拟器：编译/console/交互步骤
改动文件：清单
没跑通/未覆盖：如实写
```
