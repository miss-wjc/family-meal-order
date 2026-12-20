const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { pickerFromIso, toIso } = require('../../utils/format');

Page({
  data: {
    mealId: 0,
    loading: true,
    error: false,
    errorTitle: '加载失败',
    errorText: '',
    blocked: false,
    blockedTitle: '',
    blockedText: '',
    title: '',
    date: '',
    time: '',
    peopleCount: '',
    note: '',
    submitting: false,
    errorMessage: '',
  },

  onLoad(query) {
    const mealId = Number((query && query.mealId) || 0);
    if (!mealId) {
      this.setData({
        loading: false,
        error: true,
        errorTitle: '无法编辑',
        errorText: '缺少聚餐参数，请从聚餐主页重新进入',
      });
      return;
    }
    this.setData({ mealId });
    this.loadMeal();
  },

  async loadMeal() {
    this.setData({ loading: true, error: false, blocked: false, errorMessage: '' });
    try {
      const detail = await rpc('get_meal_detail', { p_meal_id: this.data.mealId });
      const meal = detail.meal;
      const viewer = detail.viewer || {};
      if (meal.status !== 'open') {
        this.setData({
          loading: false,
          blocked: true,
          blockedTitle: meal.status === 'archived' ? '聚餐已归档' : '聚餐已结束',
          blockedText: '当前状态不可修改聚餐信息，仅可查看；如需修改请先重新开放点单。',
        });
        return;
      }
      if (!viewer.canEdit) {
        this.setData({
          loading: false,
          blocked: true,
          blockedTitle: '仅发起人可修改',
          blockedText: '只有聚餐发起人或家庭 Owner 可以修改聚餐信息。',
        });
        return;
      }
      const picker = pickerFromIso(meal.mealTime);
      this.setData({
        loading: false,
        title: meal.title || '',
        date: picker.date,
        time: picker.time,
        peopleCount: String(meal.peopleCount || ''),
        note: meal.note || '',
      });
    } catch (error) {
      const code = codeOf(error);
      this.setData({ loading: false, error: true, errorTitle: '无法编辑', errorText: messageOf(code) });
    }
  },

  onTitleInput(event) {
    this.setData({ title: (event.detail && event.detail.value) || '', errorMessage: '' });
  },

  onDateChange(event) {
    this.setData({ date: (event.detail && event.detail.value) || this.data.date, errorMessage: '' });
  },

  onTimeChange(event) {
    this.setData({ time: (event.detail && event.detail.value) || this.data.time, errorMessage: '' });
  },

  onPeopleInput(event) {
    this.setData({ peopleCount: (event.detail && event.detail.value) || '', errorMessage: '' });
  },

  onNoteInput(event) {
    this.setData({ note: (event.detail && event.detail.value) || '', errorMessage: '' });
  },

  async onSubmit() {
    if (this.data.submitting) return;
    const title = String(this.data.title || '').trim();
    if (title.length < 1 || title.length > 50) {
      this.setData({ errorMessage: '聚餐名称需为 1~50 个字' });
      return;
    }
    const peopleText = String(this.data.peopleCount || '').trim();
    if (!/^\d{1,2}$/.test(peopleText) || Number(peopleText) < 1 || Number(peopleText) > 30) {
      this.setData({ errorMessage: '人数需为 1~30 的整数' });
      return;
    }
    const iso = toIso(this.data.date, this.data.time);
    if (!iso) {
      this.setData({ errorMessage: '请选择有效的聚餐时间（不早于昨天）' });
      return;
    }
    const note = String(this.data.note || '').trim();
    if (note.length > 200) {
      this.setData({ errorMessage: '备注最多 200 字' });
      return;
    }

    this.setData({ submitting: true, errorMessage: '' });
    try {
      await rpc('update_meal', {
        p_meal_id: this.data.mealId,
        p_title: title,
        p_meal_time: iso,
        p_people_count: Number(peopleText),
        p_note: note || null,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => {
        this.goBackMeal();
      }, 400);
    } catch (error) {
      const code = codeOf(error);
      this.setData({ errorMessage: messageOf(code) });
      if (code === 'MEAL_LOCKED' || code === 'MEAL_ARCHIVED' || code === 'MEAL_DELETED') {
        // 状态已变化：重新拉取后展示只读态
        const message = messageOf(code);
        this.loadMeal().then(() => {
          if (!this.data.error) this.setData({ errorMessage: message });
        });
      }
    } finally {
      this.setData({ submitting: false });
    }
  },

  goBackMeal() {
    const pages = getCurrentPages();
    const prev = pages.length > 1 ? pages[pages.length - 2] : null;
    if (prev && prev.route === 'pages/meal/home') {
      wx.navigateBack();
    } else {
      wx.redirectTo({ url: '/pages/meal/home?mealId=' + this.data.mealId });
    }
  },

  onBackMeal() {
    this.goBackMeal();
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onRetry() {
    if (this.data.mealId) this.loadMeal();
  },
});
