const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { formatDateTime, formatJoined, mealStatus, initialOf } = require('../../utils/format');

function errorMeta(code) {
  if (code === 'FAMILY_MISMATCH') {
    return { title: '请先加入家庭', text: '你还没有加入这个家庭，请让家人分享家庭邀请卡给你。', retryable: false };
  }
  if (code === 'REMOVED') {
    return { title: '你已不在该聚餐中', text: '你曾被移出这场聚餐，无法再次查看。', retryable: false };
  }
  if (code === 'NOT_MEAL_MEMBER') {
    return { title: '你还没有加入这场聚餐', text: '请通过发起人分享的聚餐卡片加入后再查看。', retryable: false };
  }
  if (code === 'MEAL_NOT_FOUND' || code === 'MEAL_DELETED') {
    return { title: '聚餐不存在或已被删除', text: '该聚餐可能已被发起人删除，可回家庭主页查看最近删除。', retryable: false };
  }
  return { title: '加载失败', text: messageOf(code), retryable: true };
}

Page({
  data: {
    mealId: 0,
    loading: true,
    error: false,
    errorTitle: '加载失败',
    errorText: '',
    errorRetryable: true,
    meal: null,
    family: null,
    familyName: '',
    members: [],
    memberCount: 0,
    viewer: {},
    flags: {},
    readOnlyText: '',
    isManager: false,
    acting: false,
  },

  onLoad(query) {
    const mealId = Number((query && query.mealId) || 0);
    if (!mealId) {
      this.setData({
        loading: false,
        error: true,
        errorTitle: '无法打开聚餐',
        errorText: '缺少聚餐参数，请从家庭主页重新进入',
        errorRetryable: false,
      });
      return;
    }
    this.setData({ mealId });
  },

  onShow() {
    if (this.data.mealId) this.loadMeal();
  },

  async loadMeal() {
    if (!this.data.meal) {
      this.setData({ loading: true });
    }
    this.setData({ error: false, errorText: '' });
    try {
      const detail = await rpc('get_meal_detail', { p_meal_id: this.data.mealId });
      const m = detail.meal || {};
      const viewer = detail.viewer || {};
      const status = m.status;
      const isManager = Boolean(viewer.isMealOwner || viewer.isFamilyOwner);
      const members = (detail.members || []).map((item) =>
        Object.assign({}, item, {
          initial: initialOf(item.nickname || '家'),
          displayName: item.nickname || '未设置昵称',
          isMealOwner: item.role === 'owner',
          joinedText: formatJoined(item.joinedAt),
        })
      );
      const meal = Object.assign({}, m, {
        mealTimeText: formatDateTime(m.mealTime),
        statusInfo: mealStatus(status),
      });
      let readOnlyText = '';
      if (status === 'closed') {
        readOnlyText = '聚餐已结束，仅可查看。如需继续点单，请发起人重新开放点单。';
      } else if (status === 'archived') {
        readOnlyText = '聚餐已归档，仅可查看。';
      }
      const flags = {
        canShare: status === 'open',
        canEdit: Boolean(viewer.canEdit) && status === 'open',
        canClose: isManager && status === 'open',
        canReopen: isManager && status === 'closed',
        canArchive: isManager && status === 'closed',
        canDelete: isManager,
        canResetCode: isManager && status === 'open',
        canManageMembers: isManager && status === 'open',
      };
      this.setData({
        loading: false,
        error: false,
        meal,
        family: detail.family || null,
        familyName: (detail.family && detail.family.name) || '家庭聚餐',
        members,
        memberCount: detail.memberCount || members.length,
        viewer,
        flags,
        readOnlyText,
        isManager,
      });
    } catch (error) {
      const code = codeOf(error);
      const meta = errorMeta(code);
      this.setData({
        loading: false,
        meal: null,
        error: true,
        errorTitle: meta.title,
        errorText: meta.text,
        errorRetryable: meta.retryable,
      });
    }
  },

  onRetry() {
    this.loadMeal();
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onGoFamily() {
    const meal = this.data.meal;
    if (!meal || !meal.familyId) {
      wx.reLaunch({ url: '/pages/index/index' });
      return;
    }
    const pages = getCurrentPages();
    const prev = pages.length > 1 ? pages[pages.length - 2] : null;
    if (prev && prev.route === 'pages/family/home') {
      wx.navigateBack();
    } else {
      wx.redirectTo({ url: '/pages/family/home?familyId=' + meal.familyId });
    }
  },

  onGoEdit() {
    wx.navigateTo({ url: '/pages/meal/edit?mealId=' + this.data.mealId });
  },

  onGoMenu() {
    wx.navigateTo({ url: '/pages/meal/menu?mealId=' + this.data.mealId });
  },

  onGoPick() {
    wx.navigateTo({ url: '/pages/order/pick?mealId=' + this.data.mealId });
  },

  onGoMine() {
    wx.navigateTo({ url: '/pages/order/mine?mealId=' + this.data.mealId });
  },

  onGoSummary() {
    wx.navigateTo({ url: '/pages/summary/summary?mealId=' + this.data.mealId });
  },

  onCloseMeal() {
    if (this.data.acting) return;
    wx.showModal({
      title: '结束点单',
      content: '结束后成员不能再点单或改单，聚餐进入只读状态；未归档前可随时重新开放点单。',
      confirmText: '结束点单',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.changeStatus('closed');
      },
    });
  },

  onReopenMeal() {
    if (this.data.acting) return;
    wx.showModal({
      title: '重新开放点单',
      content: '重新开放后，成员可以继续点单、修改点单。',
      confirmText: '重新开放',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.changeStatus('open');
      },
    });
  },

  async changeStatus(target) {
    this.setData({ acting: true });
    try {
      await rpc('set_meal_status', { p_meal_id: this.data.mealId, p_status: target });
      wx.showToast({ title: target === 'closed' ? '已结束点单' : '已重新开放', icon: 'success' });
      await this.loadMeal();
    } catch (error) {
      const code = codeOf(error);
      wx.showToast({ title: messageOf(code), icon: 'none' });
      await this.loadMeal();
    } finally {
      this.setData({ acting: false });
    }
  },

  onArchiveMeal() {
    if (this.data.acting) return;
    wx.showModal({
      title: '归档聚餐',
      content: '归档后聚餐仅可查看，不能重新开放点单，也不再接受任何修改。',
      confirmText: '归档',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.doArchiveMeal();
      },
    });
  },

  async doArchiveMeal() {
    this.setData({ acting: true });
    try {
      await rpc('archive_meal', { p_meal_id: this.data.mealId });
      wx.showToast({ title: '已归档', icon: 'success' });
      await this.loadMeal();
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      await this.loadMeal();
    } finally {
      this.setData({ acting: false });
    }
  },

  onDeleteMeal() {
    if (this.data.acting) return;
    wx.showModal({
      title: '删除聚餐',
      content: '删除后聚餐将从列表隐藏，成员无法访问；7 天内可在家庭主页恢复。',
      confirmText: '删除',
      confirmColor: '#b83a1f',
      success: (res) => {
        if (res.confirm) this.doDeleteMeal();
      },
    });
  },

  async doDeleteMeal() {
    this.setData({ acting: true });
    const meal = this.data.meal || {};
    try {
      await rpc('delete_meal', { p_meal_id: this.data.mealId });
      wx.showToast({ title: '已删除，7 天内可恢复', icon: 'success' });
      setTimeout(() => {
        if (meal.familyId) {
          wx.redirectTo({ url: '/pages/family/home?familyId=' + meal.familyId });
        } else {
          wx.reLaunch({ url: '/pages/index/index' });
        }
      }, 500);
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      await this.loadMeal();
    } finally {
      this.setData({ acting: false });
    }
  },

  onResetInvite() {
    if (this.data.acting) return;
    wx.showModal({
      title: '重置聚餐邀请码',
      content: '重置后旧的聚餐邀请卡将立即失效，已加入的成员不受影响。',
      confirmText: '重置',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.doResetInvite();
      },
    });
  },

  async doResetInvite() {
    this.setData({ acting: true });
    try {
      await rpc('reset_meal_invite_code', { p_meal_id: this.data.mealId });
      wx.showToast({ title: '邀请码已重置', icon: 'success' });
      await this.loadMeal();
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      await this.loadMeal();
    } finally {
      this.setData({ acting: false });
    }
  },

  onRemoveMember(event) {
    if (!this.data.flags.canManageMembers || this.data.acting) return;
    const userId = event.currentTarget.dataset.id;
    const name = event.currentTarget.dataset.name || '该成员';
    if (!userId) return;
    wx.showModal({
      title: '移除聚餐成员',
      content: '移除「' + name + '」后将立即失去本聚餐访问权限，其已有点单保留并标注“已退出”。',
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
      await rpc('remove_meal_member', { p_meal_id: this.data.mealId, p_user_id: userId });
      wx.showToast({ title: '已移除', icon: 'success' });
      await this.loadMeal();
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      await this.loadMeal();
    } finally {
      this.setData({ acting: false });
    }
  },

  onTransferOwner(event) {
    if (!this.data.flags.canManageMembers || this.data.acting) return;
    const userId = event.currentTarget.dataset.id;
    const name = event.currentTarget.dataset.name || '该成员';
    if (!userId) return;
    wx.showModal({
      title: '转让聚餐发起人',
      content: '转让后「' + name + '」成为本场聚餐的发起人，管理权限随之转移。',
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
      await rpc('transfer_meal_owner', { p_meal_id: this.data.mealId, p_new_owner_id: userId });
      wx.showToast({ title: '已转让发起人', icon: 'success' });
      await this.loadMeal();
    } catch (error) {
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
      await this.loadMeal();
    } finally {
      this.setData({ acting: false });
    }
  },

  onShareAppMessage() {
    const meal = this.data.meal;
    if (!meal || !meal.id) {
      return { title: '家庭聚餐点单', path: '/pages/index/index' };
    }
    return {
      title: '「' + (meal.title || '聚餐') + '」喊你来点菜',
      path: '/pages/join/join?type=meal&id=' + meal.id + '&code=' + meal.inviteCode,
    };
  },
});
