// S2 占位页（归属：菜品库 UI AI，见 docs/tasks/S2_02_菜品库UI_AI_任务卡.md）
// 路由：/pages/dish/edit?familyId=<id>[&dishId=<id>]
Page({
  data: {
    familyId: 0,
    dishId: 0,
  },

  onLoad(query) {
    this.setData({
      familyId: Number((query && query.familyId) || 0),
      dishId: Number((query && query.dishId) || 0),
    });
  },
});
