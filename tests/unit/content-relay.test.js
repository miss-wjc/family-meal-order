/**
 * F-52 内容安全中转（server/content-check-relay/server.js）单测
 * 通过注入 fetchImpl 模拟微信 token / img_sec_check 接口，不访问外网、不依赖真实 AppSecret。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRelayServer } = require('../../server/content-check-relay/server');

function fakeJson(body, status) {
  return {
    status: status || 200,
    json: async () => body,
  };
}

async function withServer(options, fn) {
  const server = createRelayServer(
    Object.assign(
      {
        env: { WX_APPID: 'wxapp', WX_APPSECRET: 'secret' },
        logger: { error() {} },
      },
      options || {}
    )
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    return await fn('http://127.0.0.1:' + port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function postCheck(baseUrl, body, headers) {
  const res = await fetch(baseUrl + '/check-image', {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, headers || {}),
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const VALID_BODY = {
  imageBase64: Buffer.from('fake-image-bytes').toString('base64'),
  contentType: 'image/png',
};

test('T10-RELAY-001 正常通过：换 token → img_sec_check(multipart media) → safe:true', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.indexOf('/cgi-bin/token') >= 0) {
      return fakeJson({ access_token: 'tok1', expires_in: 7200 });
    }
    if (url.indexOf('/wxa/img_sec_check') >= 0) {
      assert.ok(url.indexOf('access_token=tok1') >= 0);
      assert.equal(init.method, 'POST');
      assert.ok(init.body instanceof FormData);
      const media = init.body.get('media');
      assert.ok(media && typeof media !== 'string');
      assert.equal(media.type, 'image/png');
      assert.equal(media.size, Buffer.byteLength('fake-image-bytes'));
      return fakeJson({ errcode: 0, errmsg: 'ok' });
    }
    throw new Error('unexpected url ' + url);
  };

  await withServer({ fetchImpl }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { safe: true, errcode: 0 });
  });

  assert.equal(calls.length, 2);
  const tokenUrl = calls[0].url;
  assert.ok(tokenUrl.indexOf('appid=wxapp') >= 0);
  assert.ok(tokenUrl.indexOf('secret=secret') >= 0);
});

test('T10-RELAY-002 微信返回 87014 → 200 safe:false code=RISKY_CONTENT', async () => {
  const fetchImpl = async (url) => {
    if (url.indexOf('/cgi-bin/token') >= 0) return fakeJson({ access_token: 'tok1', expires_in: 7200 });
    return fakeJson({ errcode: 87014, errmsg: 'risky content' });
  };
  await withServer({ fetchImpl }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { safe: false, code: 'RISKY_CONTENT', errcode: 87014 });
  });
});

test('T10-RELAY-003 access_token 失效（40001）强制刷新后重试成功', async () => {
  let tokenCalls = 0;
  let imgCalls = 0;
  const fetchImpl = async (url) => {
    if (url.indexOf('/cgi-bin/token') >= 0) {
      tokenCalls += 1;
      return fakeJson({ access_token: 'tok' + tokenCalls, expires_in: 7200 });
    }
    imgCalls += 1;
    if (imgCalls === 1) {
      assert.ok(url.indexOf('access_token=tok1') >= 0);
      return fakeJson({ errcode: 40001, errmsg: 'invalid credential' });
    }
    assert.ok(url.indexOf('access_token=tok2') >= 0);
    return fakeJson({ errcode: 0, errmsg: 'ok' });
  };
  await withServer({ fetchImpl }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { safe: true, errcode: 0 });
  });
  assert.equal(tokenCalls, 2);
  assert.equal(imgCalls, 2);
});

test('T10-RELAY-004 上游异常/其他错误码 → 502 WECHAT_API_ERROR（客户端按检查失败提示重试）', async () => {
  const fetchImpl = async (url) => {
    if (url.indexOf('/cgi-bin/token') >= 0) return fakeJson({ access_token: 'tok1', expires_in: 7200 });
    return fakeJson({ errcode: 40013, errmsg: 'invalid appid' });
  };
  await withServer({ fetchImpl }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 502);
    assert.equal(res.body.safe, false);
    assert.equal(res.body.code, 'WECHAT_API_ERROR');
    assert.equal(res.body.errcode, 40013);
  });

  const throwFetch = async (url) => {
    if (url.indexOf('/cgi-bin/token') >= 0) return fakeJson({ access_token: 'tok1', expires_in: 7200 });
    throw new Error('network down');
  };
  await withServer({ fetchImpl: throwFetch }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'WECHAT_API_ERROR');
  });
});

test('T10-RELAY-005 参数/鉴权/体积校验：400 / 401 / 413 / 404', async () => {
  const fetchImpl = async () => {
    throw new Error('should not call wechat');
  };
  await withServer({ fetchImpl, relayToken: 'relay-secret' }, async (baseUrl) => {
    // token 不匹配
    let res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'UNAUTHORIZED');

    // 带头但 JSON 非法
    res = await postCheck(baseUrl, '{bad json', { 'x-relay-token': 'relay-secret' });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'BAD_REQUEST');

    // 缺少 base64
    res = await postCheck(baseUrl, { contentType: 'image/png' }, { 'x-relay-token': 'relay-secret' });
    assert.equal(res.status, 400);

    // 不支持的 contentType
    res = await postCheck(
      baseUrl,
      { imageBase64: VALID_BODY.imageBase64, contentType: 'image/gif' },
      { 'x-relay-token': 'relay-secret' }
    );
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'UNSUPPORTED_CONTENT_TYPE');

    // >1MB 图片（微信 img_sec_check 上限）
    res = await postCheck(
      baseUrl,
      {
        imageBase64: Buffer.alloc(1024 * 1024 + 1, 1).toString('base64'),
        contentType: 'image/jpeg',
      },
      { 'x-relay-token': 'relay-secret' }
    );
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'IMAGE_TOO_LARGE');

    // 404
    const notFound = await fetch(baseUrl + '/nope');
    assert.equal(notFound.status, 404);
  });
});

test('T10-RELAY-006 RELAY_MOCK=1 联调模式：无需凭据/外网，直接 safe:true', async () => {
  const fetchImpl = async () => {
    throw new Error('mock 模式不应发外网请求');
  };
  await withServer({ fetchImpl, mock: true, env: {} }, async (baseUrl) => {
    const health = await fetch(baseUrl + '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, mock: true });

    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { safe: true, mock: true });
  });
});

test('T10-RELAY-007 缺少微信凭据且非 mock → 500 RELAY_NOT_CONFIGURED', async () => {
  await withServer({ env: {}, fetchImpl: async () => fakeJson({}) }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 500);
    assert.equal(res.body.code, 'RELAY_NOT_CONFIGURED');
  });
});

test('T10-RELAY-008 换取 access_token 失败（如 40125 无效 secret）→ 502 且透出 errcode', async () => {
  const logs = [];
  const fetchImpl = async (url) => {
    if (url.indexOf('/cgi-bin/token') >= 0) {
      return fakeJson({ errcode: 40125, errmsg: 'invalid appsecret' });
    }
    throw new Error('img_sec_check should not be called');
  };
  await withServer({ fetchImpl, logger: { error() { logs.push(Array.from(arguments).join(' ')); } } }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'WECHAT_API_ERROR');
    assert.equal(res.body.errcode, 40125);
  });
  assert.ok(logs.some((line) => line.indexOf('WX_TOKEN_FAILED') >= 0 && line.indexOf('40125') >= 0), '日志应包含 errcode 40125');
});

test('T10-RELAY-009 网络层失败（fetch reject）→ 502 且日志带 cause', async () => {
  const logs = [];
  const fetchImpl = async (url) => {
    if (url.indexOf('/cgi-bin/token') >= 0) {
      const err = new TypeError('fetch failed');
      err.cause = { code: 'ENOTFOUND' };
      throw err;
    }
    throw new Error('unexpected');
  };
  await withServer({ fetchImpl, logger: { error() { logs.push(Array.from(arguments).join(' ')); } } }, async (baseUrl) => {
    const res = await postCheck(baseUrl, VALID_BODY);
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'WECHAT_API_ERROR');
    assert.equal(res.body.errcode, null);
  });
  assert.ok(logs.some((line) => line.indexOf('fetch failed') >= 0 && line.indexOf('ENOTFOUND') >= 0), '日志应包含 cause ENOTFOUND');
});
