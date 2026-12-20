/** 业务规则纯函数层（不依赖 wx / 云服务） */
module.exports = {
  purchase: require('./purchase'),
  mealState: require('./meal-state'),
  snapshot: require('./snapshot'),
  permission: require('./permission'),
};
