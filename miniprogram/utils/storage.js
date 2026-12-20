/**
 * 云存储图片上传 / 签名 / 清理（T-10 解法，主控唯一维护）。
 *
 * 背景：SDK `cloud.storage.upload` 依赖 `createMiniProgramFetch`，该适配层仅支持字符串 body，
 * 无法发送 ArrayBuffer/FormData（dev 与 latest 0.1.4 均未修复）。
 * 解法：JSON 类操作继续走 SDK（`cloud.auth.getSession` / `cloud.storage.createSignedUrl` / `remove`），
 * 仅二进制上传改用原生 `wx.request` 直传网关：`POST /.cloud/storage/object/runtime/<path>`，
 * 带 `x-wb-webapp-access-key`（publishableKey）+ `Authorization: Bearer <accessToken>`，实测 200。
 *
 * 菜品图片链路（F-14/F-52）：
 *   pickAndUploadDishImage()
 *     → wx.chooseMedia（相册/拍照）
 *     → processImageFile：类型校验 + 压缩（长边 ≤1280、≤500KB，最多 6 次）+ 读 ArrayBuffer
 *     → uploadProcessedDishImage：内容安全检查（不通过不上传）→ 直传 shared/<uid>/dishes/<uuid>.<ext>
 *   返回 { path, size, width, height, ext }；`dishes.image_url` 存 path（不是签名 URL）。
 *   渲染：signDishImage(path) → 300s 短签名 URL → `<image src>`；列表/详情 onShow 时重新解析即可。
 */
const { cloud } = require('./cloud');
const { publicConfig } = require('./cloud-config');
const imageRules = require('./image-rules');
const { checkImageContent } = require('./content-check');
const { storageError } = require('./storage-errors');

const SIGNED_URL_TTL = 300;
const SIGN_CACHE = new Map();
const TOKEN_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function generateObjectToken() {
  let rand = '';
  for (let i = 0; i < 20; i += 1) {
    rand += TOKEN_CHARS.charAt(Math.floor(Math.random() * TOKEN_CHARS.length));
  }
  return Date.now().toString(36) + rand;
}

function isAbsoluteHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

function callWx(api, options) {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx[api] !== 'function') {
      reject(new Error('WX_API_UNAVAILABLE:' + api));
      return;
    }
    wx[api](Object.assign({}, options, { success: resolve, fail: reject }));
  });
}

async function getSessionOrThrow() {
  let res;
  try {
    res = await cloud.auth.getSession();
  } catch (error) {
    throw storageError('STORAGE_NO_SESSION', error && error.message);
  }
  const data = res && res.data;
  if (!data || !data.accessToken || !data.user || !data.user.id) {
    throw storageError('STORAGE_NO_SESSION');
  }
  return { token: data.accessToken, uid: data.user.id };
}

function readFileArrayBuffer(filePath) {
  const fs = wx.getFileSystemManager();
  return new Promise((resolve, reject) => {
    fs.readFile({
      filePath,
      success(res) {
        const data = res && res.data;
        if (imageRules.isArrayBuffer(data)) {
          resolve(data);
          return;
        }
        if (data && imageRules.isArrayBuffer(data.buffer)) {
          const offset = Number(data.byteOffset) || 0;
          const length = Number(data.byteLength) || 0;
          resolve(offset === 0 && length === data.buffer.byteLength ? data.buffer : data.buffer.slice(offset, offset + length));
          return;
        }
        reject(new Error('NOT_ARRAY_BUFFER'));
      },
      fail: reject,
    });
  });
}

async function getFileSize(filePath) {
  const fs = wx.getFileSystemManager();
  if (typeof fs.statSync === 'function') {
    try {
      const stats = fs.statSync(filePath);
      if (stats && Number.isFinite(Number(stats.size))) return Number(stats.size);
    } catch (error) {
      // 回退到 wx.getFileInfo
    }
  }
  const res = await callWx('getFileInfo', { filePath });
  const size = Number(res && res.size);
  if (!Number.isFinite(size)) throw new Error('FILE_SIZE_UNAVAILABLE');
  return size;
}

async function getImageInfo(src) {
  const res = await callWx('getImageInfo', { src });
  return {
    width: Number(res && res.width),
    height: Number(res && res.height),
    type: (res && res.type) || '',
  };
}

/**
 * 调 wx.compressImage；若带 compressedWidth 不被支持则退回仅质量压缩重试一次。
 */
async function compressImageFile(src, quality, compressedWidth) {
  try {
    const res = await callWx('compressImage', {
      src,
      quality,
      compressedWidth,
    });
    if (res && res.tempFilePath) return res.tempFilePath;
  } catch (error) {
    // 某些基础库/平台不支持 compressedWidth，降级为仅质量压缩
  }
  const res = await callWx('compressImage', { src, quality });
  if (!res || !res.tempFilePath) throw new Error('COMPRESS_FAILED');
  return res.tempFilePath;
}

/**
 * 本地图片预处理（不联网）：
 * 校验类型（jpg/png/webp）→ 若超 500KB 或长边 >1280 则循环压缩 → 读取 ArrayBuffer。
 * 返回 { filePath, buffer, size, width, height, ext, contentType }；
 * 失败抛 storageError（IMAGE_TYPE_INVALID / IMAGE_INVALID / IMAGE_TOO_LARGE）。
 */
async function processImageFile(filePath) {
  if (!filePath || typeof filePath !== 'string') throw storageError('IMAGE_INVALID');

  let info;
  try {
    info = await getImageInfo(filePath);
  } catch (error) {
    throw storageError('IMAGE_INVALID', error && error.errMsg);
  }
  let width = Number(info.width) || 0;
  let height = Number(info.height) || 0;
  let ext = imageRules.normalizeExt(info.type) || imageRules.extOfPath(filePath);
  if (!ext) throw storageError('IMAGE_TYPE_INVALID');
  if (!(width > 0) || !(height > 0)) throw storageError('IMAGE_INVALID');

  let size;
  try {
    size = await getFileSize(filePath);
  } catch (error) {
    throw storageError('IMAGE_INVALID', error && (error.errMsg || error.message));
  }

  let currentPath = filePath;
  let attempts = 0;
  while (true) {
    const plan = imageRules.planCompressAttempt({ width, height, size }, attempts);
    if (plan.done) break;
    if (plan.code) throw storageError(plan.code);

    let nextPath;
    try {
      nextPath = await compressImageFile(currentPath, plan.quality, plan.compressedWidth);
    } catch (error) {
      throw storageError('IMAGE_TOO_LARGE', error && (error.errMsg || error.message));
    }
    currentPath = nextPath;
    attempts += 1;

    try {
      size = await getFileSize(currentPath);
      const nextInfo = await getImageInfo(currentPath);
      width = Number(nextInfo.width) || width;
      height = Number(nextInfo.height) || height;
      const nextExt = imageRules.normalizeExt(nextInfo.type);
      if (nextExt) ext = nextExt;
    } catch (error) {
      throw storageError('IMAGE_INVALID', error && (error.errMsg || error.message));
    }
  }

  let buffer;
  try {
    buffer = await readFileArrayBuffer(currentPath);
  } catch (error) {
    throw storageError('IMAGE_INVALID', error && (error.errMsg || error.message));
  }

  const check = imageRules.validateUploadedImage({
    size: buffer.byteLength,
    width,
    height,
    type: ext,
  });
  if (!check.ok) throw storageError(check.code);

  return {
    filePath: currentPath,
    buffer,
    size: check.size,
    width: check.width,
    height: check.height,
    ext: check.ext,
    contentType: check.contentType,
  };
}

/**
 * 原生直传云存储对象（低层）：path 必须属于当前登录用户（shared/<uid>/... 或 users/<uid>/...）。
 * 返回 { path, id, key }；失败抛 STORAGE_NO_SESSION / INVALID_STORAGE_PATH / STORAGE_UPLOAD_FAILED。
 */
async function uploadStorageObject(options) {
  const opt = options || {};
  const path = opt.path;
  const buffer = opt.buffer;
  const contentType = imageRules.contentTypeOf(opt.contentType || '');
  if (!imageRules.isStoragePath(path)) throw storageError('INVALID_STORAGE_PATH');
  if (!imageRules.isArrayBuffer(buffer) || buffer.byteLength <= 0) throw storageError('IMAGE_INVALID');
  if (!contentType) throw storageError('IMAGE_TYPE_INVALID');

  const session = await getSessionOrThrow();
  if (!imageRules.isOwnStoragePath(path, session.uid)) {
    throw storageError('INVALID_STORAGE_PATH');
  }

  const url = publicConfig.endpoint + '/.cloud/storage/object/runtime/' + path;
  let res;
  try {
    res = await new Promise((resolve, reject) => {
      wx.request({
        url,
        method: 'POST',
        data: buffer,
        timeout: 30000,
        header: {
          'x-wb-webapp-access-key': publicConfig.publishableKey,
          Authorization: 'Bearer ' + session.token,
          'content-type': contentType,
          'cache-control': 'max-age=3600',
          'x-upsert': 'true',
          'X-Client-Info': 'fm-storage/1.0',
        },
        success: resolve,
        fail: reject,
      });
    });
  } catch (error) {
    throw storageError('STORAGE_UPLOAD_FAILED', error && error.errMsg);
  }

  if (!res || res.statusCode < 200 || res.statusCode >= 300) {
    throw storageError('STORAGE_UPLOAD_FAILED', res && res.statusCode);
  }
  let body = res.data;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (error) {
      body = null;
    }
  }
  if (!body || typeof body !== 'object' || !body.Key) {
    throw storageError('STORAGE_UPLOAD_FAILED', 'BAD_UPLOAD_RESPONSE');
  }
  return { path, id: body.Id || '', key: body.Key, contentType };
}

/**
 * 上传预处理后的菜品图片：
 * 1) 内容安全检测（F-52，先于落存储；未通过/失败均不上传）
 * 2) 生成 shared/<uid>/dishes/<token>.<ext> 并直传
 * 返回 { path, id, key, size, width, height, ext }。
 */
async function uploadProcessedDishImage(processed) {
  const p = processed || {};
  if (!imageRules.isArrayBuffer(p.buffer) || p.buffer.byteLength <= 0) {
    throw storageError('IMAGE_INVALID');
  }
  const ext = imageRules.normalizeExt(p.ext) || imageRules.extOfPath(p.filePath || '');
  const check = imageRules.validateUploadedImage({
    size: p.buffer.byteLength,
    width: p.width,
    height: p.height,
    type: ext,
  });
  if (!check.ok) throw storageError(check.code);

  // F-52：不通过不落库（先检测后上传）
  await checkImageContent(p.buffer, check.contentType);

  const session = await getSessionOrThrow();
  const path = imageRules.buildDishImagePath(session.uid, check.ext, generateObjectToken());
  const uploaded = await uploadStorageObject({
    path,
    buffer: p.buffer,
    contentType: check.contentType,
  });
  return {
    path: uploaded.path,
    id: uploaded.id,
    key: uploaded.key,
    size: check.size,
    width: check.width,
    height: check.height,
    ext: check.ext,
  };
}

/**
 * 选图 → 预处理（压缩/校验）→ 内容安全 → 上传。
 * 用户取消抛 IMAGE_CANCELLED（页面可静默忽略）；其他失败用 storageMessageOf(err) 提示。
 */
async function pickAndUploadDishImage() {
  let res;
  try {
    res = await callWx('chooseMedia', {
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
    });
  } catch (error) {
    const msg = (error && error.errMsg) || '';
    throw storageError(msg.toLowerCase().indexOf('cancel') >= 0 ? 'IMAGE_CANCELLED' : 'IMAGE_INVALID', msg);
  }
  const file = res && res.tempFiles && res.tempFiles[0];
  if (!file || !file.tempFilePath) throw storageError('IMAGE_INVALID');
  const processed = await processImageFile(file.tempFilePath);
  return uploadProcessedDishImage(processed);
}

/**
 * 存储对象 path → 短时签名 URL（默认 300s，带内存缓存至过期前 30s）。
 * 传空返回 ''；已是 http(s) URL 原样返回（兼容旧数据）。
 */
async function signStoragePath(path, ttl) {
  if (!path) return '';
  if (isAbsoluteHttpUrl(path)) return path.trim();
  if (!imageRules.isStoragePath(path)) throw storageError('INVALID_STORAGE_PATH');

  const now = Date.now();
  const cached = SIGN_CACHE.get(path);
  if (cached && cached.expiresAt > now) return cached.url;

  const t = Number.isInteger(ttl) && ttl >= 30 && ttl <= 3600 ? ttl : SIGNED_URL_TTL;
  let res;
  try {
    res = await cloud.storage.createSignedUrl(path, t);
  } catch (error) {
    throw storageError('STORAGE_SIGN_FAILED', error && error.message);
  }
  if (res && res.error) {
    throw storageError('STORAGE_SIGN_FAILED', res.error.message || res.error);
  }
  const url = res && res.data && res.data.signedUrl;
  if (!url) throw storageError('STORAGE_SIGN_FAILED');
  SIGN_CACHE.set(path, { url, expiresAt: now + (t - 30) * 1000 });
  return url;
}

/** 菜品/步骤图片字段 → 可展示 URL；空值返回 ''；失败由调用方回退首字占位 */
async function signDishImage(value) {
  return signStoragePath(value, SIGNED_URL_TTL);
}

/** 清理存储对象（如替换/删除菜品图片后）；不存在等失败按 STORAGE_REMOVE_FAILED 抛出，调用方可容错 */
async function removeStoragePaths(paths) {
  const list = Array.isArray(paths) ? paths : [paths];
  const clean = [];
  list.forEach((item) => {
    if (imageRules.isStoragePath(item) && clean.indexOf(item) < 0) clean.push(item);
  });
  if (!clean.length) return { removed: 0, paths: [] };

  let res;
  try {
    res = await cloud.storage.remove(clean);
  } catch (error) {
    throw storageError('STORAGE_REMOVE_FAILED', error && error.message);
  }
  if (res && res.error) {
    throw storageError('STORAGE_REMOVE_FAILED', res.error.message || res.error);
  }
  clean.forEach((item) => SIGN_CACHE.delete(item));
  return { removed: clean.length, paths: clean };
}

module.exports = {
  MAX_IMAGE_BYTES: imageRules.MAX_IMAGE_BYTES,
  MAX_IMAGE_EDGE: imageRules.MAX_IMAGE_EDGE,
  processImageFile,
  uploadStorageObject,
  uploadProcessedDishImage,
  pickAndUploadDishImage,
  signStoragePath,
  signDishImage,
  removeStoragePaths,
  clearSignCache() {
    SIGN_CACHE.clear();
  },
};
