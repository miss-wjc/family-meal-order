// S4 选菜页（外卖式主界面）：分类锚点 + 缩略图放大 + 第二行做过次数 + 底部条推荐 + 即时加减
// 路由：/pages/order/pick?mealId=<id>
// 契约：docs/S4_点单与汇总_接口契约_v1.0.md §2.1/§4.1
// 数据源：list_meal_menu（快照）、get_dish_cook_counts（做过次数，失败降级"首次做"）、
//         list_order_summary（自己的 myQty）；写走 submit_order / delete_my_order。
const ui = require('../../utils/order-ui');
const { recommendDishCount, recommendHint } = require('../../utils/recommend');

let _rpc = null;
function rpcMod() {
  if (!_rpc) _rpc = require('../../utils/rpc');
  return _rpc;
}
let _storage = null;
function storageMod() {
  if (!_storage) _storage = require('../../utils/storage');
  return _storage;
}

function errorState(code) {
  const rpc = rpcMod();
  if (code === 'FORBIDDEN' || code === 'NOT_MEAL_MEMBER' || code === 'REMOVED') {
    return { denied: true, errorTitle: '无法点菜', errorText: '你不在该聚餐中或没有点菜权限，请通过聚餐卡片加入后再试。' };
  }
  if (code === 'MEAL_NOT_FOUND' || code === 'MEAL_DELETED') {
    return { denied: true, errorTitle: '聚餐不存在或已被删除', errorText: '该聚餐可能已被发起人删除。' };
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
    mealTitle: '',
    status: '',
    menuLocked: false,
    readOnly: false,
    showEnded: false,
    showStepper: true,
    groups: [],
    activeCategory: '',
    bottomText: '',
    recommendText: '',
    dishCount: 0,
    totalQty: 0,
    recommendCount: null,
    peopleCount: 0,
    acting: false,
    actingKey: '',
  },

  onLoad(query) {
    this._seq = 0;
    this._items = []; // 归一化后的扁平项（含 quantity 本地态），分组视图由它重建
    this._cookCounts = {};
    const mealId = Number((query && query.mealId) || 0);
    if (!mealId || !Number.isInteger(mealId) || mealId < 1) {
      this.setData({ mealId: 0, missing: true, loading: false });
      return;
    }
    this.setData({ mealId });
  },

  onShow() {
    if (this.data.mealId) this.loadAll();
  },

  async onPullDownRefresh() {
    if (this.data.mealId) {
      try {
        await this.loadAll();
      } finally {
        wx.stopPullDownRefresh();
      }
    } else {
      wx.stopPullDownRefresh();
    }
  },

  async loadAll() {
    const seq = (this._seq += 1);
    this.setData({ loading: true, error: false, denied: false, errorText: '' });
    const rpc = rpcMod();
    try {
      // 菜单快照（主数据源）；做过次数与我的点单为增强，失败均降级不阻塞
      const menu = await rpc.rpc('list_meal_menu', { p_meal_id: this.data.mealId });
      if (seq !== this._seq) return;

      const itemIds = ((menu && menu.items) || []).map((it) => Number(it.dishId)).filter((id) => id > 0);
      // 并行取增强数据；各自 catch 降级为空，绝不让主渲染失败
      const [cookResult, mineResult] = await Promise.all([
        rpc.rpc('get_dish_cook_counts', { p_dish_ids: itemIds.map(String) }).catch(() => ({})),
        rpc.rpc('list_order_summary', { p_meal_id: this.data.mealId }).catch(() => ({})),
      ]);
      if (seq !== this._seq) return;

      this._cookCounts = cookResult || {};
      const myQty = this.extractMyQty(mineResult);
      const peopleCount = Number((mineResult && mineResult.peopleCount) || (menu && menu.peopleCount) || 0);
      const flags = ui.computePickFlags(menu && menu.status);

      this._items = ui.decoratePickItems(menu && menu.items, this._cookCounts, myQty);
      const groups = ui.groupByCategory(this._items);
      this.applyDerived(seq, {
        menu,
        groups,
        peopleCount,
        flags,
        detail: null,
      });
      this.resolveImages(this._items, seq);
    } catch (error) {
      if (seq !== this._seq) return;
      const meta = errorState(rpc.codeOf(error));
      this.setData(
        Object.assign({}, meta, {
          loading: false,
          error: true,
          denied: meta.denied,
          groups: [],
          bottomText: '',
          recommendText: '',
        })
      );
    }
  },

  /** 从 list_order_summary.byPerson 中提取"自己"的 { dishId: qty }；识别失败则全部为 0（不误显示他人份数） */
  extractMyQty(summary) {
    const out = {};
    const myId = (summary && summary.viewer && summary.viewer.userId) || '';
    if (!myId) return out;
    const people = (summary && summary.byPerson) || [];
    const mine = people.find((p) => p.userId === myId) || null;
    (mine ? mine.items : []).forEach((it) => {
      out[String(it.dishId)] = Number(it.quantity) || 0;
    });
    return out;
  },

  applyDerived(seq, ctx) {
    const menu = ctx.menu || {};
    const flags = ctx.flags || ui.computePickFlags('');
    const bar = ui.buildBottomBar(this._items);
    const recommendCount = recommendDishCount(ctx.peopleCount || menu.peopleCount || 0);
    const recommendText = recommendHint(bar.dishCount, recommendCount);
    this.setData(
      Object.assign({}, flags, {
        loading: false,
        error: false,
        denied: false,
        mealTitle: menu.title || '',
        status: menu.status || '',
        menuLocked: menu.menuLocked === true,
        groups: ctx.groups || [],
        activeCategory: (ctx.groups && ctx.groups[0] && ctx.groups[0].category) || '',
        dishCount: bar.dishCount,
        totalQty: bar.totalQty,
        bottomText: bar.countText,
        recommendCount,
        recommendText,
        peopleCount: ctx.peopleCount || 0,
      })
    );
  },

  resolveImages(items, seq) {
    (items || []).forEach((item) => {
      if (!item.imageUrl) return;
      const path = item.imageUrl;
      const idx = item.idx;
      storageMod()
        .signDishImage(path)
        .then((url) => {
          if (seq !== this._seq || !url) return;
          const flat = this._items || [];
          if (!flat[idx] || flat[idx].imageUrl !== path) return;
          flat[idx].imageDisplayUrl = url;
          flat[idx].imageFailed = false;
          this.setData({ groups: ui.groupByCategory(flat) }); // 重建分组视图使图片生效
        })
        .catch(() => {
          // 签名失败：占位兜底，不阻断点单
        });
    });
  },

  onImageError(event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const flat = this._items || [];
    if (!Number.isInteger(idx) || idx < 0 || !flat[idx]) return;
    flat[idx].imageFailed = true;
    flat[idx].imageDisplayUrl = '';
    this.setData({ groups: ui.groupByCategory(flat) });
  },

  onPreviewImage(event) {
    const idx = Number(event.currentTarget.dataset.idx);
    const item = this._items && this._items[idx];
    if (!item || !item.imageDisplayUrl) return;
    const urls = (this._items || [])
      .filter((it) => it.imageDisplayUrl)
      .map((it) => it.imageDisplayUrl);
    wx.previewImage({ current: item.imageDisplayUrl, urls });
  },

  onCategoryTap(event) {
    const category = event.currentTarget.dataset.category;
    if (!category) return;
    this.setData({ activeCategory: category });
    this._scrollTo = category;
  },

  onScroll(event) {
    // 右栏滚动反向高亮左栏：用 scroll-view 的 scrollIntoView 已足够，此处留空避免抖动
  },

  async onChangeQty(event) {
    if (this.data.readOnly || this.data.acting) return;
    const idx = Number(event.currentTarget.dataset.idx);
    const delta = Number(event.currentTarget.dataset.delta);
    const item = this._items && this._items[idx];
    if (!item || !delta) return;
    const next = ui.nextQuantity(item.quantity, delta);
    if (next === item.quantity) {
      if (next >= 20) wx.showToast({ title: '单道菜最多 20 份', icon: 'none' });
      return;
    }

    // 乐观更新
    const prev = item.quantity;
    item.quantity = next;
    this.refreshDerived();
    this.setData({ acting: true, actingKey: item.key });
    const rpc = rpcMod();
    try {
      if (next === 0) {
        await rpc.rpc('delete_my_order', { p_meal_id: this.data.mealId, p_dish_id: item.dishId });
      } else {
        await rpc.rpc('submit_order', {
          p_meal_id: this.data.mealId,
          p_dish_id: item.dishId,
          p_quantity: next,
          p_remark: '',
          p_dietary_note: '',
        });
      }
      this.setData({ acting: false, actingKey: '' });
    } catch (error) {
      item.quantity = prev; // 回滚
      this.refreshDerived();
      wx.showToast({ title: rpc.messageOf(rpc.codeOf(error)), icon: 'none' });
      this.setData({ acting: false, actingKey: '' });
    }
  },

  refreshDerived() {
    const bar = ui.buildBottomBar(this._items);
    this.setData({
      groups: ui.groupByCategory(this._items),
      dishCount: bar.dishCount,
      totalQty: bar.totalQty,
      bottomText: bar.countText,
      recommendText: recommendHint(bar.dishCount, this.data.recommendCount),
    });
  },

  onGoMine() {
    wx.navigateTo({ url: '/pages/order/mine?mealId=' + this.data.mealId });
  },

  onGoSummary() {
    wx.navigateTo({ url: '/pages/summary/summary?mealId=' + this.data.mealId });
  },

  onRetry() {
    this.loadAll();
  },

  onBack() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/index/index' });
  },
});
