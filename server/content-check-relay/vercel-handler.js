'use strict';

/**
 * Vercel Serverless 复用的 relay handler 单例。
 * 复用 createRelayHandler 的全部逻辑；单例让同一实例内的 access_token 缓存生效。
 */
const { createRelayHandler } = require('./server.js');

module.exports = createRelayHandler();
