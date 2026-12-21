# F-52 图片内容安全中转（content-check-relay）

小程序端不能持有 `AppSecret`，也不能直接调用微信服务端接口 `wxa/img_sec_check`。
本目录提供一个**零依赖** Node.js（>= 18）HTTP 中转：客户端上传图片前先调用它，由它换 `access_token` 并转发微信官方图片内容安全检测。

> 当前状态：代码与单测已完成；**尚未部署到公网、未使用真实 AppID/AppSecret 联调**。
> 部署完成并回填 `miniprogram/utils/cloud-config.js` 的 `contentCheckEndpoint` 后，F-52 才闭环。

## 1. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 健康检查 `{ ok: true, mock }` |
| POST | `/check-image` | 请求 JSON `{ imageBase64, contentType }`（`contentType` 仅 `image/jpeg|image/jpg|image/png|image/webp`，图片 ≤1MB） |

响应：

- `200 { safe: true, errcode: 0 }`：通过
- `200 { safe: false, code: "RISKY_CONTENT", errcode: 87014 }`：未通过（客户端提示更换图片且**不上传**）
- `400` 参数错误；`401` 校验头不匹配；`413` 图片超 1MB；`500` 未配置凭据；`502` 微信接口/网络异常（客户端按「内容安全检查失败，请稍后重试」阻断上传）

## 2. 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `WX_APPID` | 生产必填 | 小程序 AppID（当前 `wxf37a2696788d5b07`） |
| `WX_APPSECRET` | 生产必填 | 小程序 AppSecret（**只配在服务端环境变量，禁止写入代码库/聊天记录/前端**） |
| `RELAY_TOKEN` | 可选 | 简单校验头；配置后客户端需在 `cloud-config.contentCheckToken` 填相同值，请求带 `x-relay-token` |
| `PORT` / `HOST` | 可选 | 默认 `8787` / `0.0.0.0` |
| `RELAY_MOCK=1` | 本地联调可选 | 不调微信、无需凭据，所有合法请求直接返回 `{ safe: true, mock: true }` |

## 3. 本地运行 / 自测

```bash
# 1) 单测（不联网、不需要凭据；用注入的 fetch 模拟微信接口）
node --test tests/unit/content-relay.test.js

# 2) 本地 mock 模式（联调小程序端用）
RELAY_MOCK=1 PORT=8787 node server/content-check-relay/server.js

# 3) 生产模式（需先设置环境变量 WX_APPID / WX_APPSECRET）
PORT=8787 node server/content-check-relay/server.js
```

小程序端本地联调（仅开发版）：临时把 `miniprogram/utils/cloud-config.js` 的 `contentCheckEndpoint` 改为 `http://127.0.0.1:8787/check-image`（模拟器 `urlCheck:false` 可访问 localhost），联调完**恢复为空**。
未配置 `contentCheckEndpoint` 时：开发版（`envVersion=develop`）会跳过检测并 `console.warn`；**体验版/正式版 fail-closed**（阻断上传并提示「图片内容安全服务未配置，暂不能上传」）。

## 4. 部署到公网（任选其一，需 HTTPS）

- 自有服务器 / 容器：上传本目录 `server.js`，用 `node server.js` 启动（可用 pm2/systemd 守护），前置 Nginx/Caddy 配 HTTPS 与请求体上限 ≥2MB。
- 微信云托管 / 其他 Serverless：把 `server.js` 作为 HTTP 服务入口，配置上述环境变量；确认外网可访问 `/health`。

部署后：

1. 在 `miniprogram/utils/cloud-config.js` 填写 `contentCheckEndpoint: 'https://<你的域名>/check-image'`（如启用 `RELAY_TOKEN` 同时填 `contentCheckToken`）。
2. 在微信公众平台（AppID `wxf37a2696788d5b07`）把中转域名加入 **request 合法域名**（`https://mp-api.app.workbuddy.host` 也需加入）。
3. 真机 / 体验版实测：正常图片上传成功；违规图片被拒且云存储无对象、`dishes.image_url` 未写入。

## 5. 已知边界

- 微信 `img_sec_check` 为同步接口，文档口径图片 ≤1MB、PNG/JPEG/JPG（WebP 支持情况以微信实际返回为准；不支持时中转返回 `502 WECHAT_API_ERROR`，客户端提示稍后重试/更换图片）。小程序端 F-14 已先压缩到 ≤500KB。
- 微信内容安全接口为异步/人工复审补充机制的场景（如用户举报），不在本轮范围。
- 中转不存储任何图片与 base64，不打印请求体；`error` 日志只记录 errcode / message。
- `RELAY_TOKEN` 会随小程序包公开，仅用于防误用，不是强鉴权；公网部署建议在网关层加 IP/频率限制。
