/**
 * F-52 客户端图片内容安全（miniprogram/utils/content-check.js）单测。
 * 覆盖：私有链路 callContainer 优先、参数正确、safe 判定、公网降级、cloud 不可用 fail-closed。
 * 通过注入 wx 对象避免依赖小程序运行时。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkImageContent, _internal } = require('../../miniprogram/utils/content-check.js');
const { publicConfig } = require('../../miniprogram/utils/cloud-config.js');

function fakeArrayBuffer(size) {
  return new ArrayBuffer(size);
}

function baseWx(overrides) {
  const wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    arrayBufferToBase64: (buf) => Buffer.from('x').toString('base64'),
    cloud: {
      callContainer: (opts) => {
        wx._lastCall = opts;
        opts.success({ statusCode: 200, data: { safe: true } });
      },
    },
    request: (opts) => {
      wx._lastReq = opts;
      opts.success({ statusCode: 200, data: { safe: true } });
    },
  };
  return Object.assign(wx, overrides || {});
}

test('CC-01 已配置私有链路时优先用 callContainer，携带 env/服务名/路径', async () => {
  // 保全配置，测试后还原
  const savedEnv = publicConfig.cloudRunEnv;
  const savedSvc = publicConfig.cloudRunService;
  publicConfig.cloudRunEnv = 'prod-test-env';
  publicConfig.cloudRunService = 'content-check-relay';
  try {
    const wx = baseWx();
    const r = await checkImageContent(fakeArrayBuffer(10), 'image/png', wx);
    assert.deepEqual(r, { safe: true });
    assert.ok(wx._lastCall, '应调用 callContainer');
    assert.equal(wx._lastCall.config.env, 'prod-test-env');
    assert.equal(wx._lastCall.path, '/check-image');
    assert.equal(wx._lastCall.method, 'POST');
    assert.equal(wx._lastCall.header['X-WX-SERVICE'], 'content-check-relay');
    assert.equal(wx._lastCall.data.contentType, 'image/png');
    assert.ok(wx._lastCall.data.imageBase64);
    assert.equal(wx._lastReq, undefined, '不应走公网 wx.request');
  } finally {
    publicConfig.cloudRunEnv = savedEnv;
    publicConfig.cloudRunService = savedSvc;
  }
});

test('CC-02 私有链路返回 safe:false 抛 CONTENT_CHECK_UNSAFE', async () => {
  const savedEnv = publicConfig.cloudRunEnv;
  const savedSvc = publicConfig.cloudRunService;
  publicConfig.cloudRunEnv = 'prod-test-env';
  publicConfig.cloudRunService = 'content-check-relay';
  try {
    const wx = baseWx({
      cloud: {
        callContainer: (opts) => opts.success({ statusCode: 200, data: { safe: false, code: 'RISKY_CONTENT' } }),
      },
    });
    await assert.rejects(
      () => checkImageContent(fakeArrayBuffer(10), 'image/png', wx),
      (e) => e && e.code === 'CONTENT_CHECK_UNSAFE'
    );
  } finally {
    publicConfig.cloudRunEnv = savedEnv;
    publicConfig.cloudRunService = savedSvc;
  }
});

test('CC-03 私有链路非 200 抛 CONTENT_CHECK_FAILED', async () => {
  const savedEnv = publicConfig.cloudRunEnv;
  const savedSvc = publicConfig.cloudRunService;
  publicConfig.cloudRunEnv = 'prod-test-env';
  publicConfig.cloudRunService = 'content-check-relay';
  try {
    const wx = baseWx({
      cloud: {
        callContainer: (opts) => opts.success({ statusCode: 500, data: { safe: true } }),
      },
    });
    await assert.rejects(
      () => checkImageContent(fakeArrayBuffer(10), 'image/png', wx),
      (e) => e && e.code === 'CONTENT_CHECK_FAILED'
    );
  } finally {
    publicConfig.cloudRunEnv = savedEnv;
    publicConfig.cloudRunService = savedSvc;
  }
});

test('CC-04 wx.cloud 不可用时降级到公网 wx.request', async () => {
  const savedEnv = publicConfig.cloudRunEnv;
  const savedSvc = publicConfig.cloudRunService;
  const savedEp = publicConfig.contentCheckEndpoint;
  publicConfig.cloudRunEnv = 'prod-test-env';
  publicConfig.cloudRunService = 'content-check-relay';
  publicConfig.contentCheckEndpoint = 'https://relay.example/check-image';
  try {
    const wx = baseWx({ cloud: undefined });
    const r = await checkImageContent(fakeArrayBuffer(10), 'image/jpeg', wx);
    assert.deepEqual(r, { safe: true });
    assert.ok(wx._lastReq, '应降级调用 wx.request');
    assert.equal(wx._lastReq.url, 'https://relay.example/check-image');
  } finally {
    publicConfig.cloudRunEnv = savedEnv;
    publicConfig.cloudRunService = savedSvc;
    publicConfig.contentCheckEndpoint = savedEp;
  }
});

test('CC-05 仅配私有链路但 wx.cloud 不可用且无公网兜底 → CONTENT_CHECK_FAILED', async () => {
  const savedEnv = publicConfig.cloudRunEnv;
  const savedSvc = publicConfig.cloudRunService;
  const savedEp = publicConfig.contentCheckEndpoint;
  publicConfig.cloudRunEnv = 'prod-test-env';
  publicConfig.cloudRunService = 'content-check-relay';
  publicConfig.contentCheckEndpoint = '';
  try {
    const wx = baseWx({ cloud: undefined });
    await assert.rejects(
      () => checkImageContent(fakeArrayBuffer(10), 'image/jpeg', wx),
      (e) => e && e.code === 'CONTENT_CHECK_FAILED'
    );
  } finally {
    publicConfig.cloudRunEnv = savedEnv;
    publicConfig.cloudRunService = savedSvc;
    publicConfig.contentCheckEndpoint = savedEp;
  }
});

test('CC-06 pickTransport 决策表', () => {
  const savedEnv = publicConfig.cloudRunEnv;
  const savedSvc = publicConfig.cloudRunService;
  const savedEp = publicConfig.contentCheckEndpoint;
  const withCloud = baseWx();
  const noCloud = baseWx({ cloud: undefined });
  try {
    publicConfig.cloudRunEnv = 'prod-test-env';
    publicConfig.cloudRunService = 'content-check-relay';
    publicConfig.contentCheckEndpoint = 'https://relay.example/check-image';
    assert.equal(_internal.pickTransport(withCloud), 'cloudrun');
    assert.equal(_internal.pickTransport(noCloud), 'https');

    publicConfig.contentCheckEndpoint = '';
    assert.equal(_internal.pickTransport(noCloud), 'cloudrun-unavailable');

    publicConfig.cloudRunEnv = '';
    publicConfig.cloudRunService = '';
    assert.equal(_internal.pickTransport(withCloud), 'none');
  } finally {
    publicConfig.cloudRunEnv = savedEnv;
    publicConfig.cloudRunService = savedSvc;
    publicConfig.contentCheckEndpoint = savedEp;
  }
});

test('CC-07 normalizeResponse 归一化 callContainer 直接 body 返回', () => {
  assert.deepEqual(
    _internal.normalizeResponse({ safe: true }),
    { statusCode: 200, data: { safe: true } }
  );
  assert.deepEqual(
    _internal.normalizeResponse({ statusCode: 200, data: { safe: true } }),
    { statusCode: 200, data: { safe: true } }
  );
});
