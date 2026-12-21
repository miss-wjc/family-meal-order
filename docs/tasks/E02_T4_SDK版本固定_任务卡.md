# E02 派生待办卡 · T4 SDK 依赖版本固定（主控）

| 项 | 内容 |
|---|---|
| 编号 | E-02-T4（来自《方案A口径勘误单 E-02》§五；对应项目档案债务 T-10 第二条） |
| 角色 | 主控（本会话执行，不投喂其他 AI） |
| 工作区 | `P:/Program Files/2026-12-20-21-05-10` |
| 时点 | **S2 开工即刻**（S2 各 AI 会引用 `utils/storage.js` 等，依赖必须先行固定） |
| 唯一可写 | `miniprogram/package.json`（dependencies 字段）、`miniprogram/package-lock.json`、`miniprogram/miniprogram_npm/**`（重建产物） |
| 绝对禁止 | 改 SDK 以外的依赖版本；改 `utils/**` 业务代码；改冻结文档；git 写操作 |

## 背景与问题

`miniprogram/package.json` 当前声明为：
```json
"@tencent-ai/workbuddy-cloud-sdk": "dev"
```
是 dist-tag（`dev`），实际锁定靠 `package-lock.json` 里的精确版本 `0.1.4-dev.7a7e653.202612091055`。提测/发版当天若有人重新 `npm install`，tag 可能指向新版本，导致 `utils/storage.js` 依赖的 SDK 行为漂移（T-10 二进制直传/签名链路刚实测通过，最怕版本变动）。本卡把依赖固定为精确版本并重建构建产物。

## 开工必读

1. `docs/方案A口径勘误单_E-02.md` §五 E-02-T4
2. `docs/项目档案.md` 债务 T-10（第二条：SDK 依赖声明为 dist-tag `dev`）
3. `miniprogram/package.json`、`miniprogram/package-lock.json`（确认当前解析版本）
4. `docs/多AI并行开发_任务分工_v1.0.md` §三（T-10 解除：`storage.js` 依赖链）

## 交付物

- `miniprogram/package.json`：`dev` → 精确版本（从 `package-lock.json` 读取实际解析值，逐字复制，例如 `0.1.4-dev.7a7e653.202612091055`；若 lock 中版本与档案记录不一致，以 lock 为准并在回报中说明差异）。
- `miniprogram/package-lock.json`：与 package.json 一致（必要时用 `npm install --package-lock-only` 或 `npm install` 重生成）。
- `miniprogram/miniprogram_npm/**`：按固定版本重建（`npm install` 后开发者工具"构建 npm"，或按项目现有构建方式）。
- `docs/项目档案.md` 债务表：把 T-10 第二条标记"已回收"（主控在本卡完成后追加一行，不改其他内容）。

## 执行步骤要点

1. 读 `package-lock.json` 确认 SDK 当前精确版本与 integrity。
2. 改 `package.json` 的 `dev` 为该精确版本（带前缀按 lock 原样，不改写）。
3. 执行 `npm install`（在 `miniprogram/` 目录），确认 lock 无意外升级其他依赖；若升级了，回滚并改用精确安装。
4. 在微信开发者工具重建 `miniprogram_npm`（构建 npm），确认编译无报错。
5. **回归冒烟**：确认 `utils/storage.js` 的 SDK 调用（`createSignedUrl` / `remove` / 会话相关）与埋点 `track_event` 在固定版本下仍正常；至少跑一次模拟器登录 + 一次签名/删除（沿用 D13 实测路径）。

## 验收标准

- [ ] `package.json` 依赖为精确版本号，不再是 dist-tag `dev`
- [ ] `package-lock.json` 与之一致，其他依赖未漂移
- [ ] `miniprogram_npm` 重建后编译通过（贴编译结果）
- [ ] 模拟器回归：登录成功、`createSignedUrl`/`remove` 正常、`track_event` 落库
- [ ] 项目档案 T-10 第二条标注已回收；无 git 操作

## 回报模板（发给主控）

```
【E02-T4 SDK 版本固定 · 完成回报】
改动文件：miniprogram/package.json、package-lock.json、miniprogram_npm/（重建）
版本变更：dev -> <精确版本>（lock 原值；与档案记录差异说明）
跑通：编译结果；模拟器登录/签名/删除/埋点回归
没跑通/未覆盖：<如实写；没有写"无">
偏差/需要主控确认：<若有；没有写"无">
```

## 边界

- 只固定 SDK 版本，不升级到新版本、不借机改 SDK 用法；若精确版本在 lock 中查不到，停下回报，不猜版本号。
- 完成后不执行 git，主控统一提交。
