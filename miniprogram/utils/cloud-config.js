/**
 * 云服务公开配置（由 WorkBuddy 云服务环境下发）。
 * 只含可公开的 endpoint / publishableKey，不含任何服务端密钥。
 * 禁止在此文件外硬编码 endpoint；初始化统一走 utils/cloud.js。
 */
const publicConfig = {
  endpoint: 'https://mp-api.app.workbuddy.host',
  publishableKey: 'wbpk_e8Y1cNYFIW2bMmazzX7PAl_Y0diz2fl1j2RSz7YOiLjR9EegXCeTCGM',
};

module.exports = { publicConfig };
