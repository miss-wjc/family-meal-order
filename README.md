# 家庭聚餐点单微信小程序

面向家庭聚餐的轻量协作工具：只解决「点菜收集 / 采购汇总 / 烹饪步骤查看」三件事。按 PRD v1.1 范围冻结版（已签字）开发，发布计划为**体验版优先**（不备案、不审核）。

## 当前状态（2026-12-20）

| 项 | 状态 |
|---|---|
| 范围 | PRD v1.1 已冻结、已签字。逐行核对：**P0 = 44 项 / P1 = 10 项**（原文“40 项 / 80%”少计 4 项，见 `docs/项目档案.md` E-01；清单未变） |
| 后端路线 | **方案 A：WorkBuddy 云服务**（托管 PostgreSQL + 文件存储 + 登录），用户已确认 |
| 云环境 | ⏸ **暂不开通**（用户 2026-12-20 22:47 决定）：尚无 `publicConfig`，未写任何云数据层代码；D1 暂缓 |
| 小程序骨架 | ✅ `miniprogram/` 已按内置模板 `workbuddy-native-basic@1.0.0` 展开，9 个文件 sha256 与 manifest 全部一致（展开过程见下） |
| 微信开发者工具 | ✅ 已接通：`D:\微信web开发者工具`（v2.02.2612010），服务端口开（22818），已登录，skill v0.3.16；`cli open` 与 `simulator_open_page` 编译首页成功 |
| 小程序 AppID | ✅ 已确认并写入 `miniprogram/project.config.json`：`wx7f4cf718beb0cea0`（projectname `family-meal-order`）；云服务开通后再在应用卡绑定 |
| 版本基线 | ✅ git 已初始化，提交 `a0eb768` + tag **`v0.1.0-baseline`**（33 文件；`.gitignore` 排除 node_modules / project.private.config.json / .workbuddy） |
| 规则纯函数层 | ✅ `miniprogram/utils/rules/`（采购折算 / 状态机 / 快照 / 权限矩阵）：`node --test tests/unit/*.test.js` → **30 通过 / 0 失败 / 11 todo**（todo 为服务端越权 10 条 + 并发 1 条，待云环境集成验证） |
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
│  └─ 开发启动_D1_scaffold指令与验收检查点.md
├─ miniprogram/                 # 小程序工程（原生模板基线，业务开发从 D1 开始）
│  ├─ app.js / app.json / app.wxss / project.config.json / sitemap.json
│  ├─ pages/index/              # 模板首页（占位，D1 起替换）
│  └─ utils/rules/              # 纯函数规则层（purchase / meal-state / snapshot / permission）
├─ tests/
│  ├─ README.md
│  ├─ unit/                     # 纯函数单测（30 通过 / 0 失败 / 11 todo）
│  └─ smoke/                    # 提测冒烟清单（9 步）
├─ scripts/
│  ├─ demo-data.js              # 演示数据（演示家庭 / 3 道菜 / 2 条点单）
│  └─ seed-demo-family.js       # 演示数据写入脚本（骨架，待云环境开通后接入）
├─ .workbuddy/memory/           # 项目指令（MEMORY.md）与工作日志
└─ README.md
```

## 怎么继续（云服务恢复后 D1）

1. **开通云服务**（方案 A 的前提）：当前用户决定暂缓。恢复时在对话里说"开通云服务"，在弹窗里点同意；开通成功后才可建表、写数据层。当前不放行任何"看起来能跑"的本地假数据版本。
2. **读两份额外文档**：`docs/项目指令定稿_v1.0.md`（含可直接粘贴的项目指令）与 `docs/开发启动_D1_scaffold指令与验收检查点.md`（D1 开工指令与检查点）。
3. **打开新会话开工**：按 `docs/P0任务清单_v1.0.md` 的 S0 阶段（F-51 / F-01 / F-50 / F-53 + 数据层）开始。
4. **纯函数单测**：`node --test tests/unit/*.test.js`（规则层已落地：30 通过 / 0 失败 / 11 todo；todo 为 10 条 TC-SEC 服务端越权 + TC-MEAL-010 并发，待云环境集成验证）。
5. **本地验证工程**：`D:/微信web开发者工具/wechatide.cmd -c WorkBuddy simulator_open_page --project "P:/Program Files/2026-12-20-21-05-10/miniprogram" --page pages/index/index`。

## 骨架展开说明（环境偏差记录）

内置展开工具 `workbuddy_miniprogram_scaffold` 报 `template_unavailable: 模板文件哈希不匹配 app.js`。排查结论：本机安装的模板文件是 CRLF 换行，manifest 的 sha256 按 LF 计算（已实测：LF 归一化后的 `app.js` 哈希与 manifest 完全一致）。处理：按模板 `manifest.json` 逐文件展开并做 LF 归一化写入 `miniprogram/`，9/9 文件哈希校验通过——等价于展开工具的成功结果，未手造任何基础文件。换机或修复安装后应重新用工具展开对齐。

## 相关文档

- 范围口径：`docs/PRD_v1.1_范围冻结版.md`
- 决策与债务：`docs/项目档案.md`（D1~D7、E-01、T-01~T-06）
- 测试：`docs/测试保障方案_v1.0.md`（67 条用例、门禁 G-01~G-12）
- 发布：`docs/上线发布方案_v1.1_体验版优先.md`（体验版当天可发；正式版升级见附录 A）
