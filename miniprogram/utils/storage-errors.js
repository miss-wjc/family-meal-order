/**
 * 图片上传 / 存储 / 内容安全的客户端错误码与中文文案（非 RPC 错误，独立于 utils/rpc.js）。
 * 页面捕获后用 storageMessageOf(err) 展示；错误对象带 .code。
 */
const STORAGE_MESSAGES = {
  IMAGE_CANCELLED: '未选择图片',
  IMAGE_TYPE_INVALID: '仅支持 JPG / PNG / WebP 图片',
  IMAGE_INVALID: '图片读取失败，请重试',
  IMAGE_TOO_LARGE: '图片过大，压缩后仍超过 500KB，请更换图片',
  STORAGE_NO_SESSION: '登录已过期，请返回首页重试',
  INVALID_STORAGE_PATH: '图片地址不合法',
  STORAGE_UPLOAD_FAILED: '图片上传失败，请重试',
  STORAGE_SIGN_FAILED: '图片加载失败，请重试',
  STORAGE_REMOVE_FAILED: '图片清理失败',
  CONTENT_CHECK_NOT_CONFIGURED: '图片内容安全服务未配置，暂不能上传',
  CONTENT_CHECK_UNSAFE: '图片未通过内容安全检查，请更换后重试',
  CONTENT_CHECK_FAILED: '内容安全检查失败，请稍后重试',
  UNKNOWN: '操作失败，请重试',
};

function storageError(code, detail) {
  const key = Object.prototype.hasOwnProperty.call(STORAGE_MESSAGES, code) ? code : 'UNKNOWN';
  const err = new Error(STORAGE_MESSAGES[key]);
  err.code = key;
  if (detail !== undefined) err.detail = detail;
  return err;
}

function storageMessageOf(input, overrides) {
  let code = 'UNKNOWN';
  if (typeof input === 'string') code = input;
  else if (input && typeof input.code === 'string' && input.code) code = input.code;
  if (overrides && overrides[code]) return overrides[code];
  return STORAGE_MESSAGES[code] || STORAGE_MESSAGES.UNKNOWN;
}

module.exports = {
  STORAGE_MESSAGES,
  storageError,
  storageMessageOf,
};
