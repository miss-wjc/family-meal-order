'use strict';

/**
 * Vercel Serverless Function: POST /check-image
 * 复用 F-52 中转处理逻辑。Vercel 的 req.url 可能是重写后的路径，
 * 这里显式归一化为 /check-image，确保与 relayHandler 的路由判断一致。
 */
const handler = require('../server/content-check-relay/vercel-handler.js');

module.exports = function vercelCheckImage(req, res) {
  req.url = '/check-image';
  return handler(req, res);
};
