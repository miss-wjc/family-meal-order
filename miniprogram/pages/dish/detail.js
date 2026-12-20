// P-09 菜品详情（F-18 菜品完整信息 + 标准步骤只读；Owner 的编辑/步骤/删除入口）
// 路由：/pages/dish/detail?dishId=<id>
// 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（内部 v1.1）§3.2 / §3.5 / §五.5 / §五.8；
// 图片签名只读调用 utils/storage.js signDishImage，失败回退首字占位；埋点复用 utils/analytics.js。
const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { initialOf, formatDateTime } = require('../../utils/format');
const { signDishImage } = require('../../utils/storage');
const { track } = require('../../utils/analytics');
const { difficultyLabel, AS_NEEDED } = require('../../utils/dish-validate');

function ingredientAmountText(row) {
  const amount = row && row.amount;
  const unit = (row && row.unit) || '';
  if (amount === AS_NEEDED || unit === AS_NEEDED) return AS_NEEDED;
  if (amount === null || amount === undefined || amount === '') return unit ? '0 ' + unit : '0';
  return unit ? amount + ' ' + unit : String(amount);
}

function durationTextOf(value) {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return '约 ' + num + ' 分钟';
}

function buildSteps(rawSteps) {
  const list = Array.isArray(rawSteps) ? rawSteps.slice() : [];
  // 按 order 升序编号
  list.sort((a, b) => (Number(a && a.order) || 0) - (Number(b && b.order) || 0));
  return list.map((s, i) => ({
    key: 'step' + i,
    no: i + 1,
    text: (s && s.text) || '',
    durationText: durationTextOf(s && s.durationMin),
    tip: (s && s.tip) || '',
    imageUrl: (s && s.imageUrl) || '',
    imageDisplayUrl: '',
    imageFailed: false,
  }));
}

Page({
  data: {
    dishId: 0,
    missing: false,
    loading: true,
    error: false,
    errorText: '',
    denied: false,
    gone: false,
    goneTitle: '',
    goneText: '',
    dish: null,
    familyId: 0,
    canEdit: false,
    isOwner: false,
    initial: '菜',
    imageDisplayUrl: '',
    imageFailed: false,
    ingredients: [],
    steps: [],
    difficultyText: '',
    updatedAtText: '',
    deleting: false,
  },

  onLoad(query) {
    this._seq = 0;
    const dishId = Number((query && query.dishId) || 0);
    if (!dishId || !Number.isInteger(dishId) || dishId < 1) {
      this.setData({ dishId: 0, missing: true, loading: false });
      return;
    }
    this.setData({ dishId, missing: false });
  },

  onShow() {
    // 每次曝光重新拉取并重新解析签名 URL（返回时刷新）
    if (!this.data.dishId) return;
    this.loadDetail();
  },

  async loadDetail() {
    if (!this.data.dishId) return;
    const seq = (this._seq += 1);
    this.setData({
      loading: true,
      error: false,
      errorText: '',
      denied: false,
      gone: false,
      imageDisplayUrl: '',
      imageFailed: false,
    });
    try {
      const res = await rpc('get_dish_detail', { p_dish_id: this.data.dishId });
      if (seq !== this._seq) return;
      const dish = (res && res.dish) || null;
      if (!dish) {
        this.showGone('notfound');
        return;
      }
      const viewer = (res && res.viewer) || {};
      const steps = buildSteps(dish.steps);
      const ingredients = (Array.isArray(dish.ingredients) ? dish.ingredients : []).map((r, i) => ({
        key: 'ing' + i,
        name: (r && r.name) || '',
        amountText: ingredientAmountText(r),
      }));
      const viewDish = {
        dishId: dish.dishId,
        familyId: dish.familyId,
        name: dish.name || '',
        category: dish.category || '',
        tags: Array.isArray(dish.tags) ? dish.tags : [],
        dietaryTags: Array.isArray(dish.dietaryTags) ? dish.dietaryTags : [],
        standardServings: dish.standardServings || 1,
        cookware: dish.cookware || '',
        difficulty: dish.difficulty || '',
        imageUrl: dish.imageUrl || '',
        version: dish.version,
        updatedAt: dish.updatedAt || '',
      };
      this.setData({
        loading: false,
        dish: viewDish,
        familyId: dish.familyId || 0,
        canEdit: viewer.canEdit === true,
        isOwner: viewer.isOwner === true,
        initial: initialOf(viewDish.name),
        imageDisplayUrl: '',
        imageFailed: false,
        ingredients,
        steps,
        difficultyText: dish.difficulty ? difficultyLabel(dish.difficulty) : '',
        updatedAtText: formatDateTime(dish.updatedAt),
      });
      if (viewDish.imageUrl) this.resolveDishImage(viewDish.imageUrl, seq);
      this.resolveStepImages(steps, seq);
      // 埋点：加载成功且 steps.length > 0，每次页面曝光（onShow 加载）只报一次
      if (steps.length > 0) {
        try {
          track('step_view', {
            result: 'ok',
            dishId: viewDish.dishId || this.data.dishId,
            stepCount: steps.length,
            source: 'dish_detail',
          });
        } catch (error) {
          // 埋点失败不阻断
        }
      }
    } catch (error) {
      if (seq !== this._seq) return;
      const code = codeOf(error);
      if (code === 'FORBIDDEN' || code === 'NOT_FAMILY_MEMBER') {
        this.setData({ loading: false, denied: true, dish: null });
        return;
      }
      if (code === 'DISH_NOT_FOUND') {
        this.showGone('notfound');
        return;
      }
      if (code === 'DISH_DELETED') {
        this.showGone('deleted');
        return;
      }
      this.setData({
        loading: false,
        error: true,
        errorText: messageOf(code),
        dish: null,
      });
    }
  },

  showGone(kind) {
    const deleted = kind === 'deleted';
    this.setData({
      loading: false,
      error: false,
      denied: false,
      gone: true,
      dish: null,
      goneTitle: deleted ? '菜品已被删除' : '菜品不存在',
      goneText: deleted
        ? '该菜品已被删除，无法查看；已写入聚餐的菜单快照与采购清单不受影响。'
        : '这道菜可能已被删除或链接有误，无法查看。',
    });
  },

  resolveDishImage(path, seq) {
    signDishImage(path)
      .then((url) => {
        if (seq !== this._seq || !url) return;
        if (!this.data.dish || this.data.dish.imageUrl !== path) return;
        this.setData({ imageDisplayUrl: url, imageFailed: false });
      })
      .catch(() => {
        // 签名失败：保留首字占位
      });
  },

  resolveStepImages(steps, seq) {
    (steps || []).forEach((step, index) => {
      if (!step.imageUrl) return;
      signDishImage(step.imageUrl)
        .then((url) => {
          if (seq !== this._seq || !url) return;
          const list = this.data.steps || [];
          if (!list[index] || list[index].imageUrl !== step.imageUrl) return;
          const patch = {};
          patch['steps[' + index + '].imageDisplayUrl'] = url;
          patch['steps[' + index + '].imageFailed'] = false;
          this.setData(patch);
        })
        .catch(() => {
          // 步骤图签名失败：不显示图片
        });
    });
  },

  onDishImageError() {
    this.setData({ imageFailed: true, imageDisplayUrl: '' });
  },

  onStepImageError(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0) return;
    const patch = {};
    patch['steps[' + index + '].imageFailed'] = true;
    patch['steps[' + index + '].imageDisplayUrl'] = '';
    this.setData(patch);
  },

  onRetry() {
    this.loadDetail();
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

  // ===== Owner 操作（仅 viewer.canEdit === true 显示入口） =====

  onEditDish() {
    if (!this.data.canEdit || !this.data.dish) return;
    const familyId = this.data.dish.familyId || this.data.familyId;
    const dishId = this.data.dish.dishId || this.data.dishId;
    wx.navigateTo({ url: '/pages/dish/edit?familyId=' + familyId + '&dishId=' + dishId });
  },

  onEditSteps() {
    if (!this.data.canEdit) return;
    const dishId = (this.data.dish && this.data.dish.dishId) || this.data.dishId;
    wx.navigateTo({ url: '/pages/dish/steps?dishId=' + dishId });
  },

  onDelete() {
    if (!this.data.canEdit || this.data.deleting) return;
    const name = (this.data.dish && this.data.dish.name) || '这道菜';
    wx.showModal({
      title: '删除菜品',
      content: '删除「' + name + '」后将从菜品库隐藏（软删除），已写入聚餐的菜单快照与采购清单不受影响。确定删除吗？',
      confirmText: '删除',
      cancelText: '取消',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) this.doDelete();
      },
    });
  },

  async doDelete() {
    if (!this.data.canEdit || this.data.deleting) return;
    this.setData({ deleting: true });
    let leaving = false;
    try {
      await rpc('delete_dish', { p_dish_id: this.data.dishId });
      wx.showToast({ title: '已删除', icon: 'success' });
      leaving = true;
      setTimeout(() => this.leaveAfterDelete(), 400);
    } catch (error) {
      const code = codeOf(error);
      if (code === 'DISH_DELETED' || code === 'DISH_NOT_FOUND') {
        // 已被删除：同样提示后返回
        wx.showToast({ title: messageOf(code), icon: 'none' });
        leaving = true;
        setTimeout(() => this.leaveAfterDelete(), 400);
      } else {
        // FORBIDDEN / 其他错误：toast 后保留在当前页（deleting 复位）
        wx.showToast({ title: messageOf(code), icon: 'none' });
      }
    } finally {
      if (!leaving) this.setData({ deleting: false });
    }
  },

  leaveAfterDelete() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    if (this.data.familyId) {
      wx.redirectTo({ url: '/pages/dish/library?familyId=' + this.data.familyId });
      return;
    }
    wx.reLaunch({ url: '/pages/index/index' });
  },
});
