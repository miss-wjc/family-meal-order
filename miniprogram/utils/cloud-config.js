/**
 * 云服务公开配置（由 WorkBuddy 云服务环境下发）。
 * 只含可公开的 endpoint / publishableKey，不含任何服务端密钥。
 * 禁止在此文件外硬编码 endpoint；初始化统一走 utils/cloud.js。
 */
const publicConfig = {
  endpoint: 'https://mp-api.app.workbuddy.host',
  // 新应用 wbapp_puMEsbiCA4kHG3E9E0gGhE（2026-12-21 重建，旧环境数据已迁移）。
  publishableKey: 'wbpk_puMEsbiCA4kHG3E9E0gGhE_sJsSS67AnfdbGGxGBk89ciTqSQLjVZbP',
  // F-52 图片内容安全中转（微信云托管，2026-12-21 部署）。
  // 第三方托管模式下无法在 MP 后台配 request 合法域名，因此优先走云托管私有链路 callContainer（免配域名）。
  // cloudRunEnv/cloudRunService 同时填写时走私有链路；否则回退到 contentCheckEndpoint 公网直连。
  cloudRunEnv: 'prod-d1guwt0mtaac044da',
  cloudRunService: 'content-check-relay',
  // 公网直连兜底（模拟器/未走私有链路时）。留空且未配置私有链路时：
  // 开发版允许上传并 console.warn；体验版/正式版 fail-closed（阻断上传，提示未配置）。
  contentCheckEndpoint: 'https://content-check-relay-369663-11-1569751870.sh.run.tcloudbase.com/check-image',
  // 可选：与中转 RELAY_TOKEN 对应的简单校验头（非机密，仅防误用/滥用；中转可留空关闭）。
  contentCheckToken: '',
};

module.exports = { publicConfig };
