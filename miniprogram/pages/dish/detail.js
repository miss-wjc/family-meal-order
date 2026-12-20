// S2 占位页（归属：菜品库 UI AI，见 docs/tasks/S2_02_菜品库UI_AI_任务卡.md）
// 路由：/pages/dish/detail?dishId=<id>
Page({
  data: {
    dishId: 0,
  },

  onLoad(query) {
    this.setData({ dishId: Number((query && query.dishId) || 0) });
  },
});
