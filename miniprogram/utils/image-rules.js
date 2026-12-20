/**
 * 图片与存储对象路径规则（纯函数，不依赖 wx / 云服务）。
 * 归属：主控（T-10 解除后新增）；页面与单测统一复用，禁止复制一套规则。
 * 口径：PRD F-14（jpg/png/webp、≤500KB、长边 ≤1280）、F-52（短时签名链接）。
 */

const MAX_IMAGE_BYTES = 500 * 1024;
const MAX_IMAGE_EDGE = 1280;
const MAX_COMPRESS_ATTEMPTS = 6;
const MAX_STORAGE_PATH_LENGTH = 500;
const ALLOWED_EXTS = ['jpg', 'png', 'webp'];
const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

// 压缩尝试序列：先降质量，再降尺寸；最多 6 次后仍超限则失败（提示换图）。
const COMPRESS_STEPS = [
  { quality: 80, scale: 1 },
  { quality: 60, scale: 1 },
  { quality: 40, scale: 1 },
  { quality: 60, scale: 0.75 },
  { quality: 50, scale: 0.5625 },
  { quality: 40, scale: 0.42 },
];

/** 归一扩展名/类型：'jpeg'、'image/jpeg'、'.JPG'、'png' → 'jpg'|'png'|'webp'；不支持返回 '' */
function normalizeExt(input) {
  if (typeof input !== 'string') return '';
  let raw = input.trim().toLowerCase();
  if (!raw) return '';
  if (raw.indexOf('/') >= 0) raw = raw.split('/').pop();
  raw = raw.replace(/^\./, '');
  if (raw === 'jpeg') raw = 'jpg';
  return ALLOWED_EXTS.indexOf(raw) >= 0 ? raw : '';
}

/** 从文件路径/对象路径取扩展名（只返回受支持类型） */
function extOfPath(path) {
  if (typeof path !== 'string') return '';
  const clean = path.split('?')[0].split('#')[0];
  const slash = clean.lastIndexOf('/');
  const base = slash >= 0 ? clean.slice(slash + 1) : clean;
  const dot = base.lastIndexOf('.');
  if (dot < 0) return '';
  return normalizeExt(base.slice(dot + 1));
}

/** 由扩展名或 MIME 得上传用 content-type；不支持返回 '' */
function contentTypeOf(extOrMime) {
  if (typeof extOrMime !== 'string') return '';
  const lower = extOrMime.trim().toLowerCase();
  if (lower.indexOf('image/') === 0) {
    if (lower === 'image/jpeg' || lower === 'image/jpg') return 'image/jpeg';
    if (lower === 'image/png') return 'image/png';
    if (lower === 'image/webp') return 'image/webp';
    return '';
  }
  const ext = normalizeExt(lower);
  return ext ? MIME_BY_EXT[ext] : '';
}

/** 跨运行时域安全的 ArrayBuffer 判定（小程序 wx API 返回值可能是其他 realm 的 ArrayBuffer） */
function isArrayBuffer(value) {
  if (!value) return false;
  if (Object.prototype.toString.call(value) === '[object ArrayBuffer]') return true;
  return typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer;
}

/** 是否受支持的图片类型（接受 getImageInfo.type、MIME、路径） */
function isAllowedImageType(typeOrPath) {
  if (typeof typeOrPath !== 'string') return false;
  const t = typeOrPath.trim().toLowerCase();
  if (!t) return false;
  if (t.indexOf('image/') === 0) return Boolean(contentTypeOf(t));
  if (t === 'jpeg' || t === 'jpg' || t === 'png' || t === 'webp') return true;
  return Boolean(extOfPath(typeOrPath));
}

/**
 * 云存储对象路径合法性：
 * 仅 shared/<uid>/... 或 users/<uid>/...，至少 4 段；无空白/?#\\、无 ..、无 //、≤500 字。
 */
function isStoragePath(path) {
  if (typeof path !== 'string') return false;
  if (!path || path !== path.trim()) return false;
  if (path.length > MAX_STORAGE_PATH_LENGTH) return false;
  if (/[\s?#\\]/.test(path)) return false;
  if (path.indexOf('//') >= 0 || path.indexOf('..') >= 0) return false;
  const parts = path.split('/');
  if (parts.length < 4) return false;
  if (parts[0] !== 'users' && parts[0] !== 'shared') return false;
  for (let i = 0; i < parts.length; i += 1) {
    if (!parts[i]) return false;
  }
  return true;
}

/** 路径是否属于指定用户（第二段必须等于 uid），用于上传前防越权写他人目录 */
function isOwnStoragePath(path, uid) {
  if (!isStoragePath(path) || typeof uid !== 'string' || !uid) return false;
  return path.split('/')[1] === uid;
}

/** 菜品图片对象路径：shared/<uid>/dishes/<token>.<ext>（仅 Owner 可上传，全家庭成员经签名链接可读） */
function buildDishImagePath(uid, ext, token) {
  const safeUid = typeof uid === 'string' ? uid.trim() : '';
  const safeExt = normalizeExt(ext);
  const safeToken = typeof token === 'string' ? token.trim().toLowerCase() : '';
  if (!safeUid || /[/\\?#\s]/.test(safeUid) || safeUid.indexOf('..') >= 0) {
    throw new Error('INVALID_STORAGE_UID');
  }
  if (!safeExt) throw new Error('IMAGE_TYPE_INVALID');
  if (!/^[a-z0-9_-]{8,64}$/.test(safeToken)) throw new Error('INVALID_STORAGE_TOKEN');
  return 'shared/' + safeUid + '/dishes/' + safeToken + '.' + safeExt;
}

/** 保持比例缩放到长边 ≤ maxEdge 时的目标宽度（px，整数 ≥1；无效输入返回 0） */
function targetWidth(width, height, maxEdge) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  const edgeNum = Number(maxEdge);
  const edge = Number.isFinite(edgeNum) && edgeNum > 0 ? edgeNum : MAX_IMAGE_EDGE;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return 0;
  if (Math.max(w, h) <= edge) return w;
  return Math.max(1, Math.round((w * edge) / Math.max(w, h)));
}

/** 上传前（压缩后）最终元信息校验：类型受支持、尺寸/大小在限内 */
function validateUploadedImage(meta) {
  const m = meta || {};
  const ext = normalizeExt(m.type) || extOfPath(m.path || '');
  if (!ext) return { ok: false, code: 'IMAGE_TYPE_INVALID' };
  const size = Number(m.size);
  const width = Number(m.width);
  const height = Number(m.height);
  if (
    !Number.isFinite(size) ||
    size <= 0 ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return { ok: false, code: 'IMAGE_INVALID' };
  }
  if (size > MAX_IMAGE_BYTES || Math.max(width, height) > MAX_IMAGE_EDGE) {
    return { ok: false, code: 'IMAGE_TOO_LARGE' };
  }
  return {
    ok: true,
    ext,
    contentType: contentTypeOf(ext),
    size,
    width: Math.round(width),
    height: Math.round(height),
  };
}

/**
 * 压缩计划（纯函数）：
 * - 已满足 ≤500KB 且长边 ≤1280 → { done: true }
 * - 否则按 attempt 返回 { done:false, quality, compressedWidth }
 * - attempt 超出上限 → { done:false, code:'IMAGE_TOO_LARGE' }；非法输入 → { done:false, code:'IMAGE_INVALID' }
 */
function planCompressAttempt(meta, attempt) {
  const m = meta || {};
  const size = Number(m.size);
  const width = Number(m.width);
  const height = Number(m.height);
  if (
    !Number.isFinite(size) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    size <= 0 ||
    width <= 0 ||
    height <= 0
  ) {
    return { done: false, code: 'IMAGE_INVALID' };
  }
  if (size <= MAX_IMAGE_BYTES && Math.max(width, height) <= MAX_IMAGE_EDGE) {
    return { done: true };
  }
  const idx = Number(attempt);
  if (!Number.isInteger(idx) || idx < 0) return { done: false, code: 'IMAGE_INVALID' };
  if (idx >= MAX_COMPRESS_ATTEMPTS) return { done: false, code: 'IMAGE_TOO_LARGE' };
  const step = COMPRESS_STEPS[idx];
  const baseWidth = targetWidth(width, height, MAX_IMAGE_EDGE) || Math.round(width);
  let compressedWidth = Math.max(1, Math.round(baseWidth * step.scale));
  if (width >= 1) compressedWidth = Math.min(compressedWidth, Math.round(width));
  return {
    done: false,
    attempt: idx,
    quality: step.quality,
    compressedWidth: Math.max(1, compressedWidth),
  };
}

/**
 * F-14/F-52 守卫判定（纯函数）：
 * - 配置了中转地址 → 'relay'
 * - 未配置且为开发版（develop）→ 'dev-bypass'（仅本地联调，console.warn）
 * - 其他（trial/release 或未知）→ 'blocked'（fail-closed）
 */
function resolveContentCheckMode(endpoint, envVersion) {
  if (typeof endpoint === 'string' && endpoint.trim()) return 'relay';
  if (envVersion === 'develop') return 'dev-bypass';
  return 'blocked';
}

module.exports = {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_EDGE,
  MAX_COMPRESS_ATTEMPTS,
  MAX_STORAGE_PATH_LENGTH,
  ALLOWED_EXTS,
  normalizeExt,
  extOfPath,
  contentTypeOf,
  isArrayBuffer,
  isAllowedImageType,
  isStoragePath,
  isOwnStoragePath,
  buildDishImagePath,
  targetWidth,
  validateUploadedImage,
  planCompressAttempt,
  resolveContentCheckMode,
};
