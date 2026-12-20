# 家庭聚餐点单微信小程序

面向家庭聚餐的轻量协作工具：只解决「点菜收集 / 采购汇总 / 烹饪步骤查看」三件事。按 PRD v1.1 范围冻结版（已签字）开发，发布计划为**体验版优先**（不备案、不审核）。

## 当前状态（2026-12-20 23:10 更新）

| 项 | 状态 |
|---|---|
| 范围 | PRD v1.1 已冻结、已签字。逐行核对：**P0 = 44 项 / P1 = 10 项**（原文“40 项 / 80%”少计 4 项，见 `docs/项目档案.md` E-01；清单未变） |
| 后端路线 | **方案 A：WorkBuddy 云服务**（托管 PostgreSQL + 文件存储 + 登录），用户已确认 |
| 云环境 | ✅ **已激活**：应用「家庭聚餐点单」`wbapp_e8Y1cNYFIW2bMmazzX7PAl`（active / normal）；`endpoint = https://mp-api.app.workbuddy.host`，`publishableKey` 在 `miniprogram/utils/cloud-config.js` |
| D1 数据层 | ✅ 10 张表（PRD 9 张 + `analytics_events`）+ 9 条 RLS SELECT 策略 + 13 个函数（业务 RPC 7：`app_login`/`submit_order`/`generate_shopping_list`/`delete_meal`/`restore_meal`/`delete_account`/`track_event`；辅助判定 5；内部 `gen_invite_code` 1）；客户端 `authenticated` 仅 SELECT，写操作全部走 SECURITY DEFINER RPC；SQL 事务级越权/锁单/折算/保护/软删/注销/埋点测试通过（详见 `docs/D1_数据层与权限映射.md`） |
| D1 客户端 | ✅ `utils/cloud.js`（单例 + 诊断适配）、`utils/analytics.js`、首页（隐私弹窗 → 登录 → 头像昵称 → 我的家庭空态）、隐私页（含注销）；npm 构建 SDK `0.1.4-dev.7a7e653.202612091055` 通过 |
| 登录 | ⛔ **阻塞**：`signInWithWechat` 返回 `403 access_denied「小程序未授权给 WorkBuddy」` → 需在 WorkBuddy 应用卡预览面板右上角「分享」→「绑定已有小程序」扫码绑定 `wx7f4cf718beb0cea0`；页面当前正确停在「登录失败 / 重试登录」态 |
| 小程序骨架 | ✅ `miniprogram/` 基于内置模板 `workbuddy-native-basic@1.0.0`，9 个文件 sha256 与 manifest 全部一致（展开过程见下） |
| 微信开发者工具 | ✅ 已接通：`D:\微信web开发者工具`（v2.02.2612010），服务端口开（22818），已登录，skill v0.3.16；模拟器验证首启隐私弹窗 / 同意 / 拒绝 / 登录失败态 |
| 小程序 AppID | ✅ 已确认并写入 `miniprogram/project.config.json`：`wx7f4cf718beb0cea0`（projectname `family-meal-order`，本地 `urlCheck:false`） |
| 版本基线 | ✅ git 已初始化，提交 `a0eb768` + tag **`v0.1.0-baseline`**（33 文件）；D1 代码与文档待提交（已忽略 node_modules / miniprogram_npm / project.private.config.json / .workbuddy） |
| 规则纯函数层 | ✅ `miniprogram/utils/rules/`（采购折算 / 状态机 / 快照 / 权限矩阵）：`node --test tests/unit/*.test.js` → **30 通过 / 0 失败 / 11 todo**（todo 为服务端越权 10 条 + 并发 1 条，已在 SQL 事务测试中覆盖对应断言） |
| 测试 / 上线方案 | ✅ 已出：`docs/测试保障方案_v1.0.md`、`docs/上线发布方案_v1.1_体验版优先.md` |

## 目录

```
2026-12-20-21-05-10/
├─ docs/                        # 冻结文档与配置（AI 只读；改口径必须走变更）
│  ├─ AI开发配置与技能建议.md
│  ├─ PRD_v1.1_范围冻结版.md
│  ├─ 测试保障方案_v1.0.md
│  ├─ 上线发布方案_v1.1_体验版优先.md
│  ├─ 家庭聚餐点单小程序_产品评审报告.md
│  ├─ 项目档案.md
│  ├─ 项目指令定稿_v1.0.md
│  ├─ P0任务清单_v1.0.md
│  ├─ D1_数据层与权限映射.md      # D1 新增：表/RLS/RPC、25 行权限矩阵对照、验证记录
│  └─ 开发启动_D1_scaffold指令与验收检查点.md
├─ miniprogram/                 # 小程序工程（原生）
│  ├─ app.js / app.json / app.wxss / project.config.json / sitemap.json
│  ├─ pages/index/              # 首页：隐私弹窗 → 微信登录 → 头像昵称 → 我的家庭（空态）
│  ├─ pages/privacy/            # 隐私保护指引 + 注销账号入口
│  ├─ utils/cloud.js            # 云 SDK 单例（publicConfig 初始化 + 诊断适配）
│  ├─ utils/cloud-config.js     # 公开配置（endpoint / publishableKey）
│  ├─ utils/analytics.js        # 埋点统一入口（track_event RPC）
│  └─ utils/rules/              # 纯函数规则层（purchase / meal-state / snapshot / permission）
├─ tests/
│  ├─ README.md
│  ├─ unit/                     # 纯函数单测（30 通过 / 0 失败 / 11 todo）
│  └─ smoke/                    # 提测冒烟清单（9 步）
├─ scripts/
│  ├─ demo-data.js              # 演示数据（演示家庭 / 3 道菜 / 2 条点单）
│  └─ seed-demo-family.js       # 演示数据写入脚本（骨架，待 S1 家庭/菜品 RPC 落地后接入）
├─ .workbuddy/memory/           # 项目指令（MEMORY.md）与工作日志
└─ README.md
```

## 怎么继续

1. **解除登录阻塞（唯一硬前置）**：在 WorkBuddy 打开「家庭聚餐点单」应用卡预览面板 → 右上角「分享」→「绑定已有小程序」→ 用小程序管理员微信扫码授权 `wx7f4cf718beb0cea0`；并核对云服务管理页「登录方式 → 微信登录」开关为开启。绑定后刷新模拟器、点「重试登录」，即可走通 `wx.login → signInWithWechat → app_login → 首页家庭列表`。
2. **真机 / 体验版域名**：微信公众平台 → 开发管理 → 开发设置 → 服务器域名，把 `https://mp-api.app.workbuddy.host` 加入 request 合法域名（开发者工具本地用 `urlCheck:false`，仅在模拟器有效）。
3. **读两份文档**：`docs/D1_数据层与权限映射.md`（已落地表/RLS/RPC、25 行权限对照、验证记录与待复评取舍）与 `docs/项目指令定稿_v1.0.md`。
4. **下一阶段**：D1 登录验收通过后进入 S1（家庭/邀请/成员/聚餐/状态机），按 `docs/P0任务清单_v1.0.md` 推进。
5. **纯函数单测**：`node --test tests/unit/*.test.js` → 30 通过 / 0 失败 / 11 todo。
6. **本地验证工程**：`D:/微信web开发者工具/wechatide.cmd -c WorkBuddy simulator_refresh --project "P:/Program Files/2026-12-20-21-05-10/miniprogram"`。

## 骨架展开说明（环境偏差记录）

内置展开工具 `workbuddy_miniprogram_scaffold` 报 `template_unavailable: 模板文件哈希不匹配 app.js`。排查结论：本机安装的模板文件是 CRLF 换行，manifest 的 sha256 按 LF 计算（已实测：LF 归一化后的 `app.js` 哈希与 manifest 完全一致）。处理：按模板 `manifest.json` 逐文件展开并做 LF 归一化写入 `miniprogram/`，9/9 文件哈希校验通过——等价于展开工具的成功结果，未手造任何基础文件。换机或修复安装后应重新用工具展开对齐。

## 相关文档

- 范围口径：`docs/PRD_v1.1_范围冻结版.md`
- 决策与债务：`docs/项目档案.md`（D1~D10、E-01、T-01~T-08）
- D1 数据层与权限：`docs/D1_数据层与权限映射.md`
- 测试：`docs/测试保障方案_v1.0.md`（67 条用例、门禁 G-01~G-12）
- 发布：`docs/上线发布方案_v1.1_体验版优先.md`（体验版当天可发；正式版升级见附录 A）
