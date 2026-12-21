// S4 我的点单：只含自己的订单行，备注/忌口独立字段，编辑/删除
// 路由：/pages/order/mine?mealId=<id>
// 契约：docs/S4_点单与汇总_接口契约_v1.0.md §2.2/§4.2
const ui = require('../../utils/order-ui');

let _rpc = null;
function rpcMod() {
  if (!_rpc) _rpc = require('../../utils/rpc');
  return _rpc;
}

// 忌口预设标签（与 dish/edit chips 交互一致；纯展示常量，非冻结词典）
const DIETARY_PRESETS = ['花生', '蛋奶', '海鲜', '辛辣', '香菜', '葱蒜', '生冷', 'No'];

function errorState(code) {
  const rpc = rpcMod();
  if (code === 'FORBIDDEN' || code === 'NOT_MEAL_MEMBER' || code === 'REMOVED') {
    return { denied: true, errorTitle: '无法查看', errorText: '你不在该聚餐中，请通过聚餐卡片加入后再试。' };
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
    readOnly: false,
    items: [],
    totalQty: 0,
    acting: false,
    // 编辑器状态
    editing: false,
    editDishId: 0,
    editName: '',
    editRemark: '',
    editDietary: [],
    editCustom: '',
    presets: DIETARY_PRESETS,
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
    if (this.data.mealId) this.loadMine();
  },

  async loadMine() {
    const seq = (this._seq += 1);
    this.setData({ loading: true, error: false, denied: false, errorText: '' });
    const rpc = rpcMod();
    try {
      const [summary, menu] = await Promise.all([
        rpc.rpc('list_order_summary', { p_meal_id: this.data.mealId }),
        rpc.rpc('list_meal_menu', { p_meal_id: this.data.mealId }),
      ]);
      if (seq !== this._seq) return;
      const myId = (summary && summary.viewer && summary.viewer.userId) || '';
      const people = (summary && summary.byPerson) || [];
      const mine = people.find((p) => p.userId === myId) || null;
      const flags = ui.computePickFlags(menu && menu.status);
      const items = (mine ? mine.items : []).map((it) =>
        Object.assign({}, it, {
          key: String(it.dishId),
          dietaryNote: it.dietaryNote || '',
          remark: it.remark || '',
        })
      );
      const totalQty = items.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
      this.setData({
        loading: false,
        error: false,
        denied: false,
        readOnly: flags.readOnly,
        items,
        totalQty,
      });
    } catch (error) {
      if (seq !== this._seq) return;
      const meta = errorState(rpc.codeOf(error));
      this.setData(Object.assign({}, meta, { loading: false, error: true, denied: meta.denied, items: [], totalQty: 0 }));
    }
  },

  onEdit(event) {
    if (this.data.readOnly) return;
    const idx = Number(event.currentTarget.dataset.idx);
    const item = this.data.items[idx];
    if (!item) return;
    const saved = Array.isArray(item.dietaryNote) ? item.dietaryNote : item.dietaryNote ? [item.dietaryNote] : [];
    this.setData({
      editing: true,
      editDishId: item.dishId,
      editName: item.name || '',
      editRemark: item.remark || '',
      editDietary: saved,
      editCustom: '',
    });
  },

  onTogglePreset(event) {
    const tag = event.currentTarget.dataset.tag;
    const cur = this.data.editDietary.slice();
    const at = cur.indexOf(tag);
    if (at >= 0) cur.splice(at, 1);
    else cur.push(tag);
    this.setData({ editDietary: cur });
  },

  onCustomInput(event) {
    this.setData({ editCustom: event.detail.value || '' });
  },

  onRemarkInput(event) {
    this.setData({ editRemark: event.detail.value || '' });
  },

  async onSaveEdit() {
    if (this.data.acting) return;
    const remark = (this.data.editRemark || '').slice(0, 200);
    const custom = (this.data.editCustom || '').trim().slice(0, 50);
    const dietary = this.data.editDietary.slice();
    if (custom && dietary.indexOf(custom) < 0) dietary.push(custom);
    const dietaryNote = dietary.join('、').slice(0, 200);
    const item = this.data.items.find((it) => it.dishId === this.data.editDishId);
    if (!item) return;

    this.setData({ acting: true });
    const rpc = rpcMod();
    try {
      // 备注与忌口为独立字段，走 submit_order upsert（同人同菜唯一）
      await rpc.rpc('submit_order', {
        p_meal_id: this.data.mealId,
        p_dish_id: this.data.editDishId,
        p_quantity: item.quantity,
        p_remark: remark,
        p_dietary_note: dietaryNote,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.setData({ editing: false, acting: false });
      await this.loadMine();
    } catch (error) {
      wx.showToast({ title: rpc.messageOf(rpc.codeOf(error)), icon: 'none' });
      this.setData({ acting: false });
    }
  },

  onCancelEdit() {
    this.setData({ editing: false, acting: false });
  },

  onDelete(event) {
    if (this.data.readOnly || this.data.acting) return;
    const idx = Number(event.currentTarget.dataset.idx);
    const item = this.data.items[idx];
    if (!item) return;
    wx.showModal({
      title: '删除这道点单',
      content: '将「' + (item.name || '这道菜') + '」从你的点单中移除。',
      confirmText: '删除',
      confirmColor: '#b83a1f',
      success: (res) => {
        if (res.confirm) this.doDelete(item.dishId);
      },
    });
  },

  async doDelete(dishId) {
    this.setData({ acting: true });
    const rpc = rpcMod();
    try {
      await rpc.rpc('delete_my_order', { p_meal_id: this.data.mealId, p_dish_id: dishId });
      wx.showToast({ title: '已删除', icon: 'success' });
      this.setData({ acting: false });
      await this.loadMine();
    } catch (error) {
      wx.showToast({ title: rpc.messageOf(rpc.codeOf(error)), icon: 'none' });
      this.setData({ acting: false });
    }
  },

  onDone() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/index/index' });
  },

  onRetry() {
    this.loadMine();
  },
});
