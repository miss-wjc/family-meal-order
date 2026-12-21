// P-11 菜品选择（从家庭菜品库勾选加入聚餐菜单；复用 list_dishes 分页/分类/搜索）
// 路由：/pages/meal/dish-picker?mealId=<id>
// 契约：docs/S3_菜单快照与锁定_接口契约_v1.0.md §3.1 add_meal_dish / §3.4 list_meal_menu；
//       list_dishes / get_meal_detail 见 S1/S2 契约（主食只读复用，不修改）。
// 只调用契约 RPC；已在菜单中的菜置灰不可重复添加；图片短签调用 utils/storage.js signDishImage。
const { initialOf } = require('../../utils/format');

const SEARCH_DEBOUNCE_MS = 300;

// ===== 纯函数（可被 tests/unit/s3-menu-*.test.js 直接 require；rpc/storage 延迟加载避免 Node 环境触发 wx 依赖）=====

/** 已在菜单中的 dishId 集合（来自 list_meal_menu 的 items.dishId） */
function buildExistingSet(items) {
  const set = Object.create(null);
  (items || []).forEach((item) => {
    if (item && item.dishId !== undefined && item.dishId !== null) set[String(item.dishId)] = true;
  });
  return set;
}

/** 选菜页项归一化：标记是否已在菜单、首字占位、标签 */
function decoratePickerItems(items, existingSet) {
  const set = existingSet || Object.create(null);
  return (items || []).map((item, index) => {
    const inMenu = !!set[String(item && item.dishId)];
    return Object.assign({}, item, {
      idx: index,
      inMenu,
      tags: Array.isArray(item && item.tags) ? item.tags : [],
      dietaryTags: Array.isArray(item && item.dietaryTags) ? item.dietaryTags : [],
      standardServings: Number(item && item.standardServings) || 1,
      stepCount: Number(item && item.stepCount) || 0,
      imageUrl: (item && item.imageUrl) || '',
      initial: initialOf(item && item.name),
      imageDisplayUrl: '',
      imageFailed: false,
    });
  });
}

/** 后端 list_meal_menu 的权限/冻结态：选菜页只关心能否管理（Owner + open）；menuLocked 不阻止加新菜 */
function computePickerFlags(res) {
  const r = res || {};
  return {
    canManage: r.canManage === true,
    menuLocked: r.menuLocked === true,
    status: r.status || '',
  };
}

const helpers = { buildExistingSet, decoratePickerItems, computePickerFlags };
if (typeof module !== 'undefined' && module.exports) module.exports = helpers;

// ===== 云服务依赖：延迟加载 =====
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
  if (code === 'FORBIDDEN' || code === 'NOT_MEAL_MEMBER' || code === 'REMOVED') {
    return { denied: true, errorTitle: '无法选菜', errorText: '你不在该聚餐中或没有管理权限，请通过聚餐发起人添加菜品。' };
  }
  if (code === 'MEAL_NOT_FOUND' || code === 'MEAL_DELETED') {
    return { denied: true, errorTitle: '聚餐不存在或已被删除', errorText: '该聚餐可能已被发起人删除。' };
  }
  return { denied: false, errorTitle: '加载失败', errorText: rpcMod().messageOf(code) };
}

if (typeof Page === 'function') {
  Page({
    data: {
      mealId: 0,
      familyId: 0,
      missing: false,
      loading: true,
      error: false,
      denied: false,
      errorTitle: '加载失败',
      errorText: '',
      canManage: false,
      menuLocked: false,
      existingCount: 0,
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
      adding: false,
    },

    onLoad(query) {
      this._seq = 0;
      this._searchTimer = null;
      this._loadedOnce = false;
      this._existingSet = Object.create(null);
      const mealId = Number((query && query.mealId) || 0);
      if (!mealId || !Number.isInteger(mealId) || mealId < 1) {
        this.setData({ mealId: 0, missing: true, loading: false });
        return;
      }
      this.setData({ mealId, missing: false });
    },

    onShow() {
      if (this.data.mealId) this.prepare();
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

    /** 先读菜单拿已在菜单菜品 + familyId（拿不到再读 get_meal_detail），再拉菜品库第一页 */
    async prepare() {
      if (!this.data.mealId) return;
      const seq = (this._seq += 1);
      this.setData({ loading: true, error: false, denied: false, errorText: '', items: [] });
      try {
        const menuRes = await rpcMod().rpc('list_meal_menu', { p_meal_id: this.data.mealId });
        if (seq !== this._seq) return;
        const flags = computePickerFlags(menuRes);
        const menuItems = (menuRes && menuRes.items) || [];
        this._existingSet = buildExistingSet(menuItems);

        // 契约 list_meal_menu 不返回 familyId；防御性读取，拿不到再用 get_meal_detail
        let familyId = Number((menuRes && menuRes.familyId) || 0);
        if (!familyId) {
          const detail = await rpcMod().rpc('get_meal_detail', { p_meal_id: this.data.mealId });
          if (seq !== this._seq) return;
          familyId = Number((detail && detail.meal && detail.meal.familyId) || 0);
        }
        if (seq !== this._seq) return;
        if (!familyId) {
          this.setData({
            loading: false,
            error: true,
            denied: false,
            errorTitle: '无法确定家庭',
            errorText: '未找到该聚餐所属家庭，请返回聚餐主页重试。',
          });
          return;
        }

        this.setData(
          Object.assign({}, flags, {
            familyId,
            existingCount: menuItems.length,
          })
        );
        await this.loadDishes(1, seq);
      } catch (error) {
        if (seq !== this._seq) return;
        const meta = errorState(rpcMod().codeOf(error));
        this.setData(
          Object.assign({}, meta, {
            loading: false,
            error: true,
            denied: meta.denied,
            items: [],
          })
        );
      }
    },

    /** 请求指定页（参数严格按 S2 契约 §3.1 list_dishes） */
    fetchPage(page) {
      return rpcMod().rpc('list_dishes', {
        p_family_id: this.data.familyId,
        p_category: this.data.activeCategory || null,
        p_query: String(this.data.query || '').trim() || null,
        p_page: page,
      });
    },

    /** 拉取菜品库第一页（进入 / 切换分类 / 搜索 / 清除筛选 / 重试共用） */
    async loadDishes(page, seqRef) {
      if (!this.data.familyId) return;
      const seq = seqRef || (this._seq += 1);
      const fullLoading = !this._loadedOnce || this.data.error || this.data.denied;
      this.setData({
        loading: fullLoading,
        listLoading: !fullLoading,
        loadingMore: false,
        error: false,
        denied: false,
        errorText: '',
        items: [],
        page: 1,
        hasMore: false,
      });
      try {
        const res = await this.fetchPage(page);
        if (seq !== this._seq) return;
        const items = decoratePickerItems((res && res.items) || [], this._existingSet);
        const categories = ((res && res.categories) || []).map((c) => ({ name: c.name, count: c.count }));
        const allCount = categories.reduce((sum, c) => sum + (Number(c.count) || 0), 0);
        this._loadedOnce = true;
        this.setData({
          loading: false,
          listLoading: false,
          items,
          categories,
          allCount,
          total: Number(res && res.total) || 0,
          page: Number(res && res.page) || 1,
          hasMore: !!(res && res.hasMore),
        });
        this.resolveImages(items, seq);
      } catch (error) {
        if (seq !== this._seq) return;
        this._loadedOnce = false;
        const meta = errorState(rpcMod().codeOf(error));
        this.setData(
          Object.assign({}, meta, {
            loading: false,
            listLoading: false,
            error: true,
            denied: meta.denied,
            items: [],
          })
        );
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
        const more = decoratePickerItems((res && res.items) || [], this._existingSet);
        const existing = this.data.items || [];
        const seen = {};
        existing.forEach((it) => {
          seen[String(it.dishId)] = true;
        });
        const appended = more.filter((it) => !seen[String(it.dishId)]);
        const categories = ((res && res.categories) || []).map((c) => ({ name: c.name, count: c.count }));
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
        this.resolveImages(appended, seq);
      } catch (error) {
        if (seq !== this._seq) return;
        this.setData({ loadingMore: false });
        wx.showToast({ title: rpcMod().messageOf(rpcMod().codeOf(error)), icon: 'none' });
      }
    },

    /** 逐项换取短时签名 URL；单条失败仅保留首字占位 */
    resolveImages(items, seq) {
      (items || []).forEach((item) => {
        if (!item.imageUrl) return;
        const dishId = item.dishId;
        const path = item.imageUrl;
        storageMod()
          .signDishImage(path)
          .then((url) => {
            if (seq !== this._seq || !url) return;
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

    /** 勾选加入菜单：已在菜单 / 无管理权限 / 添加中 一律拒绝 */
    async onAddDish(event) {
      if (!this.data.canManage || this.data.adding) return;
      const idx = Number(event.currentTarget.dataset.index);
      const item = this.data.items[idx];
      if (!item || item.inMenu) return;
      const dishId = item.dishId;
      this.setData({ adding: true });
      try {
        await rpcMod().rpc('add_meal_dish', { p_meal_id: this.data.mealId, p_dish_id: dishId });
        wx.showToast({ title: '已加入菜单', icon: 'success' });
        // 已在菜单集合补记，防重复点击
        this._existingSet[String(dishId)] = true;
        setTimeout(() => this.backToMenu(), 400);
      } catch (error) {
        wx.showToast({ title: rpcMod().messageOf(rpcMod().codeOf(error)), icon: 'none' });
        this.setData({ adding: false });
      }
    },

    backToMenu() {
      const pages = getCurrentPages();
      if (pages && pages.length > 1) {
        wx.navigateBack();
      } else {
        wx.redirectTo({ url: '/pages/meal/menu?mealId=' + this.data.mealId });
      }
    },

    onCategoryTap(event) {
      const name = (event.currentTarget.dataset.name || '').trim();
      if (name === this.data.activeCategory && !this.data.error && !this.data.denied) return;
      this.clearSearchTimer();
      const query = String(this.data.keyword || '').trim();
      this.setData({ activeCategory: name, query });
      this.loadDishes(1);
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
        this.loadDishes(1);
      }, SEARCH_DEBOUNCE_MS);
    },

    onSearchConfirm() {
      this.clearSearchTimer();
      const query = String(this.data.keyword || '').trim();
      if (query === this.data.query) return;
      this.setData({ query });
      this.loadDishes(1);
    },

    onClearSearch() {
      this.clearSearchTimer();
      this.setData({ keyword: '', query: '' });
      this.loadDishes(1);
    },

    onClearFilters() {
      this.clearSearchTimer();
      this.setData({ keyword: '', query: '', activeCategory: '' });
      this.loadDishes(1);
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
        await this.prepare();
      }
      wx.stopPullDownRefresh();
    },

    onRetry() {
      this.prepare();
    },

    onGoHome() {
      wx.reLaunch({ url: '/pages/index/index' });
    },

    onBack() {
      const pages = getCurrentPages();
      if (pages && pages.length > 1) {
        wx.navigateBack();
      } else if (this.data.mealId) {
        wx.redirectTo({ url: '/pages/meal/menu?mealId=' + this.data.mealId });
      } else {
        wx.reLaunch({ url: '/pages/index/index' });
      }
    },
  });
}
