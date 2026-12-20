// P-06 菜品库列表（F-13 分类筛选 / F-17 列表·搜索·分页 / 空态与新增入口）
// 路由：/pages/dish/library?familyId=<id>
// 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（内部 v1.1）§3.1 / §五；仅走 RPC，不直读数据库。
const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { initialOf } = require('../../utils/format');
const { signDishImage } = require('../../utils/storage');

const SEARCH_DEBOUNCE_MS = 300;

Page({
  data: {
    familyId: 0,
    missing: false,
    loading: true,
    error: false,
    errorTitle: '加载失败',
    errorText: '',
    denied: false,
    familyName: '',
    isOwner: false,
    items: [],
    categories: [],
    allCount: 0,
    total: 0,
    activeCategory: '',
    keyword: '',
    query: '',
    page: 1,
    hasMore: false,
    listLoading: false,
    loadingMore: false,
  },

  onLoad(query) {
    this._seq = 0;
    this._searchTimer = null;
    this._loadedOnce = false;
    const familyId = Number((query && query.familyId) || 0);
    if (!familyId || !Number.isInteger(familyId) || familyId < 1) {
      this.setData({ familyId: 0, missing: true, loading: false });
      return;
    }
    this.setData({ familyId, missing: false });
  },

  onShow() {
    // 首次进入与从编辑/详情返回均刷新第一页，保留当前 familyId 与筛选条件
    if (!this.data.familyId) return;
    this.loadDishes();
  },

  onUnload() {
    this.clearSearchTimer();
  },

  clearSearchTimer() {
    if (this._searchTimer) {
      clearTimeout(this._searchTimer);
      this._searchTimer = null;
    }
  },

  decorate(items) {
    return (items || []).map((item) =>
      Object.assign({}, item, {
        tags: item.tags || [],
        dietaryTags: item.dietaryTags || [],
        standardServings: item.standardServings || 1,
        stepCount: item.stepCount || 0,
        imageUrl: item.imageUrl || '',
        initial: initialOf(item.name),
        imageDisplayUrl: '',
        imageFailed: false,
      })
    );
  },

  /** 请求指定页（参数严格按契约 §3.1） */
  fetchPage(page) {
    return rpc('list_dishes', {
      p_family_id: this.data.familyId,
      p_category: this.data.activeCategory || null,
      p_query: String(this.data.query || '').trim() || null,
      p_page: page,
    });
  },

  /** 拉取第一页（onShow 刷新 / 切换分类 / 搜索 / 清除筛选 / 重试共用） */
  async loadDishes() {
    if (!this.data.familyId) return;
    const seq = (this._seq += 1);
    const fullLoading = !this._loadedOnce || this.data.error || this.data.denied;
    this.setData({
      loading: fullLoading,
      listLoading: !fullLoading,
      loadingMore: false,
      error: false,
      errorText: '',
      denied: false,
      items: [],
      page: 1,
      hasMore: false,
    });
    try {
      const res = await this.fetchPage(1);
      if (seq !== this._seq) return; // 过期响应（已发起更新的请求）丢弃
      const items = this.decorate((res && res.items) || []);
      const categories = ((res && res.categories) || []).map((c) => ({
        name: c.name,
        count: c.count,
      }));
      const allCount = categories.reduce((sum, c) => sum + (Number(c.count) || 0), 0);
      this._loadedOnce = true;
      this.setData({
        loading: false,
        listLoading: false,
        familyName: (res && res.familyName) || '',
        isOwner: !!(res && res.viewer && res.viewer.isOwner),
        items,
        categories,
        allCount,
        total: Number(res && res.total) || 0,
        page: Number(res && res.page) || 1,
        hasMore: !!(res && res.hasMore),
      });
      this.resolveImages(items);
    } catch (error) {
      if (seq !== this._seq) return;
      const code = codeOf(error);
      this._loadedOnce = false;
      if (code === 'FORBIDDEN' || code === 'NOT_FAMILY_MEMBER') {
        this.setData({ loading: false, listLoading: false, denied: true, error: false, items: [] });
      } else {
        this.setData({
          loading: false,
          listLoading: false,
          denied: false,
          error: true,
          errorTitle: '加载失败',
          errorText: messageOf(code),
          items: [],
        });
      }
    }
  },

  /** 加载下一页并追加（去重、防连点） */
  async loadMore() {
    if (
      this.data.loading ||
      this.data.listLoading ||
      this.data.loadingMore ||
      this.data.error ||
      this.data.denied ||
      !this.data.hasMore
    ) {
      return;
    }
    const nextPage = this.data.page + 1;
    const seq = (this._seq += 1);
    this.setData({ loadingMore: true });
    try {
      const res = await this.fetchPage(nextPage);
      if (seq !== this._seq) return;
      const more = this.decorate((res && res.items) || []);
      const existing = this.data.items || [];
      const seen = {};
      existing.forEach((it) => {
        seen[String(it.dishId)] = true;
      });
      const appended = more.filter((it) => !seen[String(it.dishId)]);
      const categories = ((res && res.categories) || []).map((c) => ({
        name: c.name,
        count: c.count,
      }));
      const allCount = categories.reduce((sum, c) => sum + (Number(c.count) || 0), 0);
      this.setData({
        items: existing.concat(appended),
        page: Number(res && res.page) || nextPage,
        hasMore: !!(res && res.hasMore),
        total: Number(res && res.total) || this.data.total,
        categories: categories.length ? categories : this.data.categories,
        allCount: categories.length ? allCount : this.data.allCount,
        loadingMore: false,
      });
      this.resolveImages(appended);
    } catch (error) {
      if (seq !== this._seq) return;
      this.setData({ loadingMore: false });
      wx.showToast({ title: messageOf(codeOf(error)), icon: 'none' });
    }
  },

  /** 逐项换取短时签名 URL；单条失败仅保留首字占位，不阻断列表渲染 */
  resolveImages(items) {
    (items || []).forEach((item) => {
      if (!item.imageUrl) return;
      const dishId = item.dishId;
      const path = item.imageUrl;
      signDishImage(path)
        .then((url) => {
          if (!url) return;
          this.applySignedImage(dishId, path, url);
        })
        .catch(() => {
          // 签名失败：保留首字占位
        });
    });
  },

  applySignedImage(dishId, path, url) {
    const list = this.data.items || [];
    for (let i = 0; i < list.length; i += 1) {
      if (String(list[i].dishId) === String(dishId) && list[i].imageUrl === path) {
        const patch = {};
        patch['items[' + i + '].imageDisplayUrl'] = url;
        patch['items[' + i + '].imageFailed'] = false;
        this.setData(patch);
        return;
      }
    }
  },

  onImageError(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0) return;
    const patch = {};
    patch['items[' + index + '].imageFailed'] = true;
    patch['items[' + index + '].imageDisplayUrl'] = '';
    this.setData(patch);
  },

  onRetry() {
    this.loadDishes();
  },

  onCategoryTap(event) {
    const name = (event.currentTarget.dataset.name || '').trim();
    if (name === this.data.activeCategory && !this.data.error && !this.data.denied) return;
    this.clearSearchTimer();
    const query = String(this.data.keyword || '').trim();
    this.setData({ activeCategory: name, query });
    this.loadDishes();
  },

  onSearchInput(event) {
    const keyword = (event.detail && event.detail.value) || '';
    this.setData({ keyword });
    this.clearSearchTimer();
    this._searchTimer = setTimeout(() => {
      this._searchTimer = null;
      const query = String(this.data.keyword || '').trim();
      if (query === this.data.query) return;
      this.setData({ query });
      this.loadDishes();
    }, SEARCH_DEBOUNCE_MS);
  },

  onSearchConfirm() {
    this.clearSearchTimer();
    const query = String(this.data.keyword || '').trim();
    if (query === this.data.query) return;
    this.setData({ query });
    this.loadDishes();
  },

  onClearSearch() {
    this.clearSearchTimer();
    this.setData({ keyword: '', query: '' });
    this.loadDishes();
  },

  onClearFilters() {
    this.clearSearchTimer();
    this.setData({ keyword: '', query: '', activeCategory: '' });
    this.loadDishes();
  },

  onLoadMoreTap() {
    this.loadMore();
  },

  onReachBottom() {
    this.loadMore();
  },

  async onPullDownRefresh() {
    if (this.data.familyId) {
      this.clearSearchTimer();
      const query = String(this.data.keyword || '').trim();
      if (query !== this.data.query) this.setData({ query });
      await this.loadDishes();
    }
    wx.stopPullDownRefresh();
  },

  onGoAdd() {
    if (!this.data.isOwner) return;
    wx.navigateTo({ url: '/pages/dish/edit?familyId=' + this.data.familyId });
  },

  onOpenDish(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: '/pages/dish/detail?dishId=' + id });
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onBack() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) {
      wx.navigateBack();
    } else {
      wx.reLaunch({ url: '/pages/index/index' });
    }
  },
});
