const { rpc, codeOf, messageOf } = require('../../utils/rpc');
const { track } = require('../../utils/analytics');
const { defaultMealPicker, toIso } = require('../../utils/format');

Page({
  data: {
    familyId: 0,
    title: '',
    date: '',
    time: '',
    peopleCount: '4',
    note: '',
    submitting: false,
    errorMessage: '',
  },

  onLoad(query) {
    const familyId = Number((query && query.familyId) || 0);
    const picker = defaultMealPicker();
    this.setData({
      familyId,
      date: picker.date,
      time: picker.time,
    });
    if (!familyId) {
      this.setData({ errorMessage: '缺少家庭参数，请从家庭主页重新进入' });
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
    const familyId = this.data.familyId;
    if (!familyId) {
      this.setData({ errorMessage: '缺少家庭参数，请从家庭主页重新进入' });
      return;
    }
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
      const res = await rpc('create_meal', {
        p_family_id: familyId,
        p_title: title,
        p_meal_time: iso,
        p_people_count: Number(peopleText),
        p_note: note || null,
      });
      track('meal_create', { result: 'ok', mealId: res.mealId, familyId });
      wx.redirectTo({ url: '/pages/meal/home?mealId=' + res.mealId });
    } catch (error) {
      const code = codeOf(error);
      track('meal_create', { result: 'fail', errCode: code, familyId });
      this.setData({ errorMessage: messageOf(code) });
    } finally {
      this.setData({ submitting: false });
    }
  },

  onCancel() {
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
    } else if (this.data.familyId) {
      wx.redirectTo({ url: '/pages/family/home?familyId=' + this.data.familyId });
    } else {
      wx.reLaunch({ url: '/pages/index/index' });
    }
  },
});
