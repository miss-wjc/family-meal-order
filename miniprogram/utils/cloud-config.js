/**
 * 云服务公开配置（由 WorkBuddy 云服务环境下发）。
 * 只含可公开的 endpoint / publishableKey，不含任何服务端密钥。
 * 禁止在此文件外硬编码 endpoint；初始化统一走 utils/cloud.js。
 */
const publicConfig = {
  endpoint: 'https://mp-api.app.workbuddy.host',
  publishableKey: 'wbpk_e8Y1cNYFIW2bMmazzX7PAl_Y0diz2fl1j2RSz7YOiLjR9EegXCeTCGM',
  // F-52 图片内容安全中转（微信云托管，2026-12-21 部署）。
  // 留空时：开发版允许上传并 console.warn；体验版/正式版 fail-closed（阻断上传，提示未配置）。
  contentCheckEndpoint: 'https://content-check-relay-369663-11-1569751870.sh.run.tcloudbase.com/check-image',
  // 可选：与中转 RELAY_TOKEN 对应的简单校验头（非机密，仅防误用/滥用；中转可留空关闭）。
  contentCheckToken: '',
};

module.exports = { publicConfig };
