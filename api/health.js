'use strict';

/**
 * Vercel Serverless Function: GET /health
 * 健康检查，返回 { ok: true, mock }。
 */
const handler = require('../server/content-check-relay/vercel-handler.js');

module.exports = function vercelHealth(req, res) {
  req.url = '/health';
  return handler(req, res);
};
