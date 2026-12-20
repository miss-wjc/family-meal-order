// P-07 菜品编辑（新建 / 编辑；F-12 字段保存、F-13 分类、F-14 图片上传与替换、F-15 配料行、F-16 标签/忌口、F-18 步骤只读入口）
// 路由：/pages/dish/edit?familyId=<id>[&dishId=<id>]（无 dishId 为新建）
// 契约：docs/S2_菜品库与步骤_接口契约_v1.0.md（内部 v1.1）§3.2 / §3.3 / §五.4 / §五.5；
// 图片上传/签名/清理一律只读调用 utils/storage.js、文案用 utils/storage-errors.js，不自写上传/压缩/安全检查逻辑。
const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { initialOf } = require('../../utils/format');
const { pickAndUploadDishImage, signDishImage, removeStoragePaths } = require('../../utils/storage');
const { storageMessageOf, storageError } = require('../../utils/storage-errors');
const dv = require('../../utils/dish-validate');

const DEFAULT_CATEGORY = dv.LIMITS.DEFAULT_CATEGORY;
let rowSeq = 0;

function nextRowKey() {
  rowSeq += 1;
  return 'r' + rowSeq;
}

function blankRow() {
  return { key: nextRowKey(), name: '', amount: '', unit: dv.UNIT_OPTIONS[0], unitIndex: 0, asNeeded: false, error: '' };
}

function makeRow(name, amount, unit) {
  let unitIndex = dv.UNIT_OPTIONS.indexOf(unit);
  if (unitIndex < 0) unitIndex = 0;
  let amountText = '';
  if (amount === dv.AS_NEEDED) amountText = dv.AS_NEEDED;
  else if (amount !== null && amount !== undefined) amountText = String(amount);
  return {
    key: nextRowKey(),
    name: name || '',
    amount: amountText,
    unit: dv.UNIT_OPTIONS[unitIndex],
    unitIndex,
    asNeeded: amountText.trim() === dv.AS_NEEDED,
    error: '',
  };
}

/** 预设 chips + 已选（含自定义）合并为带 active 的选项列表 */
function buildTagOptions(presets, selected) {
  const list = presets.slice();
  (selected || []).forEach((name) => {
    if (list.indexOf(name) < 0) list.push(name);
  });
  return list.map((name) => ({ name, active: (selected || []).indexOf(name) >= 0 }));
}

/** 默认分类 + 既有分类（接口 categories / 当前菜品分类）去重合并 */
function mergeCategories(extra) {
  const list = dv.DEFAULT_CATEGORIES.slice();
  (extra || []).forEach((raw) => {
    const name = String(raw || '').trim();
    if (name && list.indexOf(name) < 0) list.push(name);
  });
  return list;
}

Page({
  data: {
    familyId: 0,
    dishId: 0,
    isEdit: false,
    loading: true,
    error: false,
    errorTitle: '加载失败',
    errorText: '',
    errorCanRetry: true,
    blocked: false,
    blockedKind: '',
    blockedTitle: '',
    blockedText: '',
    canEdit: false,
    familyName: '',
    version: null,
    uploading: false,
    saving: false,
    previewUrl: '',
    previewError: false,
    imageError: '',
    nameInitial: '菜',
    form: {
      name: '',
      category: '',
      standardServings: '1',
      cookware: '',
      difficulty: '',
      imageUrl: '',
      ingredients: [blankRow()],
      tags: [],
      dietaryTags: [],
    },
    categoryOptions: dv.DEFAULT_CATEGORIES.slice(),
    tagOptions: buildTagOptions(dv.TAG_PRESETS, []),
    dietaryOptions: buildTagOptions(dv.DIETARY_PRESETS, []),
    difficultyOptions: dv.DIFFICULTY_OPTIONS,
    unitOptions: dv.UNIT_OPTIONS,
    tagInput: '',
    dietaryInput: '',
    errorMessage: '',
    errorField: '',
  },

  onLoad(query) {
    this._seq = 0;
    this.originalImageUrl = '';
    const familyId = Number((query && query.familyId) || 0);
    const dishId = Number((query && query.dishId) || 0);
    const isEdit = !!(dishId && dishId > 0);
    this.setData({ familyId: familyId > 0 ? familyId : 0, dishId: isEdit ? dishId : 0, isEdit });
    if (typeof wx !== 'undefined' && wx.setNavigationBarTitle) {
      wx.setNavigationBarTitle({ title: isEdit ? '编辑菜品' : '添加菜品' });
    }
    if (!familyId || !Number.isInteger(familyId) || familyId < 1) {
      this.setData({
        loading: false,
        error: true,
        errorTitle: '缺少家庭参数',
        errorText: '请从家庭主页或菜品库重新进入。',
        errorCanRetry: false,
      });
      return;
    }
    this.loadPage();
  },

  async loadPage() {
    const seq = (this._seq += 1);
    this.setData({
      loading: true,
      error: false,
      errorText: '',
      errorMessage: '',
      errorField: '',
      blocked: false,
      blockedKind: '',
      imageError: '',
      previewUrl: '',
      previewError: false,
      uploading: false,
      saving: false,
    });
    if (this.data.isEdit) {
      await this.loadForEdit(seq);
    } else {
      await this.loadForCreate(seq);
    }
  },

  /** 编辑模式：get_dish_detail → 回填全部字段与 version；viewer.canEdit 为准 */
  async loadForEdit(seq) {
    let detail;
    try {
      detail = await rpc('get_dish_detail', { p_dish_id: this.data.dishId });
    } catch (error) {
      if (seq !== this._seq) return;
      const code = codeOf(error);
      if (code === 'FORBIDDEN') return this.showBlocked('forbidden');
      if (code === 'DISH_NOT_FOUND') return this.showBlocked('notfound');
      if (code === 'DISH_DELETED') return this.showBlocked('deleted');
      return this.showError(messageOf(code), true);
    }
    if (seq !== this._seq) return;
    const dish = (detail && detail.dish) || null;
    const viewer = (detail && detail.viewer) || {};
    if (!dish) return this.showBlocked('notfound');
    if (!viewer.canEdit) {
      this.setData({
        loading: false,
        canEdit: false,
        version: dish.version,
        familyId: dish.familyId || this.data.familyId,
      });
      return this.showBlocked('readonly');
    }

    const rowsRaw = Array.isArray(dish.ingredients) && dish.ingredients.length ? dish.ingredients : [null];
    const ingredients = rowsRaw.map((r) => (r ? makeRow(r.name, r.amount, r.unit) : blankRow()));
    const tagsRes = dv.normalizeTags(dish.tags);
    const dietaryRes = dv.normalizeTags(dish.dietaryTags);
    const tags = tagsRes.ok ? tagsRes.value : [];
    const dietaryTags = dietaryRes.ok ? dietaryRes.value : [];
    const form = {
      name: dish.name || '',
      category: dish.category || '',
      standardServings: String(dish.standardServings || 1),
      cookware: dish.cookware || '',
      difficulty: dv.DIFFICULTY_VALUES.indexOf(dish.difficulty) >= 0 ? dish.difficulty : '',
      imageUrl: dish.imageUrl || '',
      ingredients,
      tags,
      dietaryTags,
    };
    this.originalImageUrl = form.imageUrl;
    this.setData({
      loading: false,
      canEdit: true,
      familyId: dish.familyId || this.data.familyId,
      version: dish.version,
      form,
      nameInitial: initialOf(form.name),
      categoryOptions: mergeCategories([form.category]),
      tagOptions: buildTagOptions(dv.TAG_PRESETS, tags),
      dietaryOptions: buildTagOptions(dv.DIETARY_PRESETS, dietaryTags),
    });
    this.signPreview(form.imageUrl, seq);
    this.fetchCategories(seq);
  },

  /** 新建模式：list_dishes 第 1 页取 viewer.isOwner / familyName / categories；非 Owner 阻断 */
  async loadForCreate(seq) {
    let res;
    try {
      res = await rpc('list_dishes', {
        p_family_id: this.data.familyId,
        p_category: null,
        p_query: null,
        p_page: 1,
      });
    } catch (error) {
      if (seq !== this._seq) return;
      const code = codeOf(error);
      if (code === 'FORBIDDEN' || code === 'NOT_FAMILY_MEMBER') return this.showBlocked('forbidden');
      return this.showError(messageOf(code), true);
    }
    if (seq !== this._seq) return;
    const viewer = (res && res.viewer) || {};
    if (!viewer.isOwner) {
      this.setData({ loading: false, canEdit: false, familyName: (res && res.familyName) || '' });
      return this.showBlocked('createDenied');
    }
    const names = ((res && res.categories) || []).map((c) => c.name);
    const form = this.data.form;
    if (!form.ingredients || !form.ingredients.length) form.ingredients = [blankRow()];
    this.originalImageUrl = '';
    this.setData({
      loading: false,
      canEdit: true,
      familyName: (res && res.familyName) || '',
      version: null,
      form,
      nameInitial: initialOf(form.name),
      categoryOptions: mergeCategories(names),
    });
  },

  /** 编辑模式补充获取接口既有分类（失败不影响表单） */
  fetchCategories(seq) {
    rpc('list_dishes', {
      p_family_id: this.data.familyId,
      p_category: null,
      p_query: null,
      p_page: 1,
    })
      .then((res) => {
        if (seq !== this._seq) return;
        const names = ((res && res.categories) || []).map((c) => c.name);
        this.setData({
          familyName: (res && res.familyName) || this.data.familyName,
          categoryOptions: mergeCategories(names.concat([this.data.form.category])),
        });
      })
      .catch(() => {});
  },

  /** 当前图：path → 签名 URL；失败/空保留首字占位 */
  signPreview(path, seq) {
    if (!path) {
      this.setData({ previewUrl: '', previewError: false });
      return;
    }
    signDishImage(path)
      .then((url) => {
        if (seq !== this._seq || this.data.form.imageUrl !== path) return;
        this.setData({ previewUrl: url || '', previewError: !url });
      })
      .catch(() => {
        if (seq !== this._seq || this.data.form.imageUrl !== path) return;
        this.setData({ previewUrl: '', previewError: true });
      });
  },

  showBlocked(kind) {
    const map = {
      readonly: {
        title: '仅家庭 Owner 可编辑菜品',
        text: '你可以查看菜品详情；如需修改菜品信息，请联系家庭 Owner。',
      },
      createDenied: {
        title: '仅家庭 Owner 可添加菜品',
        text: '你可以浏览菜品库；添加或修改菜品请联系家庭 Owner。',
      },
      forbidden: {
        title: '你不在该家庭',
        text: '你可能已被移出或已退出该家庭，无法编辑菜品。',
      },
      notfound: {
        title: '菜品不存在',
        text: '这道菜可能已被删除或链接有误，无法继续编辑。',
      },
      deleted: {
        title: '菜品已被删除',
        text: '该菜品已被删除，无法继续编辑。',
      },
    };
    const info = map[kind] || map.notfound;
    this.setData({
      loading: false,
      error: false,
      blocked: true,
      blockedKind: kind,
      blockedTitle: info.title,
      blockedText: info.text,
    });
  },

  showError(text, canRetry) {
    this.setData({
      loading: false,
      blocked: false,
      error: true,
      errorTitle: '加载失败',
      errorText: text,
      errorCanRetry: canRetry !== false,
    });
  },

  onRetry() {
    if (!this.data.familyId) return;
    this.loadPage();
  },

  // ===== 表单字段 =====

  onFieldInput(event) {
    const field = event.currentTarget.dataset.field;
    const value = (event.detail && event.detail.value) || '';
    if (!field) return;
    const patch = { errorMessage: '', errorField: '' };
    patch['form.' + field] = value;
    if (field === 'name') patch.nameInitial = initialOf(value);
    this.setData(patch);
  },

  onServingsInput(event) {
    const value = (event.detail && event.detail.value) || '';
    this.setData({ 'form.standardServings': value, errorMessage: '', errorField: '' });
  },

  stepServings(delta) {
    const cur = Number(String(this.data.form.standardServings || '').trim());
    const base = Number.isInteger(cur)
      ? Math.min(dv.LIMITS.SERVINGS_MAX, Math.max(dv.LIMITS.SERVINGS_MIN, cur))
      : 1;
    const next = Math.min(dv.LIMITS.SERVINGS_MAX, Math.max(dv.LIMITS.SERVINGS_MIN, base + delta));
    this.setData({ 'form.standardServings': String(next), errorMessage: '', errorField: '' });
  },

  onServingsMinus() {
    this.stepServings(-1);
  },

  onServingsPlus() {
    this.stepServings(1);
  },

  onDifficultyTap(event) {
    const value = event.currentTarget.dataset.value || '';
    this.setData({ 'form.difficulty': value, errorMessage: '', errorField: '' });
  },

  onCategoryTap(event) {
    const name = (event.currentTarget.dataset.name || '').trim();
    this.setData({ 'form.category': name, errorMessage: '', errorField: '' });
  },

  // ===== 配料动态行 =====

  onIngredientInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const part = event.currentTarget.dataset.part;
    const value = (event.detail && event.detail.value) || '';
    const rows = this.data.form.ingredients || [];
    if (!Number.isInteger(index) || index < 0 || index >= rows.length) return;
    if (part !== 'name' && part !== 'amount') return;
    const patch = { errorMessage: '', errorField: '' };
    patch['form.ingredients[' + index + '].' + part] = value;
    patch['form.ingredients[' + index + '].error'] = '';
    if (part === 'amount') {
      patch['form.ingredients[' + index + '].asNeeded'] = String(value).trim() === dv.AS_NEEDED;
    }
    this.setData(patch);
  },

  onUnitChange(event) {
    const index = Number(event.currentTarget.dataset.index);
    const unitIndex = Number(event.detail && event.detail.value);
    const rows = this.data.form.ingredients || [];
    if (!Number.isInteger(index) || index < 0 || index >= rows.length) return;
    if (!Number.isInteger(unitIndex) || !dv.UNIT_OPTIONS[unitIndex]) return;
    const patch = { errorMessage: '', errorField: '' };
    patch['form.ingredients[' + index + '].unit'] = dv.UNIT_OPTIONS[unitIndex];
    patch['form.ingredients[' + index + '].unitIndex'] = unitIndex;
    patch['form.ingredients[' + index + '].error'] = '';
    this.setData(patch);
  },

  onAddIngredient() {
    const rows = (this.data.form.ingredients || []).slice();
    if (rows.length >= dv.LIMITS.INGREDIENT_MAX_ROWS) {
      wx.showToast({ title: '配料最多 50 行', icon: 'none' });
      return;
    }
    rows.push(blankRow());
    this.setData({ 'form.ingredients': rows, errorMessage: '', errorField: '' });
  },

  onRemoveIngredient(event) {
    const index = Number(event.currentTarget.dataset.index);
    const rows = (this.data.form.ingredients || []).slice();
    if (!Number.isInteger(index) || index < 0 || index >= rows.length) return;
    rows.splice(index, 1);
    if (!rows.length) rows.push(blankRow());
    this.setData({ 'form.ingredients': rows, errorMessage: '', errorField: '' });
  },

  // ===== 标签 / 过敏原标签 =====

  onTagInput(event) {
    this.setData({ tagInput: (event.detail && event.detail.value) || '' });
  },

  onDietaryInput(event) {
    this.setData({ dietaryInput: (event.detail && event.detail.value) || '' });
  },

  /** 应用标签值（去重、≤10 字、≤10 个；非法给提示不加入）；成功返回 true */
  applyTagValue(field, raw) {
    const isDietary = field === 'dietaryTags';
    const key = isDietary ? 'dietaryTags' : 'tags';
    const presets = isDietary ? dv.DIETARY_PRESETS : dv.TAG_PRESETS;
    const optionsKey = isDietary ? 'dietaryOptions' : 'tagOptions';
    const current = this.data.form[key] || [];
    if (current.indexOf(raw) >= 0) {
      wx.showToast({ title: '标签已存在', icon: 'none' });
      return false;
    }
    const res = dv.normalizeTags(current.concat([raw]));
    if (!res.ok) {
      wx.showToast({ title: messageOf('INVALID_TAGS'), icon: 'none', duration: 2500 });
      return false;
    }
    if (res.value.length === current.length) return false;
    const patch = { errorMessage: '', errorField: '' };
    patch['form.' + key] = res.value;
    patch[optionsKey] = buildTagOptions(presets, res.value);
    this.setData(patch);
    return true;
  },

  removeTagValue(field, name) {
    const isDietary = field === 'dietaryTags';
    const key = isDietary ? 'dietaryTags' : 'tags';
    const presets = isDietary ? dv.DIETARY_PRESETS : dv.TAG_PRESETS;
    const optionsKey = isDietary ? 'dietaryOptions' : 'tagOptions';
    const next = (this.data.form[key] || []).filter((t) => t !== name);
    const patch = { errorMessage: '', errorField: '' };
    patch['form.' + key] = next;
    patch[optionsKey] = buildTagOptions(presets, next);
    this.setData(patch);
  },

  onTagPresetTap(event) {
    const name = String(event.currentTarget.dataset.name || '').trim();
    if (!name) return;
    const current = this.data.form.tags || [];
    if (current.indexOf(name) >= 0) this.removeTagValue('tags', name);
    else this.applyTagValue('tags', name);
  },

  onAddTag() {
    const raw = String(this.data.tagInput || '').trim();
    if (!raw) {
      wx.showToast({ title: '请输入标签', icon: 'none' });
      return;
    }
    if (this.applyTagValue('tags', raw)) this.setData({ tagInput: '' });
  },

  onDietaryPresetTap(event) {
    const name = String(event.currentTarget.dataset.name || '').trim();
    if (!name) return;
    const current = this.data.form.dietaryTags || [];
    if (current.indexOf(name) >= 0) this.removeTagValue('dietaryTags', name);
    else this.applyTagValue('dietaryTags', name);
  },

  onAddDietary() {
    const raw = String(this.data.dietaryInput || '').trim();
    if (!raw) {
      wx.showToast({ title: '请输入标签', icon: 'none' });
      return;
    }
    if (this.applyTagValue('dietaryTags', raw)) this.setData({ dietaryInput: '' });
  },

  // ===== F-14 图片上传（仅 canEdit/Owner；无 URL 输入框） =====

  async onChooseImage() {
    if (!this.data.canEdit || this.data.uploading || this.data.saving) return;
    this.setData({ uploading: true, imageError: '' });
    try {
      const res = await pickAndUploadDishImage();
      const path = res && res.path;
      if (!path) throw storageError('STORAGE_UPLOAD_FAILED', 'MISSING_PATH');
      // 上传成功即写 form.imageUrl（存存储对象 path，不是签名 URL）
      this.setData({
        'form.imageUrl': path,
        previewUrl: '',
        previewError: false,
        imageError: '',
        errorMessage: '',
        errorField: '',
      });
      let url = '';
      try {
        url = await signDishImage(path);
      } catch (error) {
        url = '';
      }
      if (this.data.form.imageUrl === path) {
        this.setData({ previewUrl: url || '', previewError: !url });
      }
      wx.showToast({ title: '图片已上传', icon: 'success' });
    } catch (error) {
      const code = error && error.code;
      if (code === 'IMAGE_CANCELLED') return; // 用户取消选图：静默忽略
      const text = storageMessageOf(error);
      this.setData({ imageError: text });
      wx.showToast({ title: text, icon: 'none', duration: 2500 });
    } finally {
      this.setData({ uploading: false });
    }
  },

  onPreviewError() {
    this.setData({ previewError: true });
  },

  // ===== 保存 =====

  ingredientRowMessage(part, rowIndex) {
    const no = rowIndex + 1;
    if (part === 'name') return '第 ' + no + ' 行：配料名称需为 1~20 个字';
    if (part === 'amount') return '第 ' + no + ' 行：用量需为不小于 0 的数字，或填「适量」';
    if (part === 'unit') return '第 ' + no + ' 行：请选择单位（g/ml/个/根/把/勺）';
    if (part === 'list') return '配料最多 50 行';
    return messageOf('INVALID_INGREDIENT');
  },

  highlightFirstError(check) {
    const first = check.firstError || { field: '', code: 'UNKNOWN' };
    const field = first.field || '';
    const message = first.code ? messageOf(first.code) : '内容填写有误，请检查后重试';
    const patch = { errorMessage: message, errorField: field };
    let rowIndex = -1;
    if (field === 'ingredients') {
      const idx = typeof first.rowIndex === 'number' ? first.rowIndex : -1;
      const rows = (this.data.form.ingredients || []).map((row, i) =>
        Object.assign({}, row, {
          error: idx >= 0 && i === idx ? this.ingredientRowMessage(first.part, idx) : '',
        })
      );
      patch['form.ingredients'] = rows;
      if (idx >= 0) rowIndex = idx;
    }
    this.setData(patch);
    let selector = '';
    if (rowIndex >= 0) selector = '#ing-row-' + rowIndex;
    else if (field) selector = '#field-' + field;
    if (selector) {
      wx.pageScrollTo({ selector, duration: 200, fail: () => {} });
    }
  },

  async onSubmit() {
    if (!this.data.canEdit || this.data.saving || this.data.uploading) return;
    // 1) 纯函数校验；失败不发 RPC，定位字段
    const check = dv.validateDishForm(this.data.form);
    if (!check.ok) {
      this.highlightFirstError(check);
      return;
    }
    const payload = check.payload;
    let navigated = false;
    this.setData({ saving: true, errorMessage: '', errorField: '', imageError: '' });
    try {
      // 2) save_dish：12 个 p_* 参数显式传入（新建 p_dish_id/p_version 为 null）
      const params = dv.buildSaveDishParams(payload, {
        familyId: this.data.familyId,
        dishId: this.data.isEdit ? this.data.dishId : null,
        version: this.data.isEdit ? this.data.version : null,
      });
      const res = await rpc('save_dish', params);
      if (this.data.isEdit) {
        // 3a) 编辑成功：更新 version；替换图片时尽力清理旧对象（失败不影响保存）
        const oldImage = this.originalImageUrl;
        if (oldImage && oldImage !== payload.imageUrl) {
          removeStoragePaths([oldImage]).catch(() => {});
        }
        this.originalImageUrl = payload.imageUrl;
        this.setData({ version: res && res.version ? res.version : this.data.version });
        wx.showToast({ title: '已保存', icon: 'success' });
        navigated = true;
        setTimeout(() => this.leaveAfterSave(), 350);
      } else {
        // 3b) 新建成功：跳转详情
        const newId = res && res.dishId;
        wx.showToast({ title: '已保存', icon: 'success' });
        navigated = true;
        setTimeout(() => {
          if (newId) wx.redirectTo({ url: '/pages/dish/detail?dishId=' + newId });
          else this.leaveAfterSave();
        }, 350);
      }
    } catch (error) {
      this.handleSaveError(error);
    } finally {
      if (!navigated) this.setData({ saving: false });
    }
  },

  handleSaveError(error) {
    const code = codeOf(error);
    if (code === 'VERSION_CONFLICT') {
      // 不自动覆盖：保留用户当前填写内容，弹窗让用户选择「刷新最新」或「保留当前」
      this.setData({ saving: false, errorMessage: messageOf(code), errorField: '' });
      this.showConflictModal();
      return;
    }
    if (code === 'DISH_NOT_FOUND') {
      wx.showToast({ title: messageOf(code), icon: 'none' });
      this.showBlocked('notfound');
      return;
    }
    if (code === 'DISH_DELETED') {
      wx.showToast({ title: messageOf(code), icon: 'none' });
      this.showBlocked('deleted');
      return;
    }
    if (code === 'FORBIDDEN') {
      this.setData({ saving: false, errorMessage: messageOf(code), errorField: '' });
      wx.showToast({ title: messageOf(code), icon: 'none' });
      return;
    }
    // 其他错误（FAMILY_DISH_LIMIT / INVALID_* / 网络等）：展示文案并保留已填内容
    this.setData({ saving: false, errorMessage: messageOf(code), errorField: '' });
  },

  showConflictModal() {
    wx.showModal({
      title: '内容已被更新',
      content: '内容已被更新，请刷新查看最新',
      confirmText: '刷新最新',
      cancelText: '保留当前',
      confirmColor: '#c8502a',
      success: (res) => {
        if (res.confirm) {
          this.reloadLatest();
        } else {
          this.setData({
            errorMessage: '内容已被更新，已保留你当前填写的内容；请刷新最新后再保存。',
            errorField: '',
          });
        }
      },
      fail: () => {
        this.setData({
          errorMessage: '内容已被更新，请刷新查看最新；已保留当前填写内容，刷新后再保存。',
          errorField: '',
        });
      },
    });
  },

  /** 冲突弹窗「刷新最新」：重新拉取最新数据覆盖表单并更新 version（仅用户确认后执行） */
  reloadLatest() {
    this.loadPage();
  },

  leaveAfterSave() {
    const pages = getCurrentPages();
    if (this.data.isEdit) {
      if (pages && pages.length > 1) {
        wx.navigateBack();
        return;
      }
      if (this.data.dishId) {
        wx.redirectTo({ url: '/pages/dish/detail?dishId=' + this.data.dishId });
        return;
      }
    }
    if (this.data.familyId) {
      wx.redirectTo({ url: '/pages/dish/library?familyId=' + this.data.familyId });
      return;
    }
    wx.reLaunch({ url: '/pages/index/index' });
  },

  // ===== 导航 =====

  onEditSteps() {
    if (!this.data.isEdit || !this.data.canEdit || !this.data.dishId) return;
    wx.navigateTo({ url: '/pages/dish/steps?dishId=' + this.data.dishId });
  },

  onViewDetail() {
    if (!this.data.dishId) return;
    wx.redirectTo({ url: '/pages/dish/detail?dishId=' + this.data.dishId });
  },

  onBackToLibrary() {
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

  onBack() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    if (this.data.familyId) {
      wx.reLaunch({ url: '/pages/dish/library?familyId=' + this.data.familyId });
      return;
    }
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },
});
