const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { formatDateTime, formatJoined, mealStatus, initialOf } = require('../../utils/format');

Page({
  data: {
    familyId: 0,
    loading: true,
    error: false,
    errorText: '',
    denied: false,
    family: null,
    ownerName: '',
    viewer: { isOwner: false, role: 'member' },
    members: [],
    memberCount: 0,
    meals: [],
    deletedMeals: [],
    resetting: false,
    restoringId: 0,
  },

  onLoad(query) {
    const familyId = Number((query && query.familyId) || 0);
    if (!familyId) {
      this.setData({ loading: false, error: true, errorText: '缺少家庭参数，请从首页重新进入' });
      return;
    }
    this.setData({ familyId });
  },

  onShow() {
    if (this.data.familyId) this.loadFamily();
  },

  async loadFamily() {
    this.setData({ loading: true, error: false, errorText: '', denied: false });
    try {
      const home = await rpc('get_family_home', { p_family_id: this.data.familyId });
      const viewer = home.viewer || { isOwner: false, role: 'member' };
      const family = home.family || {};
      const members = (home.members || []).map((item) =>
        Object.assign({}, item, {
          initial: initialOf(item.nickname || '家'),
          isOwner: item.role === 'owner',
          joinedText: formatJoined(item.joinedAt),
        })
      );

      let meals = [];
      let deletedMeals = [];
      try {
        const listRes = await rpc('list_family_meals', { p_family_id: this.data.familyId });
        meals = ((listRes && listRes.meals) || []).map((item) =>
          Object.assign({}, item, {
            mealTimeText: formatDateTime(item.mealTime),
            statusInfo: mealStatus(item.status),
            ownerName: item.ownerName || '未设置昵称',
          })
        );
      } catch (listError) {
        // 聚餐列表失败不阻断家庭信息展示
      }

      try {
        const delRes = await rpc('list_deleted_meals', { p_family_id: this.data.familyId });
        deletedMeals = ((delRes && delRes.deletedMeals) || []).map((item) =>
          Object.assign({}, item, {
            deletedAtText: formatDateTime(item.deletedAt),
            restorableUntilText: formatDateTime(item.restorableUntil),
          })
        );
      } catch (delError) {
        // 仅发起人/家庭 Owner 可见可恢复项，失败时静默
      }

      this.setData({
        loading: false,
        family: Object.assign({}, family, { initial: initialOf(family.name || '家') }),
        ownerName: family.ownerName || '',
        viewer,
        members,
        memberCount: home.memberCount || 0,
        meals,
        deletedMeals,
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
    this.loadFamily();
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onGoMembers() {
    wx.navigateTo({ url: '/pages/family/members?familyId=' + this.data.familyId });
  },

  onGoDishes() {
    wx.navigateTo({ url: '/pages/dish/library?familyId=' + this.data.familyId });
  },

  onGoCreateMeal() {
    wx.navigateTo({ url: '/pages/meal/create?familyId=' + this.data.familyId });
  },

  onOpenMeal(event) {
    const mealId = event.currentTarget.dataset.id;
    if (!mealId) return;
    wx.navigateTo({ url: '/pages/meal/home?mealId=' + mealId });
  },

  onResetInvite() {
    if (!this.data.viewer.isOwner || this.data.resetting) return;
    wx.showModal({
      title: '重置家庭邀请码',
      content: '重置后旧的家庭邀请卡将立即失效，已加入的成员不受影响。',
      confirmText: '重置',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.doResetInvite();
      },
    });
  },

  async doResetInvite() {
    this.setData({ resetting: true });
    try {
      const res = await rpc('reset_family_invite_code', { p_family_id: this.data.familyId });
      const family = Object.assign({}, this.data.family, {
        inviteCode: res.inviteCode,
        inviteCodeUpdatedAt: res.updatedAt,
      });
      this.setData({ family });
      wx.showToast({ title: '邀请码已重置', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      this.loadFamily();
    } finally {
      this.setData({ resetting: false });
    }
  },

  onRestoreMeal(event) {
    const mealId = Number(event.currentTarget.dataset.id || 0);
    if (!mealId || this.data.restoringId) return;
    wx.showModal({
      title: '恢复聚餐',
      content: '恢复后，聚餐成员、菜单、点单与采购清单将重新可见。',
      confirmText: '恢复',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.doRestoreMeal(mealId);
      },
    });
  },

  async doRestoreMeal(mealId) {
    this.setData({ restoringId: mealId });
    try {
      await rpc('restore_meal', { p_meal_id: mealId });
      wx.showToast({ title: '已恢复', icon: 'success' });
      await this.loadFamily();
    } catch (error) {
      const code = codeOf(error);
      wx.showToast({ title: messageOf(code), icon: 'none' });
      if (code === 'RESTORE_EXPIRED') await this.loadFamily();
    } finally {
      this.setData({ restoringId: 0 });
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
