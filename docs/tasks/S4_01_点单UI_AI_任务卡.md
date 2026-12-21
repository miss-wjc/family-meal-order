# S4 点单 UI AI 任务卡（选菜页 + 我的点单）

| 项 | 内容 |
|---|---|
| 编号 | S4-01（来自《外卖式点单UI规划 v1.0》§4.1 / §4.1.1 / §4.2 / §5；分工表 §七 S4 行） |
| 角色 | 点单 UI AI |
| 工作区 | `P:/Program Files/2026-12-20-21-05-10` |
| 时点 | S3 菜单快照完成后开工；`S4_PRE` 可并行，页面按其降级路径先做占位 |
| 唯一可写 | `miniprogram/pages/order/{pick,mine}.{js,json,wxml,wxss}`、`miniprogram/utils/recommend.js`、`tests/unit/recommend.test.js` |
| 绝对禁止 | 改共享文件（`app.json` / `app.wxss` / `utils/{rpc,format,session,storage}*`）、`db/**`、`docs/**` 冻结文档、其他页面；执行 git 写操作；提前实现 S5/S6 功能 |

## 背景与问题

把外卖式点单落到 S4：选菜页（分类锚点 + 缩略图 + 即时加减 + 三项定稿展示）+ 我的点单（备注/忌口）。三项定稿见规划稿 §7：菜品卡第二行 `标准 N 份 · 做过 K 次`、底部条 `已点 N 道 · M 份 · 推荐 K 道`、缩略图点击放大。

## 开工必读（按顺序）

1. `docs/外卖式点单UI规划_v1.0.md` §4.1 / §4.1.1 / §4.2 / §5 / §10.1 / §10.3 / §7
2. `docs/多AI并行开发_任务分工_v1.0.md` §二硬规则（共享文件、模拟器锁、测试家庭命名）
3. `docs/D1_数据层与权限映射.md` §2.7（快照契约）、§7.4（`submit_order` 签名与错误码）
4. `docs/S2_菜品库与步骤_验收记录.md`（dish 页面样式与 chips 交互，我的点单须保持一致）
5. `miniprogram/app.wxss`（复用既有共享类，不新增全局样式）

## 实现要求

### pages/order/pick 选菜页

- 数据来自 `meal_dishes.snapshot`，**只读快照不读 dishes 实时值**；`enabled=true` 才显示。
- 左侧分类锚点 ↔ 右侧滚动双向联动；分类取快照 `category`。
- 菜品行三块：
  - **缩略图 96rpx 圆角**：有 `imageUrl` 显示图，失败走占位图标+菜名（fail-closed）；点图调 `wx.previewImage({current, urls:[…]})`，urls 用本餐所有有图菜，支持左右切换；不放写控件。
  - **文字**：第一行菜名；第二行 `标准 {standardServings} 份 · {K>0 ? '做过 '+K+' 次' : '首次做'}`；过敏标签另起醒目行。K 从 `get_dish_cook_counts` 批量取（见 S4_PRE），RPC 失败/空 → 全部"首次做"，不阻塞渲染。
  - **步进器**：数量 0 显示「＋」，>0 显示「－ N ＋」；上限 20。
- 底部条：`已点 {N} 道 · {M} 份 · 推荐 {K} 道` + 推进文案（未达"还差 X 道"/达到"已够，可停手"），右侧「我的点单」。`recommend.js` 的 `recommendDishCount(peopleCount)` → `clamp(round(peopleCount*1.25),2,15)`，异常返回 null（隐藏推荐段）。N=本餐已点菜数、M=Σ 自己 quantity。
- 交互：＋/－ 即时 `submit_order` upsert，本地乐观更新、失败回滚+可读 toast；提交中禁用按钮防连点；减到 0 视为删自己点单。
- 状态门禁：closed/archived 整页只读（隐藏步进器、顶部"点单已结束"），**缩略图放大仍可用**；`MEAL_LOCKED` 等错误按文案前置解释，不做点了才报错。
- 首单后顶部常驻"菜单已锁定"提示（读 `meal.menuLocked`）。

### pages/order/mine 我的点单

- 列表每行：菜名 / 数量 / 备注 / 忌口过敏标签（高亮）/ 编辑 / 删除；数据来源只含自己的订单行。
- 备注（≤200 字自由文本）与忌口过敏（独立字段）分开；忌口用预设标签点选（花生/蛋奶/海鲜/辛辣…）+ 自定义输入，交互与 `dish/edit` chips 一致。
- 底部只有「完成」返回聚餐详情；**无"去支付"**。
- 提示文案："你的点单会合并进全家的点单汇总，做饭和采购的人都能看到。"

### utils/recommend.js + 单测

- 纯函数 `recommendDishCount(peopleCount)`，无副作用、不依赖 wx/云 SDK；边界：人数 <1、>30、非数字 → null。
- 单测覆盖：4→5、8→10、12→15、2→2、非数字→null、越界→null。

## 交付物

```text
miniprogram/pages/order/pick.{js,json,wxml,wxss}
miniprogram/pages/order/mine.{js,json,wxml,wxss}
miniprogram/utils/recommend.js
tests/unit/recommend.test.js
```

## 验收标准

- [ ] 选菜页四要素齐全：分类锚点联动 / 缩略图可放大且失败兜底 / 第二行含做过次数（含"首次做"）/ 底部条含推荐道数
- [ ] 三项展示中任一数据源失败都不阻塞点单（做过次数、图片、推荐各自降级）
- [ ] 加减 upsert 即时提交、乐观回滚、防连点、上限 20；closed 只读且放大仍可用
- [ ] 我的点单备注与忌口独立字段，交互与 dish/edit 一致
- [ ] `recommendDishCount` 单测全过；模拟器端到端：点 3 道后底部条数字正确

## 回报模板（粘贴后填写）

```text
【S4-01 回报】
交付文件：______
做过次数来源：RPC 调用点 / 失败降级验证结果
缩略图：wx.previewImage urls 构造方式 / 失败兜底截图
推荐函数：单测结果 / 边界用例
端到端：模拟器步骤与截图路径
缺陷移交：文件+现象+建议（不自行改他人车道）
```

## 边界

- 不实现采购页（S5）、厨房模式（S6）；不做投票/点赞（P1）。
- 与 PRD v1.1 / 规划 v1.0 / D1 冲突时，以后三者为准。
