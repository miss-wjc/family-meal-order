# Vercel 部署 F-52 图片内容安全中转（绕开测试号限制）

> 背景：早期用测试号/托管 AppID 时，微信云托管开通被 `-601009`（未绑定手机号）卡住，
> 于是准备了本方案作为绕行路径——把同一个中转服务部署到 Vercel。
> 现已注册正式小程序 `wxf37a2696788d5b07`，**微信云托管可直接开通（推荐，国内访问更稳）**。
> 本方案保留为备选：当 Vercel 域名在国内访问不稳，或云托管账号受限时，可随时切回此方案。
> 无论哪种方案，中转逻辑完全一致，仅环境变量 `WX_APPID` 需与当前小程序一致。
>
> 前置：代码已推送到 GitHub 仓库 `https://github.com/miss-wjc/family-meal-order`（含 `api/` 与 `vercel.json`）。
> AppSecret 只在 Vercel 环境变量里配置，**绝不写进代码/聊天记录**。

---

## 0. 本方案已为你做好的准备

- `api/check-image.js`、`api/health.js`：Vercel Serverless Functions 入口，复用原中转逻辑。
- `vercel.json`：把 `/check-image`、`/health` 重写到对应函数，并配置跨域头。
- `server/content-check-relay/server.js`：导出 `createRelayHandler`，本地运行与 Vercel 共用同一套逻辑（104 项单测通过）。
- 已本地验证：`/health` 和 `/check-image` 均返回 200。

---

## 1. Vercel 导入并部署（约 3 分钟）

1. 打开 <https://vercel.com/>，点 **Sign Up / Log in**，选 **Continue with GitHub**，授权 Vercel 访问你的 GitHub。
2. 进入控制台点 **Add New… → Project**。
3. 在仓库列表里找到 `miss-wjc/family-meal-order`，点 **Import**。
4. 配置页保持默认即可，重点确认：
   - **Framework Preset**：`Other`（项目里 `vercel.json` 已设 `framework: null`）。
   - **Root Directory**：留空（根目录）。
   - **Build Command / Output Directory**：留空（无需构建）。
5. 先别急着点 Deploy，先配环境变量（下一步）。

## 2. 配置环境变量（关键，在服务端）

在同一配置页展开 **Environment Variables**，逐条添加：

| 变量名 | 值 | 说明 |
|---|---|---|
| `WX_APPID` | `wxf37a2696788d5b07` | 小程序 AppID |
| `WX_APPSECRET` | 你的 AppSecret | **只在 Vercel 填，绝不进代码/聊天** |
| `RELAY_TOKEN` | 自定义随机串（可选） | 简单校验头；填了小程序端 `contentCheckToken` 要填一样的值 |

> 环境变量改动后需要 **Redeploy**（Deployments 里对最新一条点 `…` → Redeploy）才生效。

## 3. 部署并拿到公网域名

1. 点 **Deploy**，等 1~2 分钟，状态变 **Ready** 即成功。
2. Vercel 会分配一个域名，形如 `https://family-meal-order-xxx.vercel.app`。记下它。
3. 浏览器验证：
   - `https://<你的域名>/health` → 返回 `{"ok":true,"mock":false}`
   - 若返回 `{"ok":true,"mock":true}`：说明 `RELAY_MOCK=1` 被误设，检查环境变量不要设它。
4. 如果 `/health` 404：检查 `vercel.json` 是否已推送到仓库、部署的是否是最新提交 `f616f95`。

> ⚠️ **国内访问提示**：`*.vercel.app` 域名在国内部分地区访问不稳定。若真机联调发现超时，
> 备选方案：① 在 Vercel 项目 Settings → Domains 绑定你自己的已备案域名（走国内解析更稳）；
> ② 或改用腾讯云 SCF（后续可再做，本方案先跑通闭环）。

## 4. 回填小程序配置并联调

1. 打开 `miniprogram/utils/cloud-config.js`，把：
   ```js
   contentCheckEndpoint: 'https://<你的Vercel域名>/check-image',
   ```
   如启用了 `RELAY_TOKEN`，同时把 `contentCheckToken` 填成相同值。
2. 微信公众平台 / 开发者工具 → 开发管理 → 开发设置 → **服务器域名**：
   - 由于当前是测试号，**真机/体验版可能无法配置合法域名**（这是测试号的固有限制，与中转部署无关）。
   - 模拟器联调：开发者工具勾选「不校验合法域名」（`urlCheck:false`）即可访问。
3. 联调验证：
   - 正常图片 → 上传成功；
   - 违规图片 → 提示更换图片、云存储无对象；
   - 中转故障 → 提示"内容安全检查失败，请稍后重试"。

## 5. 一句话清单

1. Vercel 用 GitHub 登录 → Import `miss-wjc/family-meal-order`。
2. 配 `WX_APPID` / `WX_APPSECRET` / `RELAY_TOKEN` → Deploy。
3. 测 `https://<域名>/health` 返回 `{"ok":true,"mock":false}`。
4. 回填 `cloud-config.js` 的 `contentCheckEndpoint` → 提交推送。
5. 模拟器（不校验域名）或正式号环境真机联调图片上传。

---

## 附：与原微信云托管方案的差异

| 项 | 微信云托管 | 本方案（Vercel） |
|---|---|---|
| 账号要求 | 需小程序绑定手机号（测试号不行） | 只需 GitHub 账号 |
| 公网 HTTPS | 自动分配 | 自动分配 `*.vercel.app` |
| 代码来源 | GitHub 拉取 | GitHub 导入（自动部署） |
| AppID 影响 | 需与小程序一致 | 环境变量 `WX_APPID` 传入即可 |
| 国内访问 | 好（微信内网） | `*.vercel.app` 部分地区不稳定，可绑自定义域名 |
| 中转逻辑 | 同一份 server.js | 同一份 server.js（复用 handler） |

> 将来若换成正式小程序并绑定手机号，可随时切回微信云托管；中转逻辑完全通用，无需改代码。
