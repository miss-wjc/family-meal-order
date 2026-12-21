'use strict';

/**
 * F-52 图片内容安全中转（零依赖，Node.js >= 18）。
 *
 * 作用：小程序端不持有 AppSecret，也不能直接调微信服务端接口；
 * 客户端上传前把压缩后的图片 POST 到本中转，中转换 access_token 后调用微信官方
 * `POST https://api.weixin.qq.com/wxa/img_sec_check`（同步图片内容安全检测）。
 *
 * 环境变量：
 *   WX_APPID / WX_APPSECRET  小程序凭据（必填，仅配置在服务端环境变量，不进代码库）
 *   RELAY_TOKEN              可选：与客户端 cloud-config.contentCheckToken 一致的简单校验头
 *   PORT                     监听端口，默认 8787
 *   RELAY_MOCK=1             本地联调用：不调微信，全部返回 { safe: true, mock: true }
 *
 * 接口：
 *   GET  /health        → { ok: true, mock }
 *   POST /check-image   JSON { imageBase64, contentType } → 200 { safe: true } | 200 { safe: false, code:'RISKY_CONTENT' }
 *                       400 参数错误 / 401 token 错 / 413 超过 1MB / 502 微信接口异常
 *   - 图片大小上限按微信 img_sec_check 口径 1MB；小程序端 F-14 已先压缩到 ≤500KB。
 *   - 只有明确 safe=false（微信 errcode 87014）才是“未通过”；其他失败一律非 2xx，客户端按检查失败提示重试。
 */

const http = require('node:http');
const { URLSearchParams } = require('node:url');

const WX_API_BASE = 'https://api.weixin.qq.com';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 1024 * 1024;
const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const TOKEN_INVALID_CODES = [40001, 40014, 42001];

function contentTypeExt(contentType) {
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  return 'jpg';
}

function createAccessTokenProvider({ appid, secret, fetchImpl, now }) {
  let cached = { token: '', expiresAt: 0 };
  return async function getToken(force) {
    const current = now();
    if (!force && cached.token && cached.expiresAt > current) return cached.token;
    const query = new URLSearchParams({
      grant_type: 'client_credential',
      appid,
      secret,
    }).toString();
    const res = await fetchImpl(WX_API_BASE + '/cgi-bin/token?' + query, { method: 'GET' });
    let data = null;
    try {
      data = await res.json();
    } catch (error) {
      data = null;
    }
    if (!data || !data.access_token) {
      const err = new Error('WX_TOKEN_FAILED');
      err.errcode = data && data.errcode;
      err.errmsg = data && data.errmsg;
      throw err;
    }
    const expiresIn = Number(data.expires_in) || 7200;
    cached = {
      token: data.access_token,
      expiresAt: current + Math.max(60, expiresIn - 300) * 1000,
    };
    return cached.token;
  };
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limit) {
        settled = true;
        const err = new Error('BODY_TOO_LARGE');
        err.code = 'BODY_TOO_LARGE';
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

/**
 * 创建中转请求处理器 (req, res) => void。
 * 不绑定端口，便于测试注入 fetchImpl / env，也便于 Serverless 平台（Vercel）直接复用。
 * options: { env, fetchImpl, now, logger, mock, getToken }
 */
function createRelayHandler(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const now = opts.now || (() => Date.now());
  const logger = opts.logger || console;
  const mock = opts.mock !== undefined ? Boolean(opts.mock) : env.RELAY_MOCK === '1';
  const relayToken = opts.relayToken !== undefined ? String(opts.relayToken || '') : String(env.RELAY_TOKEN || '');
  const appid = env.WX_APPID || '';
  const secret = env.WX_APPSECRET || '';
  const getToken =
    opts.getToken ||
    createAccessTokenProvider({
      appid,
      secret,
      fetchImpl,
      now,
    });

  async function callImgSecCheck(token, buffer, contentType, ext) {
    const form = new FormData();
    form.append('media', new Blob([buffer], { type: contentType }), 'image.' + ext);
    const res = await fetchImpl(
      WX_API_BASE + '/wxa/img_sec_check?access_token=' + encodeURIComponent(token),
      { method: 'POST', body: form }
    );
    let data = null;
    try {
      data = await res.json();
    } catch (error) {
      data = null;
    }
    return { status: res.status, data: data || {} };
  }

  async function handleCheckImage(req, res) {
    if (relayToken && req.headers['x-relay-token'] !== relayToken) {
      sendJson(res, 401, { safe: false, code: 'UNAUTHORIZED' });
      return;
    }

    let rawBody;
    try {
      rawBody = await readBody(req, MAX_BODY_BYTES);
    } catch (error) {
      if (error && error.code === 'BODY_TOO_LARGE') {
        sendJson(res, 413, { safe: false, code: 'IMAGE_TOO_LARGE' });
      } else {
        sendJson(res, 400, { safe: false, code: 'BAD_REQUEST' });
      }
      return;
    }

    let payload;
    try {
      payload = JSON.parse(rawBody || '{}');
    } catch (error) {
      sendJson(res, 400, { safe: false, code: 'BAD_REQUEST' });
      return;
    }

    const imageBase64 = payload && typeof payload.imageBase64 === 'string' ? payload.imageBase64 : '';
    const contentType = payload && typeof payload.contentType === 'string' ? payload.contentType.trim().toLowerCase() : '';
    if (!imageBase64) {
      sendJson(res, 400, { safe: false, code: 'BAD_REQUEST' });
      return;
    }
    if (ALLOWED_CONTENT_TYPES.indexOf(contentType) < 0) {
      sendJson(res, 400, { safe: false, code: 'UNSUPPORTED_CONTENT_TYPE' });
      return;
    }

    let buffer;
    try {
      buffer = Buffer.from(imageBase64, 'base64');
    } catch (error) {
      buffer = Buffer.alloc(0);
    }
    if (!buffer.length) {
      sendJson(res, 400, { safe: false, code: 'BAD_REQUEST' });
      return;
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      sendJson(res, 413, { safe: false, code: 'IMAGE_TOO_LARGE' });
      return;
    }

    if (mock) {
      sendJson(res, 200, { safe: true, mock: true });
      return;
    }
    if (!appid || !secret) {
      sendJson(res, 500, { safe: false, code: 'RELAY_NOT_CONFIGURED' });
      return;
    }

    const ext = contentTypeExt(contentType);
    let result;
    try {
      let token = await getToken(false);
      result = await callImgSecCheck(token, buffer, contentType, ext);
      if (result.data && TOKEN_INVALID_CODES.indexOf(Number(result.data.errcode)) >= 0) {
        token = await getToken(true);
        result = await callImgSecCheck(token, buffer, contentType, ext);
      }
    } catch (error) {
      // 诊断信息：token 失败会带 errcode/errmsg；fetch 网络失败看 cause.code（如 ENOTFOUND/ECONNRESET）。
      const errcode = error && error.errcode !== undefined ? Number(error.errcode) : null;
      const errmsg = (error && error.errmsg) || '';
      const cause = error && error.cause ? String(error.cause.code || error.cause.message || error.cause) : '';
      if (logger && typeof logger.error === 'function') {
        logger.error(
          '[content-check-relay] upstream error:',
          (error && error.message) || 'UNKNOWN',
          'errcode=' + (errcode === null ? '-' : errcode),
          'errmsg=' + (errmsg || '-'),
          'cause=' + (cause || '-')
        );
      }
      sendJson(res, 502, { safe: false, code: 'WECHAT_API_ERROR', errcode });
      return;
    }

    const data = result && result.data ? result.data : {};
    const errcode = Number(data.errcode) || 0;
    if (errcode === 0 && result.status >= 200 && result.status < 300) {
      sendJson(res, 200, { safe: true, errcode: 0 });
      return;
    }
    if (errcode === 87014) {
      sendJson(res, 200, { safe: false, code: 'RISKY_CONTENT', errcode: 87014 });
      return;
    }
    if (logger && typeof logger.error === 'function') {
      logger.error('[content-check-relay] wechat error:', errcode, data.errmsg || result.status);
    }
    sendJson(res, 502, { safe: false, code: 'WECHAT_API_ERROR', errcode: errcode || null });
  }

  // 返回纯请求处理器，供 createRelayServer（本地 listen）与 Vercel Serverless Function 共用。
  return function relayHandler(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, mock });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/check-image') {
      handleCheckImage(req, res).catch((error) => {
        if (logger && typeof logger.error === 'function') {
          logger.error('[content-check-relay] handler error:', error && error.message);
        }
        if (!res.headersSent) sendJson(res, 500, { safe: false, code: 'INTERNAL_ERROR' });
      });
      return;
    }
    sendJson(res, 404, { safe: false, code: 'NOT_FOUND' });
  };
}

/**
 * 本地/传统部署：创建监听端口的 HTTP Server（不 listen，由调用方决定）。
 * 保持对外 API 不变，供现有单测与 server.js 自启动使用。
 */
function createRelayServer(options) {
  return http.createServer(createRelayHandler(options));
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  const server = createRelayServer();
  server.listen(port, host, () => {
    // 仅打印配置状态，不打印任何密钥
    const mock = process.env.RELAY_MOCK === '1';
    const hasCreds = Boolean(process.env.WX_APPID && process.env.WX_APPSECRET);
    console.log(`[content-check-relay] listening on ${host}:${port} mock=${mock} creds=${hasCreds}`);
  });
}

module.exports = {
  createRelayServer,
  createRelayHandler,
  createAccessTokenProvider,
  contentTypeExt,
  MAX_BODY_BYTES,
  MAX_IMAGE_BYTES,
};
