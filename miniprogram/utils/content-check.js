/**
 * F-52 图片内容安全：上传前调用服务端中转（server/content-check-relay）做微信官方内容安全检测。
 * 调用方式（按优先级）：
 * 1) 云托管私有链路 wx.cloud.callContainer —— 走微信内网，无需在 MP 后台配 request 合法域名。
 *    适用第三方托管小程序（服务器域名由服务商托管、无法自行添加域名的场景）。
 *    需 cloudRunEnv + cloudRunService 同时配置，且调用前 wx.cloud.init 已初始化。
 * 2) 公网直连 wx.request(contentCheckEndpoint) —— 兜底，需该域名在 request 合法域名内。
 * 口径：
 * - POST JSON { imageBase64, contentType }，中转返回 { safe:true|false }；
 *   safe=false 或非 200/非预期响应一律阻断上传（失败关闭）。
 * - 两种链路都未配置时：开发版放行并 console.warn；体验版/正式版 fail-closed。
 */
const { publicConfig } = require('./cloud-config');
const { resolveContentCheckMode, isArrayBuffer } = require('./image-rules');
const { storageError } = require('./storage-errors');

const MAX_CHECK_BYTES = 500 * 1024;
const CHECK_PATH = '/check-image';
let cloudInited = false;

function str(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function cloudRunConfig() {
  const env = str(publicConfig.cloudRunEnv);
  const service = str(publicConfig.cloudRunService);
  return env && service ? { env, service } : null;
}

function endpointOf() {
  return str(publicConfig.contentCheckEndpoint);
}

function useCloudRun() {
  return Boolean(cloudRunConfig());
}

function envVersionOf(wx) {
  try {
    const info = wx.getAccountInfoSync();
    return (info && info.miniProgram && info.miniProgram.envVersion) || 'release';
  } catch (error) {
    return 'release';
  }
}

function isConfigured() {
  return useCloudRun() || Boolean(endpointOf());
}

/** 决定本次调用走哪条链路：优先私有链路；wx.cloud 不可用时降级公网直连。 */
function pickTransport(wx) {
  const cloudRun = useCloudRun();
  if (cloudRun && cloudRunAvailable(wx)) return 'cloudrun';
  if (cloudRun && !cloudRunAvailable(wx) && endpointOf()) return 'https';
  if (cloudRun) return 'cloudrun-unavailable'; // 仅配了私有链路但 wx.cloud 不可用，且无公网兜底
  return endpointOf() ? 'https' : 'none';
}

function headerOf() {
  const header = { 'content-type': 'application/json' };
  if (typeof publicConfig.contentCheckToken === 'string' && publicConfig.contentCheckToken.trim()) {
    header['x-relay-token'] = publicConfig.contentCheckToken.trim();
  }
  return header;
}

/** 私有链路可用性：wx.cloud.callContainer 存在即视为可用（云托管走内网，无需 init 指定网关）。 */
function cloudRunAvailable(wx) {
  return Boolean(wx && wx.cloud && typeof wx.cloud.callContainer === 'function');
}

/** 私有链路：wx.cloud.callContainer，返回与 wx.request 一致的 { statusCode, data } 形态。 */
function callViaCloudRun(wx, data) {
  const cfg = cloudRunConfig();
  return new Promise((resolve, reject) => {
    wx.cloud.callContainer({
      config: { env: cfg.env },
      path: CHECK_PATH,
      method: 'POST',
      header: Object.assign({ 'X-WX-SERVICE': cfg.service }, headerOf()),
      data,
      success: (res) => resolve(normalizeResponse(res)),
      fail: reject,
    });
  });
}

/** 公网直连：wx.request，兼容旧方式。 */
function callViaHttps(wx, data) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: endpointOf(),
      method: 'POST',
      timeout: 15000,
      header: headerOf(),
      data,
      success: (res) => resolve(normalizeResponse(res)),
      fail: reject,
    });
  });
}

/** callContainer 的返回是 { statusCode, data }，个别基础库直接把 body 放 data；统一归一化。 */
function normalizeResponse(res) {
  if (!res || typeof res !== 'object') return res;
  if (typeof res.statusCode !== 'number') {
    return { statusCode: 200, data: res };
  }
  return res;
}

/**
 * 校验图片内容安全（会抛 storageError）：
 * - CONTENT_CHECK_NOT_CONFIGURED（非开发版且未配置任何中转）
 * - CONTENT_CHECK_UNSAFE（中转明确返回 safe:false，如微信 87014）
 * - CONTENT_CHECK_FAILED（网络/响应异常）
 * 成功返回 { safe: true }。
 * @param {ArrayBuffer} arrayBuffer 图片二进制
 * @param {string} contentType 图片 MIME
 * @param {object} [wxImpl] 可选：注入的 wx 对象（仅测试用；默认取全局 wx）
 */
async function checkImageContent(arrayBuffer, contentType, wxImpl) {
  const wx = wxImpl || global.wx;
  if (!wx) throw storageError('CONTENT_CHECK_FAILED', 'NO_WX');

  const transport = pickTransport(wx);
  // 私有链路路径视为"已配置"；公网按原判定；完全没配则走 dev-bypass / fail-closed。
  const configuredForMode = transport === 'cloudrun' || transport === 'https' || transport === 'cloudrun-unavailable';
  const mode = resolveContentCheckMode(configuredForMode ? '/configured' : '', envVersionOf(wx));
  if (mode === 'dev-bypass') {
    console.warn('[content-check] 未配置云托管/公网中转，开发版跳过图片内容安全检查');
    return { safe: true, skipped: true };
  }
  if (mode !== 'relay') throw storageError('CONTENT_CHECK_NOT_CONFIGURED');
  if (!isArrayBuffer(arrayBuffer) || arrayBuffer.byteLength <= 0) {
    throw storageError('IMAGE_INVALID');
  }
  if (arrayBuffer.byteLength > MAX_CHECK_BYTES) {
    throw storageError('IMAGE_TOO_LARGE');
  }

  let imageBase64 = '';
  try {
    imageBase64 = wx.arrayBufferToBase64(arrayBuffer);
  } catch (error) {
    throw storageError('IMAGE_INVALID');
  }

  const data = { imageBase64, contentType: contentType || 'image/jpeg' };
  let res;
  try {
    if (transport === 'cloudrun') {
      res = await callViaCloudRun(wx, data);
    } else if (transport === 'https') {
      res = await callViaHttps(wx, data);
    } else {
      // cloudrun-unavailable：配了私有链路但 wx.cloud 不可用且无公网兜底
      throw new Error('WX_CLOUD_UNAVAILABLE');
    }
  } catch (error) {
    throw storageError('CONTENT_CHECK_FAILED', (error && error.errMsg) || error.message || '');
  }

  const body = res && res.data;
  if (!res || res.statusCode !== 200 || !body || typeof body !== 'object') {
    throw storageError('CONTENT_CHECK_FAILED', res && res.statusCode);
  }
  if (body.safe === true) return { safe: true };
  if (body.safe === false) {
    throw storageError('CONTENT_CHECK_UNSAFE', body.code || body.errcode || '');
  }
  throw storageError('CONTENT_CHECK_FAILED', 'BAD_RELAY_RESPONSE');
}

module.exports = {
  checkImageContent,
  isConfigured,
  // 仅供测试/内部使用
  _internal: { callViaCloudRun, callViaHttps, normalizeResponse, cloudRunConfig, pickTransport, cloudRunAvailable },
};
