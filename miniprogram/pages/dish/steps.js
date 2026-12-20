// S2 占位页（归属：步骤编辑 UI AI，见 docs/tasks/S2_03_步骤编辑UI_AI_任务卡.md）
// 路由：/pages/dish/steps?dishId=<id>
Page({
  data: {
    dishId: 0,
  },

  onLoad(query) {
    this.setData({ dishId: Number((query && query.dishId) || 0) });
  },
});
