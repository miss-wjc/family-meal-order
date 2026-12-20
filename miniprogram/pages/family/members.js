const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { formatJoined, initialOf } = require('../../utils/format');

Page({
  data: {
    familyId: 0,
    loading: true,
    error: false,
    errorText: '',
    denied: false,
    family: null,
    viewer: { isOwner: false, role: 'member' },
    members: [],
    memberCount: 0,
    acting: false,
  },

  onLoad(query) {
    const familyId = Number((query && query.familyId) || 0);
    if (!familyId) {
      this.setData({ loading: false, error: true, errorText: '缺少家庭参数，请从家庭主页重新进入' });
      return;
    }
    this.setData({ familyId });
  },

  onShow() {
    if (this.data.familyId) this.loadMembers();
  },

  async loadMembers() {
    this.setData({ loading: true, error: false, errorText: '', denied: false });
    try {
      const home = await rpc('get_family_home', { p_family_id: this.data.familyId });
      const viewer = home.viewer || { isOwner: false, role: 'member' };
      const members = (home.members || []).map((item) =>
        Object.assign({}, item, {
          initial: initialOf(item.nickname || '家'),
          displayName: item.nickname || '未设置昵称',
          isOwner: item.role === 'owner',
          joinedText: formatJoined(item.joinedAt),
        })
      );
      this.setData({
        loading: false,
        family: home.family || null,
        viewer,
        members,
        memberCount: home.memberCount || 0,
      });
    } catch (error) {
      const code = codeOf(error);
      if (code === 'FORBIDDEN' || code === 'NOT_FAMILY_MEMBER') {
        this.setData({ loading: false, denied: true, error: false });
      } else {
        this.setData({ loading: false, error: true, errorText: messageOf(code) });
      }
    }
  },

  onRetry() {
    this.loadMembers();
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onBackFamily() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
    } else {
      wx.redirectTo({ url: '/pages/family/home?familyId=' + this.data.familyId });
    }
  },

  onRemoveMember(event) {
    if (!this.data.viewer.isOwner || this.data.acting) return;
    const userId = event.currentTarget.dataset.id;
    const name = event.currentTarget.dataset.name || '该成员';
    if (!userId) return;
    wx.showModal({
      title: '移除成员',
      content: '移除「' + name + '」后将立即失去本家庭访问权限，其历史点单保留并标注“已退出”。',
      confirmText: '移除',
      confirmColor: '#b83a1f',
      success: (res) => {
        if (res.confirm) this.doRemoveMember(userId);
      },
    });
  },

  async doRemoveMember(userId) {
    this.setData({ acting: true });
    try {
      await rpc('remove_family_member', { p_family_id: this.data.familyId, p_user_id: userId });
      wx.showToast({ title: '已移除', icon: 'success' });
      await this.loadMembers();
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      await this.loadMembers();
    } finally {
      this.setData({ acting: false });
    }
  },

  onTransferOwner(event) {
    if (!this.data.viewer.isOwner || this.data.acting) return;
    const userId = event.currentTarget.dataset.id;
    const name = event.currentTarget.dataset.name || '该成员';
    if (!userId) return;
    wx.showModal({
      title: '转让家庭 Owner',
      content: '转让后「' + name + '」成为新 Owner，你降为普通成员并失去成员管理权限。确认转让？',
      confirmText: '确认转让',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.doTransferOwner(userId);
      },
    });
  },

  async doTransferOwner(userId) {
    this.setData({ acting: true });
    try {
      await rpc('transfer_family_owner', { p_family_id: this.data.familyId, p_new_owner_id: userId });
      wx.showToast({ title: '已转让 Owner', icon: 'success' });
      await this.loadMembers();
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      await this.loadMembers();
    } finally {
      this.setData({ acting: false });
    }
  },

  onLeaveFamily() {
    if (this.data.acting) return;
    wx.showModal({
      title: '退出家庭',
      content: this.data.viewer.isOwner
        ? '你是家庭 Owner，需先转让 Owner 后才能退出家庭。'
        : '退出后将立即失去该家庭访问权限，历史点单保留并标注“已退出”。',
      confirmText: '退出家庭',
      confirmColor: '#b83a1f',
      success: (res) => {
        if (res.confirm) this.doLeaveFamily();
      },
    });
  },

  async doLeaveFamily() {
    this.setData({ acting: true });
    try {
      await rpc('leave_family', { p_family_id: this.data.familyId });
      wx.showToast({ title: '已退出家庭', icon: 'success' });
      setTimeout(() => {
        wx.reLaunch({ url: '/pages/index/index' });
      }, 400);
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
    } finally {
      this.setData({ acting: false });
    }
  },

  onShareAppMessage() {
    const family = this.data.family;
    if (!family || !family.id) {
      return { title: '家庭聚餐点单', path: '/pages/index/index' };
    }
    return {
      title: '邀请你加入「' + (family.name || '我的家庭') + '」，一起点菜备餐',
      path: '/pages/join/join?type=family&id=' + family.id + '&code=' + family.inviteCode,
    };
  },
});
