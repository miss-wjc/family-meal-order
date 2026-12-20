const { cloud } = require('../../utils/cloud');

Page({
  data: {
    appVersion: '0.1.0',
    checking: true,
    loggedIn: false,
    deleting: false,
    deleted: false,
    sections: [
      {
        title: '我们收集哪些信息',
        items: [
          '微信登录标识：只用于登录与区分你的家庭、点单，不用于其他用途。',
          '昵称与头像（可选填写）：使用微信官方「头像昵称填写能力」，由你主动选择或填写，不会静默获取。',
          '你主动填写的内容：聚餐名称与时间、菜品与配料、烹饪步骤、点单与忌口备注、采购清单。',
          '图片（后续功能）：你从相册或相机选择的菜品/步骤图片，仅用于聚餐展示。',
        ],
      },
      {
        title: '信息如何使用与保存',
        items: [
          '仅用于提供家庭聚餐点单、汇总、采购与烹饪步骤查看功能。',
          '数据保存在本小程序的云服务环境中；家庭成员与同一聚餐成员可见相关内容。',
          '我们不会将你的信息出售或提供给第三方用于广告。',
        ],
      },
      {
        title: '你的权利',
        items: [
          '你可以随时修改昵称头像，或在家庭/聚餐中退出。',
          '组织者可删除聚餐（7 天内可恢复）；家庭 Owner 可移除成员。',
          '你可以在本页底部注销账号：清除昵称头像并退出所有家庭，历史点单保留但不再关联你的资料。',
        ],
      },
    ],
  },

  onShow() {
    this.checkSession();
  },

  async checkSession() {
    try {
      const res = await cloud.auth.getSession();
      const loggedIn = Boolean(res && res.data && res.data.user);
      this.setData({ loggedIn, checking: false });
    } catch (error) {
      this.setData({ loggedIn: false, checking: false });
    }
  },

  onDeleteAccount() {
    if (this.data.deleting) return;
    wx.showModal({
      title: '注销账号',
      content: '将清除昵称头像，并退出你加入的所有家庭。此操作不可恢复。',
      confirmText: '确认注销',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.doDeleteAccount();
      },
    });
  },

  async doDeleteAccount() {
    this.setData({ deleting: true });
    try {
      const res = await cloud.database.rpc('delete_account');
      if (res && res.error) throw res.error;
      try {
        await cloud.auth.signOut();
      } catch (error) {
        // 会话清理失败不影响注销结果提示
      }
      this.setData({ deleted: true, loggedIn: false });
      wx.showToast({ title: '已注销', icon: 'success' });
    } catch (error) {
      const raw = String((error && (error.message || error.code)) || '');
      const message = raw.indexOf('TRANSFER_OWNER_FIRST') !== -1
        ? '你是家庭 Owner，请先转让家庭后再注销'
        : '注销失败，请稍后重试';
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      this.setData({ deleting: false });
    }
  },

  onBackHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },
});
