// S4 点单汇总：按菜 / 按人切换，全家只读合并视图（规划 §4.3；本阶段无独立任务卡，按契约补齐）
// 路由：/pages/summary/summary?mealId=<id>
// 契约：docs/S4_点单与汇总_接口契约_v1.0.md §2.4/§4.3
const ui = require('../../utils/order-ui');
const { recommendDishCount } = require('../../utils/recommend');

let _rpc = null;
function rpcMod() {
  if (!_rpc) _rpc = require('../../utils/rpc');
  return _rpc;
}

function errorState(code) {
  const rpc = rpcMod();
  if (code === 'FORBIDDEN' || code === 'NOT_MEAL_MEMBER' || code === 'REMOVED') {
    return { denied: true, errorTitle: '无法查看汇总', errorText: '你不在该聚餐中，请通过聚餐卡片加入后再试。' };
  }
  if (code === 'MEAL_NOT_FOUND' || code === 'MEAL_DELETED') {
    return { denied: true, errorTitle: '聚餐不存在或已被删除', errorText: '' };
  }
  return { denied: false, errorTitle: '加载失败', errorText: rpc.messageOf(code) };
}

Page({
  data: {
    mealId: 0,
    missing: false,
    loading: true,
    error: false,
    denied: false,
    errorTitle: '加载失败',
    errorText: '',
    tab: 'dish', // dish | person
    summary: null,
    stats: { dishCount: 0, totalQty: 0, personCount: 0 },
    recommendCount: null,
    disclaimer: ui.DISCLAIMER,
    peopleCount: 0,
    canManage: false,
  },

  onLoad(query) {
    this._seq = 0;
    const mealId = Number((query && query.mealId) || 0);
    if (!mealId || !Number.isInteger(mealId) || mealId < 1) {
      this.setData({ mealId: 0, missing: true, loading: false });
      return;
    }
    this.setData({ mealId });
  },

  onShow() {
    if (this.data.mealId) this.loadSummary();
  },

  async onPullDownRefresh() {
    if (this.data.mealId) {
      try {
        await this.loadSummary();
      } finally {
        wx.stopPullDownRefresh();
      }
    } else {
      wx.stopPullDownRefresh();
    }
  },

  async loadSummary() {
    const seq = (this._seq += 1);
    this.setData({ loading: true, error: false, denied: false, errorText: '' });
    const rpc = rpcMod();
    try {
      const res = await rpc.rpc('list_order_summary', { p_meal_id: this.data.mealId });
      if (seq !== this._seq) return;
      const summary = ui.decorateSummary(res);
      this.setData({
        loading: false,
        error: false,
        denied: false,
        summary,
        stats: summary.stats,
        recommendCount: res && res.recommendDishCount !== undefined ? res.recommendDishCount : recommendDishCount(summary.peopleCount),
        disclaimer: summary.disclaimer,
        peopleCount: Number((res && res.peopleCount) || 0),
        canManage: Boolean(res && res.viewer && res.viewer.canManage),
      });
    } catch (error) {
      if (seq !== this._seq) return;
      const meta = errorState(rpc.codeOf(error));
      this.setData(Object.assign({}, meta, { loading: false, error: true, denied: meta.denied, summary: null }));
    }
  },

  onTab(event) {
    const tab = event.currentTarget.dataset.tab;
    if (tab === 'dish' || tab === 'person') this.setData({ tab });
  },

  /**
   * 看步骤：F-24 要求读 meal_dishes.snapshot（只读），不走菜品库实时值。
   * 快照步骤的只读查看页属 S6 厨房模式；现有 pages/dish/steps 是 S2 菜品库实时编辑页，
   * 跳转会读实时值并暴露编辑入口，违反冻结契约，故本阶段不做错误跳转，给前置提示。
   */
  onSteps(event) {
    const dishId = Number(event.currentTarget.dataset.dishId);
    if (!dishId) return;
    wx.showModal({
      title: '烹饪步骤',
      content: '聚餐菜品的步骤以点单时的快照为准（只读）。快照步骤查看即将在厨房模式中开放，当前请到菜品库查看标准步骤（可能与本餐快照略有差异）。',
      confirmText: '知道了',
      showCancel: true,
      cancelText: '暂不',
      success: (res) => {
        if (res.confirm) wx.navigateTo({ url: '/pages/dish/steps?dishId=' + dishId });
      },
    });
  },

  /** 采购入口：S5 未交付，前置提示，不做假跳转 */
  onShopping() {
    wx.showModal({
      title: '采购清单',
      content: '采购清单功能正在准备中，即将开放。当前可先把点单汇总给做饭和采购的家人查看。',
      showCancel: false,
      confirmText: '知道了',
    });
  },

  onGoPick() {
    wx.navigateTo({ url: '/pages/order/pick?mealId=' + this.data.mealId });
  },

  onRetry() {
    this.loadSummary();
  },

  onBack() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/index/index' });
  },
});
