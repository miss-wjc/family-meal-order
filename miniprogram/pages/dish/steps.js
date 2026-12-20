// P-08 菜品步骤编辑页（F-19 录入 / F-20 增删改与上移下移 / F-21 整体保存校验 + 乐观锁）
// 路由：/pages/dish/steps?dishId=<id>；契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（内部 v1.1）§2.3 / §3.2 / §3.4 / §五
// 加载策略：onShow 刷新，但「本地有未保存编辑（dirty）」时跳过刷新，绝不覆盖用户已填内容；
//           首次进入、保存成功/冲突确认刷新/无未保存编辑时由本页主动重载 get_dish_detail。
const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { track } = require('../../utils/analytics');
const sv = require('../../utils/step-validate');

const MAX_STEPS = sv.LIMITS.MAX_STEPS;

// 本地编辑数组 → 纯函数可处理的 5 键数组（去掉 key 与错误标记）
function stripSteps(steps) {
  return (steps || []).map((item) => ({
    order: item.order,
    text: item.text,
    durationMin: item.durationMin,
    tip: item.tip,
    imageUrl: item.imageUrl,
  }));
}

function durationToInput(value) {
  return value === null || value === undefined ? '' : String(value);
}

function emptyFlags() {
  return { errText: false, errDuration: false, errTip: false, errImage: false };
}

// 规范化后的步骤数组 + 平行 key 数组 → 带 key 的本地编辑项
function toEditableList(list, keys) {
  return list.map((s, i) =>
    Object.assign(
      {
        key: keys[i],
        order: i + 1,
        text: s.text === null || s.text === undefined ? '' : s.text,
        durationMin: durationToInput(s.durationMin),
        tip: s.tip === null || s.tip === undefined ? '' : s.tip,
        imageUrl: s.imageUrl === null || s.imageUrl === undefined ? '' : s.imageUrl,
      },
      emptyFlags()
    )
  );
}

Page({
  data: {
    dishId: 0,
    familyId: 0,
    loading: true,
    error: false,
    errorTitle: '加载失败',
    errorText: '',
    denied: false,
    missing: false,
    missingTitle: '',
    missingText: '',
    dish: { dishId: 0, name: '', category: '', standardServings: 1 },
    canEdit: false,
    version: 0,
    steps: [],
    dirty: false,
    saving: false,
    errorMessage: '',
    conflictNotice: '',
  },

  onLoad(query) {
    const dishId = Number((query && query.dishId) || 0);
    this._keySeq = 0;
    this._loadedOnce = false;
    if (!dishId || !Number.isInteger(dishId) || dishId < 1) {
      this.setData({
        dishId: 0,
        loading: false,
        error: true,
        errorTitle: '缺少菜品参数',
        errorText: '缺少菜品参数，请从菜品详情或菜品库重新进入。',
      });
      return;
    }
    this.setData({ dishId });
  },

  // 首次进入由 onShow 首次加载；返回本页时：无未保存编辑 → 重载最新（version 可能已变化）；有未保存编辑 → 保留本地内容不覆盖
  onShow() {
    if (!this.data.dishId || this.data.saving) return;
    if (this._loadedOnce && this.data.dirty) return;
    this.loadDetail({ silent: this._loadedOnce });
  },

  _newKey() {
    this._keySeq = (this._keySeq || 0) + 1;
    return 'k' + this._keySeq;
  },

  async loadDetail(options) {
    const silent = !!(options && options.silent);
    if (!silent) {
      this.setData({ loading: true, error: false, denied: false, missing: false });
    }
    try {
      const detail = await rpc('get_dish_detail', { p_dish_id: this.data.dishId });
      const dish = (detail && detail.dish) || {};
      const viewer = (detail && detail.viewer) || {};
      const version = Number(dish.version);
      this._loadedOnce = true;
      this._keySeq = 0;
      const list = sv.normalizeSteps(Array.isArray(dish.steps) ? dish.steps : []);
      const keys = list.map(() => this._newKey());
      const steps = toEditableList(list, keys);
      this.setData({
        loading: false,
        error: false,
        denied: false,
        missing: false,
        familyId: Number(dish.familyId || 0),
        dish: {
          dishId: Number(dish.dishId || this.data.dishId),
          name: dish.name || '',
          category: dish.category || '',
          standardServings: Number(dish.standardServings || 1),
        },
        canEdit: viewer.canEdit === true,
        version: Number.isFinite(version) ? version : 0,
        steps,
        dirty: false,
        errorMessage: '',
        conflictNotice: '',
      });
    } catch (error) {
      this._handleLoadFailure(codeOf(error));
    }
  },

  _handleLoadFailure(code) {
    if (code === 'FORBIDDEN') {
      this.setData({ loading: false, error: false, denied: true, missing: false });
      return;
    }
    if (code === 'DISH_NOT_FOUND' || code === 'DISH_DELETED') {
      this.setData({
        loading: false,
        error: false,
        denied: false,
        missing: true,
        missingTitle: code === 'DISH_DELETED' ? '菜品已被删除' : '菜品不存在',
        missingText: messageOf(code) + '，请返回菜品库查看其他菜品。',
      });
      return;
    }
    this.setData({
      loading: false,
      error: true,
      denied: false,
      missing: false,
      errorTitle: code === 'UNAUTHENTICATED' ? '登录已过期' : '加载失败',
      errorText: messageOf(code),
    });
  },

  onRetry() {
    if (!this.data.dishId) return;
    this.loadDetail();
  },

  // ===== 本地编辑（全部经 utils/step-validate.js 纯函数，不改原数组） =====

  _applyEditable(list, keys) {
    this.setData({ steps: toEditableList(list, keys), dirty: true, errorMessage: '' });
  },

  onAddStep() {
    if (this.data.saving || !this.data.canEdit) return;
    const prev = this.data.steps;
    const before = stripSteps(prev);
    const after = sv.addStep(before);
    if (after.length === before.length) {
      wx.showToast({ title: '最多添加 50 步', icon: 'none' });
      return;
    }
    const keys = prev.map((item) => item.key).concat([this._newKey()]);
    this._applyEditable(after, keys);
    const newIndex = after.length - 1;
    if (newIndex >= 2) {
      this.setData({}, () => this._scrollToStep(newIndex));
    }
  },

  onMoveUp(event) {
    this._move(Number(event.currentTarget.dataset.index), 'up');
  },

  onMoveDown(event) {
    this._move(Number(event.currentTarget.dataset.index), 'down');
  },

  _move(index, direction) {
    if (this.data.saving || !this.data.canEdit) return;
    const prev = this.data.steps;
    if (!Number.isInteger(index) || index < 0 || index >= prev.length) return;
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= prev.length) return;
    const after = sv.moveStep(stripSteps(prev), index, direction);
    const keys = prev.map((item) => item.key);
    const tmp = keys[index];
    keys[index] = keys[target];
    keys[target] = tmp;
    this._applyEditable(after, keys);
  },

  onRemoveStep(event) {
    this._remove(Number(event.currentTarget.dataset.index));
  },

  _remove(index) {
    if (this.data.saving || !this.data.canEdit) return;
    const prev = this.data.steps;
    const after = sv.removeStep(stripSteps(prev), index);
    if (after.length === prev.length) return;
    const keys = prev.map((item) => item.key);
    keys.splice(index, 1);
    this._applyEditable(after, keys);
  },

  onTextInput(event) {
    this._patchField(Number(event.currentTarget.dataset.index), 'text', (event.detail && event.detail.value) || '');
  },

  onDurationInput(event) {
    this._patchField(
      Number(event.currentTarget.dataset.index),
      'durationMin',
      event.detail && event.detail.value !== undefined && event.detail.value !== null ? String(event.detail.value) : ''
    );
  },

  onTipInput(event) {
    this._patchField(Number(event.currentTarget.dataset.index), 'tip', (event.detail && event.detail.value) || '');
  },

  // 单字段更新：updateStep 不改变顺序，key 按下标对齐；只清除本字段的行内错误标记
  _patchField(index, field, value) {
    if (this.data.saving || !this.data.canEdit) return;
    const prev = this.data.steps;
    if (!Number.isInteger(index) || index < 0 || index >= prev.length) return;
    const patch = {};
    patch[field] = value;
    const after = sv.updateStep(stripSteps(prev), index, patch);
    const flag =
      field === 'text' ? 'errText' : field === 'durationMin' ? 'errDuration' : field === 'tip' ? 'errTip' : 'errImage';
    const next = prev.map((item, i) => {
      const s = after[i];
      const merged = Object.assign({}, item, {
        order: s.order,
        text: s.text,
        durationMin: durationToInput(s.durationMin),
        tip: s.tip,
        imageUrl: s.imageUrl,
      });
      merged[flag] = false;
      return merged;
    });
    this.setData({ steps: next, dirty: true, errorMessage: '' });
  },

  _scrollToStep(index) {
    try {
      const query = this.createSelectorQuery();
      query.select('#step-' + index).boundingClientRect();
      query.selectViewport().scrollOffset();
      query.exec((res) => {
        const rect = res && res[0];
        const scroll = res && res[1];
        if (!rect || !scroll) return;
        const top = Math.max(0, rect.top + scroll.scrollTop - 24);
        wx.pageScrollTo({ scrollTop: top, duration: 200 });
      });
    } catch (error) {
      // 定位失败不影响校验提示
    }
  },

  // ===== 保存（整体提交 + 乐观锁） =====

  async onSave() {
    if (this.data.saving) return;
    if (!this.data.canEdit) return;
    const dishId = this.data.dishId;
    const normalized = sv.normalizeSteps(stripSteps(this.data.steps));
    const checked = sv.validateSteps(normalized);

    if (!checked.ok) {
      const first = checked.firstError || { index: -1, field: 'steps', code: 'INVALID_STEP_LIST' };
      const code = first.code || 'INVALID_STEP_LIST';
      // 行内错误标记 + 定位到第一个出错步骤
      const marked = this.data.steps.map((item) => Object.assign({}, item, emptyFlags()));
      checked.errors.forEach((err) => {
        if (err.index < 0 || !marked[err.index]) return;
        if (err.field === 'text') marked[err.index].errText = true;
        else if (err.field === 'durationMin') marked[err.index].errDuration = true;
        else if (err.field === 'tip') marked[err.index].errTip = true;
        else if (err.field === 'imageUrl') marked[err.index].errImage = true;
      });
      this.setData({ steps: marked, errorMessage: messageOf(code), conflictNotice: '' });
      track('step_save_fail', { result: 'fail', dishId: dishId, errCode: code });
      if (first.index >= 0) {
        this.setData({}, () => this._scrollToStep(first.index));
      }
      return;
    }

    this.setData({ saving: true, errorMessage: '' });
    try {
      const res = await rpc('save_dish_steps', {
        p_dish_id: dishId,
        p_version: this.data.version,
        p_steps: checked.value,
      });
      const newVersion = Number(res && res.version);
      const keys = this.data.steps.map((item) => item.key);
      const savedSteps = toEditableList(checked.value, keys);
      this.setData({
        saving: false,
        version: Number.isFinite(newVersion) && newVersion > 0 ? newVersion : this.data.version + 1,
        steps: savedSteps,
        dirty: false,
        errorMessage: '',
        conflictNotice: '',
      });
      wx.showToast({ title: '已保存', icon: 'success' });
    } catch (error) {
      const code = codeOf(error);
      track('step_save_fail', { result: 'fail', dishId: dishId, errCode: code });
      this.setData({ saving: false });
      await this._handleSaveFailure(code);
    }
  },

  async _handleSaveFailure(code) {
    if (code === 'VERSION_CONFLICT') {
      this.setData({ errorMessage: messageOf(code) });
      this._showConflictModal();
      return;
    }
    if (code === 'DISH_DELETED' || code === 'DISH_NOT_FOUND') {
      const title = code === 'DISH_DELETED' ? '菜品已被删除' : '菜品不存在';
      const text = messageOf(code) + '，无法继续保存步骤。';
      this.setData({
        loading: false,
        error: false,
        denied: false,
        missing: true,
        missingTitle: title,
        missingText: text,
      });
      wx.showModal({
        title: title,
        content: text,
        showCancel: false,
        confirmText: '返回菜品库',
        confirmColor: '#c8502a',
        success: () => {
          this.onBackToList();
        },
      });
      return;
    }
    if (code === 'FORBIDDEN') {
      // 保留已填内容，仅提示无权限（可能已被转让 Owner / 移出家庭）
      this.setData({ errorMessage: messageOf(code) });
      wx.showToast({ title: messageOf(code), icon: 'none' });
      return;
    }
    if (code === 'INVALID_VERSION') {
      wx.showToast({ title: '数据版本缺失，已刷新最新内容', icon: 'none' });
      this.setData({ errorMessage: '', conflictNotice: '', dirty: false });
      await this.loadDetail();
      this.setData({ errorMessage: messageOf(code) });
      return;
    }
    // 其他错误：展示文案并保留已填内容
    this.setData({ errorMessage: messageOf(code) });
    wx.showToast({ title: messageOf(code), icon: 'none' });
  },

  // VERSION_CONFLICT：弹窗让用户选择；不自动覆盖本地内容（弹窗与两个分支方法均可被自动化直接调用）
  _showConflictModal() {
    wx.showModal({
      title: '内容已被更新',
      content: '内容已被更新，请刷新查看最新',
      confirmText: '刷新最新',
      cancelText: '保留当前',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res && res.confirm) {
          this.onConflictRefresh();
        } else {
          this.onConflictKeep();
        }
      },
      fail: () => {
        this.onConflictKeep();
      },
    });
  },

  // 取消：保留本地内容与旧 version，仅展示提示条
  onConflictKeep() {
    this.setData({ conflictNotice: '内容已被更新，请刷新后再保存', errorMessage: '' });
  },

  // 确认刷新：重新拉取最新步骤与 version，覆盖本地
  async onConflictRefresh() {
    this.setData({ conflictNotice: '', errorMessage: '', dirty: false });
    await this.loadDetail();
    if (!this.data.error && !this.data.denied && !this.data.missing) {
      wx.showToast({ title: '已刷新最新内容', icon: 'success' });
    }
  },

  // ===== 导航 =====

  onBack() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) {
      wx.navigateBack();
    } else if (this.data.familyId) {
      wx.redirectTo({ url: '/pages/dish/library?familyId=' + this.data.familyId });
    } else {
      wx.reLaunch({ url: '/pages/index/index' });
    }
  },

  onBackToList() {
    if (this.data.familyId) {
      wx.redirectTo({ url: '/pages/dish/library?familyId=' + this.data.familyId });
    } else {
      this.onBack();
    }
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onGoDetail() {
    if (!this.data.dishId) return;
    wx.navigateTo({
      url: '/pages/dish/detail?dishId=' + this.data.dishId,
      fail: () => {
        wx.redirectTo({ url: '/pages/dish/detail?dishId=' + this.data.dishId });
      },
    });
  },
});
