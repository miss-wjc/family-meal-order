/**
 * 云服务客户端：全工程唯一实例。
 * 初始化必须同时传 endpoint 与 publishableKey（来自 utils/cloud-config.js）。
 * wx 经诊断适配器包装（只给 request 增加失败日志，不改全局 wx）。
 */
const { createMiniProgramWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram');
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics');
const { publicConfig } = require('./cloud-config');

const cloud = createMiniProgramWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  publishableKey: publicConfig.publishableKey,
  wx: createDiagnosticWx(wx),
});

module.exports = { cloud };
