// S6 厨房模式占位页（路由预埋，功能未交付；正式实现见 S6）
Page({
  data: { mealId: 0, dishId: 0 },
  onLoad(query) {
    this.setData({
      mealId: Number((query && query.mealId) || 0),
      dishId: Number((query && query.dishId) || 0),
    });
  },
  onBack() {
    const pages = getCurrentPages();
    if (pages && pages.length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/index/index' });
  },
});
