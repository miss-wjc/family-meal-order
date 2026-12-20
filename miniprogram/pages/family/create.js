const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { track } = require('../../utils/analytics');

Page({
  data: {
    name: '',
    submitting: false,
    errorMessage: '',
  },

  onNameInput(event) {
    this.setData({ name: (event.detail && event.detail.value) || '', errorMessage: '' });
  },

  async onSubmit() {
    if (this.data.submitting) return;
    const name = String(this.data.name || '').trim();
    if (name.length < 1 || name.length > 30) {
      this.setData({ errorMessage: '家庭名称需为 1~30 个字' });
      return;
    }
    this.setData({ submitting: true, errorMessage: '' });
    try {
      const res = await rpc('create_family', { p_name: name });
      track('family_create', { result: 'ok', familyId: res.familyId });
      wx.redirectTo({ url: '/pages/family/home?familyId=' + res.familyId });
    } catch (error) {
      const code = codeOf(error);
      track('family_create', { result: 'fail', errCode: code });
      this.setData({ errorMessage: messageOf(code) });
    } finally {
      this.setData({ submitting: false });
    }
  },

  onBackHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onShareAppMessage() {
    return { title: '家庭聚餐点单', path: '/pages/index/index' };
  },
});
