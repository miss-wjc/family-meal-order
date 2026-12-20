const { cloud } = require('./utils/cloud');

App({
  globalData: {
    appName: '家庭聚餐点单',
    cloudReady: Boolean(cloud),
  },

  onLaunch() {
    // 云客户端在 utils/cloud.js 内单例初始化；这里只做启动标记，不发起静默登录。
    // 登录时机由首页按“先隐私协议、后静默登录”的顺序控制（PRD F-51 / F-01）。
  },
});
