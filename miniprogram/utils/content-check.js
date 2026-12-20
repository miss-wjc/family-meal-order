/**
 * F-52 图片内容安全：上传前调用服务端中转（server/content-check-relay）做微信官方内容安全检测。
 * 口径：
 * - 已配置 contentCheckEndpoint → POST JSON { imageBase64, contentType }，中转返回 { safe: true|false }；
 *   safe=false 或非 200/非预期响应一律阻断上传（失败关闭）。
 * - 未配置时：开发版（develop）放行并 console.warn 便于本地联调；体验版/正式版 fail-closed。
 */
const { publicConfig } = require('./cloud-config');
const { resolveContentCheckMode, isArrayBuffer } = require('./image-rules');
const { storageError } = require('./storage-errors');

const MAX_CHECK_BYTES = 500 * 1024;

function endpointOf() {
  return typeof publicConfig.contentCheckEndpoint === 'string'
    ? publicConfig.contentCheckEndpoint.trim()
    : '';
}

function envVersionOf() {
  try {
    const info = wx.getAccountInfoSync();
    return (info && info.miniProgram && info.miniProgram.envVersion) || 'release';
  } catch (error) {
    return 'release';
  }
}

function isConfigured() {
  return Boolean(endpointOf());
}

/**
 * 校验图片内容安全（会抛 storageError）：
 * - CONTENT_CHECK_NOT_CONFIGURED（非开发版且未配置中转）
 * - CONTENT_CHECK_UNSAFE（中转明确返回 safe:false，如微信 87014）
 * - CONTENT_CHECK_FAILED（网络/响应异常）
 * 成功返回 { safe: true }
 */
async function checkImageContent(arrayBuffer, contentType) {
  const url = endpointOf();
  const mode = resolveContentCheckMode(url, envVersionOf());
  if (mode === 'dev-bypass') {
    console.warn('[content-check] 未配置 contentCheckEndpoint，开发版跳过图片内容安全检查');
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

  const header = { 'content-type': 'application/json' };
  if (typeof publicConfig.contentCheckToken === 'string' && publicConfig.contentCheckToken.trim()) {
    header['x-relay-token'] = publicConfig.contentCheckToken.trim();
  }

  let res;
  try {
    res = await new Promise((resolve, reject) => {
      wx.request({
        url,
        method: 'POST',
        timeout: 15000,
        header,
        data: {
          imageBase64,
          contentType: contentType || 'image/jpeg',
        },
        success: resolve,
        fail: reject,
      });
    });
  } catch (error) {
    throw storageError('CONTENT_CHECK_FAILED', (error && error.errMsg) || '');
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
};
