const { cloud } = require('./utils/cloud');

App({
  globalData: {
    appName: '家庭聚餐点单',
    cloudReady: Boolean(cloud),
  },

  onLaunch() {
    // 云客户端在 utils/cloud.js 内单例初始化；这里只做启动标记，不发起静默登录。
    // 登录时机由首页按“先隐私协议、后静默登录”的顺序控制（PRD F-51 / F-01）。

    // F-52 图片内容安全：私有链路 wx.cloud.callContainer 要求先 wx.cloud.init()（全局一次）。
    // env 留空即可（callContainer 在 config.env 里显式指定云托管环境），不传也能初始化。
    // 与 WorkBuddy SDK 的 wx.request 互不冲突；基础库不支持云开发时静默跳过，由 content-check 走公网兜底/fail-closed。
    try {
      if (wx.cloud && typeof wx.cloud.init === 'function') {
        wx.cloud.init({});
      }
    } catch (error) {
      console.warn('[app] wx.cloud.init skipped:', error && error.message);
    }
  },
});
