/**
 * 图片上传/存储规则纯函数单测（T-10 / F-14 / F-52）
 * 被测模块：miniprogram/utils/image-rules.js、miniprogram/utils/storage-errors.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../miniprogram/utils/image-rules');
const errors = require('../../miniprogram/utils/storage-errors');

test('T10-IMG-001 normalizeExt：常见类型/MIME/扩展名归一，不支持类型返回空', () => {
  assert.equal(rules.normalizeExt('jpeg'), 'jpg');
  assert.equal(rules.normalizeExt('image/jpeg'), 'jpg');
  assert.equal(rules.normalizeExt('image/jpg'), 'jpg');
  assert.equal(rules.normalizeExt('.JPG'), 'jpg');
  assert.equal(rules.normalizeExt('png'), 'png');
  assert.equal(rules.normalizeExt('image/png'), 'png');
  assert.equal(rules.normalizeExt('webp'), 'webp');
  assert.equal(rules.normalizeExt('image/webp'), 'webp');
  assert.equal(rules.normalizeExt('gif'), '');
  assert.equal(rules.normalizeExt('image/gif'), '');
  assert.equal(rules.normalizeExt(''), '');
  assert.equal(rules.normalizeExt(null), '');
});

test('T10-IMG-002 extOfPath / contentTypeOf / isAllowedImageType', () => {
  assert.equal(rules.extOfPath('wxfile://tmp/a.JPEG'), 'jpg');
  assert.equal(rules.extOfPath('shared/u1/dishes/abc.webp?x=1'), 'webp');
  assert.equal(rules.extOfPath('no-ext'), '');
  assert.equal(rules.extOfPath('a.gif'), '');
  assert.equal(rules.contentTypeOf('jpg'), 'image/jpeg');
  assert.equal(rules.contentTypeOf('image/jpeg'), 'image/jpeg');
  assert.equal(rules.contentTypeOf('png'), 'image/png');
  assert.equal(rules.contentTypeOf('webp'), 'image/webp');
  assert.equal(rules.contentTypeOf('gif'), '');
  assert.equal(rules.isAllowedImageType('image/png'), true);
  assert.equal(rules.isAllowedImageType('jpeg'), true);
  assert.equal(rules.isAllowedImageType('wxfile://tmp/a.webp'), true);
  assert.equal(rules.isAllowedImageType('image/bmp'), false);
  assert.equal(rules.isAllowedImageType(''), false);
  assert.equal(rules.isArrayBuffer(new ArrayBuffer(2)), true);
  assert.equal(rules.isArrayBuffer(new Uint8Array(2)), false);
  assert.equal(rules.isArrayBuffer({}), false);
  assert.equal(rules.isArrayBuffer(null), false);
});

test('T10-IMG-003 isStoragePath：仅允许 shared|users/<uid>/... 且拒绝越权/畸形路径', () => {
  assert.equal(rules.isStoragePath('shared/wx:u1/dishes/abc12345.jpg'), true);
  assert.equal(rules.isStoragePath('users/wx:u1/dishes/abc12345.png'), true);
  assert.equal(rules.isStoragePath('https://example.com/a.jpg'), false);
  assert.equal(rules.isStoragePath('shared/u1/dishes'), false, '少于 4 段');
  assert.equal(rules.isStoragePath('other/u1/dishes/a.jpg'), false);
  assert.equal(rules.isStoragePath('shared//dishes/a.jpg'), false);
  assert.equal(rules.isStoragePath('shared/u1/../a.jpg'), false, '路径穿越');
  assert.equal(rules.isStoragePath('shared/u1/dishes/a.jpg '), false, '首尾空白');
  assert.equal(rules.isStoragePath('shared/u1/dishes/a b.jpg'), false, '空白');
  assert.equal(rules.isStoragePath('shared/u1/dishes/a.jpg?x=1'), false);
  assert.equal(rules.isStoragePath('shared/u1/dishes/a\\b.jpg'), false);
  assert.equal(rules.isStoragePath('shared/' + 'u'.repeat(60) + '/' + 'a'.repeat(500) + '/x.jpg'), false);
  assert.equal(rules.isStoragePath(''), false);
  assert.equal(rules.isStoragePath(null), false);
});

test('T10-IMG-004 isOwnStoragePath 与 buildDishImagePath', () => {
  const uid = 'wx:oXbhPxpJfMzirvS0kjhW2E90YYak';
  const path = rules.buildDishImagePath(uid, 'jpeg', 'abc12345xyz');
  assert.equal(path, 'shared/' + uid + '/dishes/abc12345xyz.jpg');
  assert.equal(rules.isStoragePath(path), true);
  assert.equal(rules.isOwnStoragePath(path, uid), true);
  assert.equal(rules.isOwnStoragePath(path, 'wx:other'), false);
  assert.equal(rules.isOwnStoragePath('users/' + uid + '/x.jpg', uid), false, '段数不足');
  assert.throws(() => rules.buildDishImagePath(uid, 'gif', 'abc12345xyz'), /IMAGE_TYPE_INVALID/);
  assert.throws(() => rules.buildDishImagePath('bad/uid', 'png', 'abc12345xyz'), /INVALID_STORAGE_UID/);
  assert.throws(() => rules.buildDishImagePath(uid, 'png', 'short'), /INVALID_STORAGE_TOKEN/);
  assert.throws(() => rules.buildDishImagePath(uid, 'png', 'bad token!'), /INVALID_STORAGE_TOKEN/);
  assert.equal(
    rules.buildDishImagePath(uid, 'png', 'UPPER-CASE-TOKEN'),
    'shared/' + uid + '/dishes/upper-case-token.png',
    'token 归一为小写'
  );
});

test('T10-IMG-005 targetWidth：长边缩到 1280 且保持比例', () => {
  assert.equal(rules.targetWidth(4000, 3000, 1280), 1280);
  assert.equal(rules.targetWidth(3000, 4000, 1280), 960);
  assert.equal(rules.targetWidth(800, 600, 1280), 800);
  assert.equal(rules.targetWidth(1280, 720, 1280), 1280);
  assert.equal(rules.targetWidth(0, 100, 1280), 0);
  assert.equal(rules.targetWidth('x', 100, 1280), 0);
});

test('T10-IMG-006 validateUploadedImage：类型/大小/长边边界', () => {
  const ok = rules.validateUploadedImage({
    type: 'jpeg',
    size: 500 * 1024,
    width: 1280,
    height: 1000,
  });
  assert.deepEqual(ok, {
    ok: true,
    ext: 'jpg',
    contentType: 'image/jpeg',
    size: 500 * 1024,
    width: 1280,
    height: 1000,
  });
  assert.equal(
    rules.validateUploadedImage({ type: 'jpg', size: 500 * 1024 + 1, width: 100, height: 100 }).code,
    'IMAGE_TOO_LARGE'
  );
  assert.equal(
    rules.validateUploadedImage({ type: 'jpg', size: 100, width: 1281, height: 100 }).code,
    'IMAGE_TOO_LARGE'
  );
  assert.equal(
    rules.validateUploadedImage({ type: 'gif', size: 100, width: 100, height: 100 }).code,
    'IMAGE_TYPE_INVALID'
  );
  assert.equal(
    rules.validateUploadedImage({ type: 'png', size: 0, width: 100, height: 100 }).code,
    'IMAGE_INVALID'
  );
});

test('T10-IMG-007 planCompressAttempt：先降质量再降尺寸，最多 6 次后失败', () => {
  assert.deepEqual(rules.planCompressAttempt({ size: 100 * 1024, width: 1280, height: 720 }, 0), {
    done: true,
  });
  // 超过长边但体积很小（100KB）：仍需缩长边
  const shrinkEdge = rules.planCompressAttempt({ size: 100 * 1024, width: 4000, height: 3000 }, 0);
  assert.deepEqual(shrinkEdge, { done: false, attempt: 0, quality: 80, compressedWidth: 1280 });

  const big = { size: 900 * 1024, width: 2000, height: 1500 };
  const qualities = [];
  const widths = [];
  for (let i = 0; i < rules.MAX_COMPRESS_ATTEMPTS; i += 1) {
    const plan = rules.planCompressAttempt(big, i);
    assert.equal(plan.done, false);
    assert.equal(plan.code, undefined);
    qualities.push(plan.quality);
    widths.push(plan.compressedWidth);
  }
  assert.deepEqual(qualities, [80, 60, 40, 60, 50, 40]);
  assert.equal(widths[0], 1280);
  assert.equal(widths[3], 960);
  assert.equal(widths[5], 538);
  for (let i = 1; i < widths.length; i += 1) {
    assert.ok(widths[i] <= widths[i - 1], '压缩宽度不应增大');
  }
  assert.deepEqual(rules.planCompressAttempt(big, rules.MAX_COMPRESS_ATTEMPTS), {
    done: false,
    code: 'IMAGE_TOO_LARGE',
  });
  assert.deepEqual(rules.planCompressAttempt({ size: 0, width: 0, height: 0 }, 0), {
    done: false,
    code: 'IMAGE_INVALID',
  });
  assert.deepEqual(rules.planCompressAttempt(big, -1), { done: false, code: 'IMAGE_INVALID' });
});

test('T10-IMG-008 resolveContentCheckMode：配置走中转；未配置仅开发版放行；其余 fail-closed', () => {
  assert.equal(rules.resolveContentCheckMode('https://relay.example/check-image', 'release'), 'relay');
  assert.equal(rules.resolveContentCheckMode('https://relay.example/check-image', 'develop'), 'relay');
  assert.equal(rules.resolveContentCheckMode('', 'develop'), 'dev-bypass');
  assert.equal(rules.resolveContentCheckMode('   ', 'develop'), 'dev-bypass');
  assert.equal(rules.resolveContentCheckMode('', 'trial'), 'blocked');
  assert.equal(rules.resolveContentCheckMode('', 'release'), 'blocked');
  assert.equal(rules.resolveContentCheckMode('', ''), 'blocked');
  assert.equal(rules.resolveContentCheckMode(null, undefined), 'blocked');
});

test('T10-IMG-009 storage-errors：code/message 映射与覆盖', () => {
  const err = errors.storageError('IMAGE_TOO_LARGE');
  assert.equal(err.code, 'IMAGE_TOO_LARGE');
  assert.match(err.message, /500KB/);
  assert.equal(errors.storageError('NOPE').code, 'UNKNOWN');
  assert.equal(errors.storageMessageOf('CONTENT_CHECK_UNSAFE'), '图片未通过内容安全检查，请更换后重试');
  assert.equal(errors.storageMessageOf({ code: 'IMAGE_CANCELLED' }), '未选择图片');
  assert.equal(errors.storageMessageOf({ code: 'IMAGE_TYPE_INVALID' }, { IMAGE_TYPE_INVALID: '自定义' }), '自定义');
  assert.equal(errors.storageMessageOf(null), errors.STORAGE_MESSAGES.UNKNOWN);
});
