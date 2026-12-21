// P-10 聚餐菜单管理（F-22/F-23 菜单列表、快照详情、移出、同步最新、首单后冻结态、新增菜入口）
// 路由：/pages/meal/menu?mealId=<id>
// 契约：docs/S3_菜单快照与锁定_接口契约_v1.0.md §3.4 list_meal_menu / §3.2 remove / §3.3 sync / §2.2 冻结语义 / §2.3 权限
// 只调用契约 RPC；图片短签调用 utils/storage.js signDishImage；所有 RPC 失败用 messageOf 提示。
const { initialOf } = require('../../utils/format');

// ===== 纯函数（可被 tests/unit/s3-menu-*.test.js 直接 require；rpc/storage 延迟加载避免 Node 环境触发 wx 依赖）=====

function durationTextOf(value) {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return '约 ' + num + ' 分钟';
}

/** 步骤快照归一化：按 order 升序、只读展示字段（不做编辑） */
function buildSteps(rawSteps) {
  const list = Array.isArray(rawSteps) ? rawSteps.slice() : [];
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

/**
 * 权限 / 冻结态按钮可见性（契约 §2.2 / §2.3）。
 * canManage 由后端 list_meal_menu 计算（owner 或家庭 owner 且 status=open），此处只读用。
 */
function computeMenuFlags(res) {
  const r = res || {};
  const canManage = r.canManage === true;
  const menuLocked = r.menuLocked === true;
  const status = r.status || '';
  return {
    canManage,
    menuLocked,
    status,
    canAdd: canManage, // owner 且 open：可新增新菜（menuLocked 后仍可加尚未关联的菜）
    canEditItems: canManage && !menuLocked, // 已有菜移出/同步：仅 open 且未锁
    showLockNotice: canManage && menuLocked, // 明确提示「已点单，菜单已锁定，仅可新增新菜」
    readOnly: !canManage, // 只读成员：全部操作隐藏
  };
}

/** 菜单项展示归一化：标签 / 忌口 / 份数 / 步骤 / 图片占位 / 展开态 */
function decorateMenuItems(items) {
  return (items || []).map((item, index) => {
    const steps = buildSteps(item && item.steps);
    return Object.assign({}, item, {
      idx: index,
      tags: Array.isArray(item && item.tags) ? item.tags : [],
      dietaryTags: Array.isArray(item && item.dietaryTags) ? item.dietaryTags : [],
      standardServings: Number(item && item.standardServings) || 1,
      orderedQty: Number(item && item.orderedQty) || 0,
      steps,
      stepCount: steps.length,
      initial: initialOf(item && item.name),
      imageUrl: (item && item.imageUrl) || '',
      imageDisplayUrl: '',
      imageFailed: false,
      expanded: false,
    });
  });
}

/** 已点总份数（全部成员聚合，后端 orderedQty 已给，此处仅前端展示求和） */
function sumOrderedQty(items) {
  return (items || []).reduce((sum, it) => sum + (Number(it && it.orderedQty) || 0), 0);
}

const helpers = { durationTextOf, buildSteps, computeMenuFlags, decorateMenuItems, sumOrderedQty };
if (typeof module !== 'undefined' && module.exports) module.exports = helpers;

// ===== 云服务依赖：延迟加载，避免 Node 单测 require 时触发 wx 依赖 =====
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
    return {
      denied: true,
      errorTitle: '无法查看菜单',
      errorText: '你不在该聚餐中或没有查看权限，请通过聚餐卡片加入后再试。',
    };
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
      missing: false,
      loading: true,
      error: false,
      denied: false,
      errorTitle: '加载失败',
      errorText: '',
      items: [],
      totalOrdered: 0,
      canManage: false,
      menuLocked: false,
      canAdd: false,
      canEditItems: false,
      showLockNotice: false,
      readOnly: true,
      status: '',
      acting: false,
      actingDishId: 0,
    },

    onLoad(query) {
      this._seq = 0;
      const mealId = Number((query && query.mealId) || 0);
      if (!mealId || !Number.isInteger(mealId) || mealId < 1) {
        this.setData({ mealId: 0, missing: true, loading: false });
        return;
      }
      this.setData({ mealId, missing: false });
    },

    onShow() {
      if (this.data.mealId) this.loadMenu();
    },

    async onPullDownRefresh() {
      if (this.data.mealId) {
        try {
          await this.loadMenu();
        } finally {
          wx.stopPullDownRefresh();
        }
      } else {
        wx.stopPullDownRefresh();
      }
    },

    async loadMenu() {
      if (!this.data.mealId) return;
      const seq = (this._seq += 1);
      this.setData({ loading: true, error: false, denied: false, errorText: '' });
      try {
        const res = await rpcMod().rpc('list_meal_menu', { p_meal_id: this.data.mealId });
        if (seq !== this._seq) return;
        const flags = computeMenuFlags(res);
        const items = decorateMenuItems((res && res.items) || []);
        this.setData(
          Object.assign({}, flags, {
            loading: false,
            error: false,
            denied: false,
            items,
            totalOrdered: sumOrderedQty(items),
          })
        );
        this.resolveImages(items, seq);
      } catch (error) {
        if (seq !== this._seq) return;
        const meta = errorState(rpcMod().codeOf(error));
        this.setData(
          Object.assign({}, meta, {
            loading: false,
            error: true,
            denied: meta.denied,
            items: [],
            totalOrdered: 0,
          })
        );
      }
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
            const list = this.data.items || [];
            if (!list[idx] || list[idx].imageUrl !== path) return;
            const patch = {};
            patch['items[' + idx + '].imageDisplayUrl'] = url;
            patch['items[' + idx + '].imageFailed'] = false;
            this.setData(patch);
          })
          .catch(() => {
            // 签名失败：保留首字占位，不阻断渲染
          });
      });
    },

    onImageError(event) {
      const idx = Number(event.currentTarget.dataset.idx);
      if (!Number.isInteger(idx) || idx < 0) return;
      const patch = {};
      patch['items[' + idx + '].imageFailed'] = true;
      patch['items[' + idx + '].imageDisplayUrl'] = '';
      this.setData(patch);
    },

    onToggleSteps(event) {
      const idx = Number(event.currentTarget.dataset.idx);
      const cur = this.data.items[idx];
      if (!cur) return;
      const patch = {};
      patch['items[' + idx + '].expanded'] = !cur.expanded;
      this.setData(patch);
    },

    onGoAdd() {
      if (!this.data.canAdd) return;
      wx.navigateTo({ url: '/pages/meal/dish-picker?mealId=' + this.data.mealId });
    },

    onSync(event) {
      if (!this.data.canEditItems || this.data.acting) return;
      const dishId = Number(event.currentTarget.dataset.dishId);
      const name = event.currentTarget.dataset.name || '这道菜';
      if (!dishId) return;
      wx.showModal({
        title: '同步最新',
        content: '将「' + name + '」的菜单快照更新为菜品库当前内容（配料、步骤、图片等）。已点份数不受影响。',
        confirmText: '同步',
        confirmColor: '#c8502a',
        success: (res) => {
          if (res.confirm) this.doSync(dishId);
        },
      });
    },

    async doSync(dishId) {
      this.setData({ acting: true, actingDishId: dishId });
      try {
        await rpcMod().rpc('sync_meal_dish_snapshot', { p_meal_id: this.data.mealId, p_dish_id: dishId });
        wx.showToast({ title: '已同步最新', icon: 'success' });
        await this.loadMenu();
      } catch (error) {
        wx.showToast({ title: rpcMod().messageOf(rpcMod().codeOf(error)), icon: 'none' });
        await this.loadMenu();
      } finally {
        this.setData({ acting: false, actingDishId: 0 });
      }
    },

    onRemove(event) {
      if (!this.data.canEditItems || this.data.acting) return;
      const dishId = Number(event.currentTarget.dataset.dishId);
      const name = event.currentTarget.dataset.name || '这道菜';
      if (!dishId) return;
      wx.showModal({
        title: '移出菜单',
        content: '将「' + name + '」从本餐菜单移出。已点份数与历史订单保留，不受影响。',
        confirmText: '移出',
        confirmColor: '#b83a1f',
        success: (res) => {
          if (res.confirm) this.doRemove(dishId);
        },
      });
    },

    async doRemove(dishId) {
      this.setData({ acting: true, actingDishId: dishId });
      try {
        await rpcMod().rpc('remove_meal_dish', { p_meal_id: this.data.mealId, p_dish_id: dishId });
        wx.showToast({ title: '已移出', icon: 'success' });
        await this.loadMenu();
      } catch (error) {
        wx.showToast({ title: rpcMod().messageOf(rpcMod().codeOf(error)), icon: 'none' });
        await this.loadMenu();
      } finally {
        this.setData({ acting: false, actingDishId: 0 });
      }
    },

    onRetry() {
      this.loadMenu();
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
}
