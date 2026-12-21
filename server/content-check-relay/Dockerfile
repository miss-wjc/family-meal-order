# WeChat CloudBase Run (微信云托管) image for content-check-relay.
# Zero-dependency Node.js HTTP server; PORT and HOST are injected by the platform.
FROM node:20-alpine

WORKDIR /app

# server.js has no third-party dependencies, so no npm install is needed.
COPY server.js ./server.js

# WeChat CloudBase Run injects PORT (default 80). The server listens on 0.0.0.0.
ENV PORT=80
ENV HOST=0.0.0.0
ENV NODE_ENV=production

EXPOSE 80

CMD ["node", "server.js"]
