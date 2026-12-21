# 微信云托管部署与 GitHub 发布指南（面向新手）

> 适用对象：家庭聚餐点单小程序 · F-52 图片内容安全中转服务（`server/content-check-relay/`）
>
> 目标：把零依赖 Node.js 中转服务部署到**微信云托管**，拿到公网 HTTPS 域名；再把整个项目代码发布到 **GitHub**。
>
> 阅读前提：你已有小程序 AppID（`wxf37a2696788d5b07`）与 AppSecret；AppSecret **只填在云托管控制台环境变量，禁止写进代码或聊天记录**。

---

## 0. 先弄清两件事（避免走弯路）

| 你想做的事 | 实际该怎么做 |
|---|---|
| "部署到 Serverless" | 本项目**只有 `server/content-check-relay/` 需要部署到 Serverless**（微信云托管）。它是给小程序上传图片前做内容安全检测的中转服务。 |
| 小程序本体 | 小程序前端**不部署在 Serverless**，而是在微信开发者工具里上传代码 → 微信公众平台设为"体验版"。详见 `docs/上线发布方案_v1.1_体验版优先.md`。 |
| "发布到 GitHub" | 把整个项目 Git 仓库推送到你的 GitHub 账号，用作代码托管/备份，也可作为云托管的"代码库拉取"来源。 |

三件事互相独立，**可以只做其中一件**。本指南按顺序讲：① GitHub 发布 → ② 云托管部署 → ③ 回填配置联调。

---

## 1. 发布代码到 GitHub

### 1.1 准备 Personal Access Token（PAT）

1. 打开 <https://github.com/settings/tokens> → **Generate new token (classic)**。
2. Note 随便填（如 `family-meal-deploy`）；Expiration 建议 90 天。
3. 勾选权限：**`repo`**（整个仓库读写，含新建仓库）。只需这一个。
4. 生成后**立即复制** token（页面只显示一次）。它等同于你的账号密码，不要发给别人、不要写进代码库。

> 更省心的方式：让助手直接帮你建仓库并推送——把 token 发给助手即可，助手不会把它写入任何文件。
> 你自己操作则按下面 1.2 走。

### 1.2 本地命令行推送（自己操作时用）

```bash
cd "P:/Program Files/2026-12-20-21-05-10"

# 用 token 作为密码推送（<USER> 换成你的 GitHub 用户名，<TOKEN> 换成上面的 token）
git remote add origin https://github.com/<USER>/family-meal-order.git
git branch -M main
git push -u origin main
```

- 若 GitHub 上还没建仓库：先去 <https://github.com/new> 建一个空仓库（**不要**勾选 README/.gitignore/license，否则会与本地冲突），名字建议 `family-meal-order`。
- 推送时弹窗输入用户名 + token（token 当密码用）。
- 推送成功后，标签也要推上去：`git push origin --tags`。

### 1.3 推送后核对

- 浏览器打开 `https://github.com/<USER>/family-meal-order`，能看到 `miniprogram/`、`server/`、`docs/` 等目录即成功。
- 确认**没有** `WX_APPSECRET`、`.env`、token 出现在仓库里（本项目 `.gitignore` 已排除敏感文件，仓库内也不含 AppSecret）。

---

## 2. 部署中转服务到微信云托管

### 2.1 开通云托管

1. 打开微信云托管控制台 <https://cloud.weixin.qq.com/>，用小程序管理员微信扫码登录。
2. 首次使用会让你创建**环境**：
   - 付费模式选**按量付费**（云托管仅支持按量付费环境；新用户通常有免费额度）。
   - 环境名随便填，地域选离你近的。
3. 创建完成后进入环境，左侧菜单找到「云托管」。

### 2.2 关于"选择模板"页面（重要）

首次扫码登录云托管会看到「选择模板」页，列出 Express.js / Spring Boot / Django / Koa / Flask / Laravel 等**一键部署模板**。

**本项目不要选这些模板**——一键模板会自动生成示例项目和依赖，与本项目已有的 `server.js` + `Dockerfile` 冲突。

- 在模板页底部点「**使用自定义部署**」（或「跳过」进入控制台）；
- 进入控制台后走「**新建服务**」→「新建版本」→ 上传代码包 / 代码库拉取，用自己的 Dockerfile 构建。

> 判断标准：只有当你是"从零体验某个框架"时才用一键模板；**已有自己的 Dockerfile 就一律走自定义部署**。

### 2.3 新建服务

1. 云托管页面点「**新建服务**」。
2. 服务名称填：`content-check-relay`（别用中文）。
3. **开启「允许公网访问」**——这一步很关键，不开就没有公网 HTTPS 域名。
4. 创建完成后，服务详情里会看到系统分配的**公网域名**和**内网域名**，形如 `https://content-check-relay-xxxx.ap-shanghai.app.tcloudbase.com`。把公网域名记下来，后面要用。

### 2.4 新建版本（部署代码）

进入服务 →「部署发布」→「新建版本」。有两种上传方式，任选其一：

- **方式 A：本地上传（最快，推荐先跑通）**
  1. 把 `server/content-check-relay/` 目录压缩成 zip（**注意：Dockerfile 必须在压缩包根目录**，不能多套一层文件夹）。
  2. 上传方式选「文件夹」或「ZIP 压缩包」，选中这个 zip。
  3. 端口填 `80`（与 Dockerfile 一致）。
- **方式 B：代码库拉取（GitHub 推送后可用，便于后续更新）**
  1. 上传方式选「代码库拉取」，首次需点击授权 GitHub。
  2. 选中你的仓库 `family-meal-order`。
  3. 代码根目录填 `server/content-check-relay`（Dockerfile 在这个子目录里）。
  4. 端口填 `80`。

### 2.5 配置环境变量（关键，且在服务端）

> **在哪找（易踩坑）**：「选择代码」这一屏展开的「高级设置」只有目标目录 / Dockerfile / 备注 / 灰度发布，**没有环境变量**。
> 首次发布时，环境变量出现在点「发布」后进入的**第 2 步「部署发布」**阶段；
> 若已发布想补配，到顶部 **「服务设置」→「基本信息」** 修改后重新发布。
> 注意：环境变量在创建版本时会锁定进该版本，改完必须重新发布才生效。

在环境变量区域，逐条添加：

| 变量名 | 值 | 说明 |
|---|---|---|
| `WX_APPID` | `wxf37a2696788d5b07` | 小程序 AppID |
| `WX_APPSECRET` | 你的 AppSecret | **只在控制台填，绝不进代码/聊天** |
| `RELAY_TOKEN` | 自定义一串随机字符串（可选） | 简单校验头；填了就要在小程序端 `contentCheckToken` 填一样的值 |
| `PORT` | `80` | 通常平台会注入，显式填更稳妥 |

> 环境变量不写进代码库，改环境变量后需要重新部署版本才生效。

### 2.6 发布版本

1. 提交后可以在「版本列表 → 日志」看构建进度，状态从"创建中"变为"**正常**"即构建成功（一般 1~2 分钟）。
2. 进入「部署发布」Tab，选中刚建好的版本，点「**全量发布**」。
3. 发布后，点「访问公网域名」验证：`https://<你的公网域名>/health` 浏览器打开应返回 `{"ok":true,"mock":false}`。

### 2.7 常见坑

- **Dockerfile 不合法**：多半是上传的 zip 里 Dockerfile 不在根目录，或套了一层文件夹。用方式 B 时代码根目录要填对。
- **一直构建失败**：看构建日志；本项目零依赖，不需要 `npm install`，若日志卡在拉镜像，检查 node:20-alpine 是否可拉取。
- **访问 404 / 连接拒绝**：检查服务是否"允许公网访问"、版本是否"全量发布"、端口是否 80。
- **AppSecret 报错**：微信公众平台需把云托管公网 IP 加白名单，或在"开发管理 → 开发设置"确认 AppSecret 正确。

---

## 3. 回填小程序配置并联调

### 3.1 关键：走私有链路，不配服务器域名

本项目小程序由 **WorkBuddy 第三方平台托管**，服务器域名（request 合法域名）由服务商统一管理，
**你无法在 mp 后台自行添加云托管公网域名**。因此客户端改造为优先走 **云托管私有链路**
`wx.cloud.callContainer`——微信内网通道，**无需配置 request 合法域名**，同时天然抗 DDoS、
后端可直接拿到 openid。

代码已支持双链路（见 `miniprogram/utils/content-check.js`）：
- **私有链路（优先）**：`cloud-config.js` 里 `cloudRunEnv` + `cloudRunService` 同时填写时启用；
- **公网直连（兜底）**：`wx.cloud` 不可用时自动降级到 `contentCheckEndpoint` 的 `wx.request`。

### 3.2 回填配置

打开 `miniprogram/utils/cloud-config.js`，确认：

```js
cloudRunEnv: 'prod-d1guwt0mtaac044da',        // 云托管环境 ID（控制台「环境」可见）
cloudRunService: 'content-check-relay',        // 云托管服务名
contentCheckEndpoint: 'https://<公网域名>/check-image',  // 公网兜底，保留
```

- 环境 ID / 服务名在云托管控制台「环境」与「服务列表」查看，务必与部署时一致。
- 如启用了 `RELAY_TOKEN`，把 `contentCheckToken` 填成相同值。
- **无需**再去 MP 后台配 request 合法域名（托管模式下也配不了）。

### 3.3 真机 / 体验版实测

- 正常图片 → 上传成功，菜品 `image_url` 写入；
- 违规图片 → 提示更换图片，**云存储没有对象、数据库未写入**；
- 断网 / 中转故障 → 提示"内容安全检查失败，请稍后重试"，不上传。

> 私有链路要求小程序与云托管环境已关联（同一 AppID 下开通即自动关联）。
> 若 `wx.cloud.callContainer` 在真机报错，看云托管「运行日志」——能收到请求即链路通。

至此 F-52 内容安全闭环完成。

---

## 4. 一句话清单（照着做）

1. GitHub 建空仓库 → 拿 token → `git push` 代码（本指南第 1 节）。
2. 云托管扫码登录 → 创建按量付费环境 → 新建服务并**开启公网访问** → 记下公网域名。
3. 新建版本上传 `server/content-check-relay/`（Dockerfile 在根）→ 配 `WX_APPID`/`WX_APPSECRET`/`RELAY_TOKEN` → 全量发布。
4. 浏览器测 `/health` 返回 ok。
5. 回填 `cloud-config.js` 的 `cloudRunEnv`/`cloudRunService`（私有链路，免配域名）→ 真机测图片上传。

---

## 附：本仓库为此做的准备

- 新增 `server/content-check-relay/Dockerfile`（node:20-alpine，监听 80，零依赖）。
- 新增 `server/content-check-relay/.dockerignore`（排除 node_modules/测试/文档等）。
- 已验证 `server.js` 本地 mock 模式可正常启动、`/health` 返回 `{ok:true}`。
- 仓库已提交并保持干净，无密钥硬编码。
- 客户端 `content-check.js` 已支持云托管私有链路（`wx.cloud.callContainer`）优先 + 公网兜底，适配第三方托管小程序无法配 request 合法域名的场景；新增 `tests/unit/content-check-client.test.js`（7 项）。
