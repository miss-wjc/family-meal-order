/**
 * 菜品快照与锁定（PRD v1.1 §5.2，决策 D2）— 纯函数，不依赖 wx / 云服务。
 *
 * 规则：
 *  - 菜品被关联进聚餐菜单时，服务端写入 snapshot（聚餐内展示/采购/厨房模式只读 snapshot，不读 dishes 实时值）。
 *  - 尚无订单且 open：可「同步为菜品库最新」重写快照。
 *  - 首条订单插入成功的同一事务内置 menuLocked=true：已有菜品快照冻结；之后仍可新增尚未关联的菜（即时快照）。
 *  - closed / archived 后菜单不可增删；聚餐内任何角色都没有步骤编辑入口（含家庭 Owner），步骤只在菜品库编辑。
 *  - 快照与首单必须一致：不允许「有订单但菜单无快照」或「有订单但菜单未锁」。
 */

const state = require('./meal-state');

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * 从菜品库记录生成快照。
 * 字段：name / category / imageUrl / ingredients / standardServings / steps / tags / dietaryTags / dishVersion
 * （dietaryTags 为相对早期清单新增：过敏原需随快照冻结，避免菜品库后续修改影响本餐提示；其余字段与 PRD 一致）
 */
function buildSnapshot(dish) {
  const d = dish || {};
  const steps = (Array.isArray(d.steps) ? clone(d.steps) : []).sort(
    (a, b) => (Number(a && a.order) || 0) - (Number(b && b.order) || 0)
  );
  return {
    name: d.name || '',
    category: d.category || '',
    imageUrl: d.imageUrl || '',
    ingredients: Array.isArray(d.ingredients) ? clone(d.ingredients) : [],
    standardServings: d.standardServings === undefined || d.standardServings === null || d.standardServings === ''
      ? 1
      : Number(d.standardServings),
    steps: steps,
    tags: Array.isArray(d.tags) ? d.tags.slice() : [],
    dietaryTags: Array.isArray(d.dietaryTags) ? d.dietaryTags.slice() : [],
    dishVersion: d.version !== undefined ? d.version : (d.dishVersion !== undefined ? d.dishVersion : 0),
  };
}

/** 快照结构是否可用（供首单前置校验 / 一致性检查） */
function isSnapshotValid(mealDish) {
  const s = mealDish && mealDish.snapshot;
  if (!s || typeof s !== 'object') return false;
  if (typeof s.name !== 'string' || !s.name) return false;
  if (!Array.isArray(s.ingredients) || !Array.isArray(s.steps)) return false;
  return true;
}

/** 将菜品关联到菜单（返回新 menu 项；dishId 已存在则返回 null，配合唯一索引 meal_dishes(mealId,dishId)） */
function createMenuDish(mealDishList, dish, now) {
  const dishId = dish && (dish._id || dish.dishId);
  if (!dishId) throw new RangeError('DISH_ID_REQUIRED');
  if ((mealDishList || []).some((x) => x && x.dishId === dishId)) return null;
  return {
    dishId: dishId,
    enabled: true,
    snapshot: buildSnapshot(dish),
    snapshotAt: now,
    dishVersion: dish.version !== undefined ? dish.version : (dish.dishVersion || 0),
  };
}

/** 尚无订单且 open：把快照重写为菜品库最新（原地不修改入参） */
function syncSnapshot(mealDish, dish, now) {
  return Object.assign({}, mealDish, {
    snapshot: buildSnapshot(dish),
    snapshotAt: now,
    dishVersion: dish.version !== undefined ? dish.version : (dish.dishVersion || 0),
  });
}

/** 首单与菜单锁同事务：订单插入成功后应写入的菜单锁 patch */
function menuLockPatch(meal, orders) {
  if (!meal || meal.status !== state.MEAL_STATUS.OPEN) return null;
  if (meal.menuLocked) return null;
  return (orders || []).length > 0 ? { menuLocked: true } : null;
}

/** 聚餐内步骤永远只读（任何角色，含 Owner） */
function canEditStepsInMeal() {
  return false;
}

/**
 * 一致性校验（纯检查，不写库）：返回违规编码列表，空数组表示一致。
 *  - ORDER_WITHOUT_MENU_DISH：订单指向的菜不在本餐菜单中
 *  - DISH_WITHOUT_SNAPSHOT：菜单项缺少有效快照
 *  - ORDERS_WITHOUT_MENU_LOCK：已有订单但 menuLocked 未置位
 *  - DUPLICATE_MENU_DISH：同一菜品重复关联
 */
function checkMealConsistency(input) {
  const meal = (input && input.meal) || {};
  const menuDishes = (input && input.menuDishes) || [];
  const orders = (input && input.orders) || [];
  const violations = [];
  const seen = new Set();
  const dishIds = new Set();

  menuDishes.forEach((md) => {
    if (!md) return;
    if (seen.has(md.dishId)) violations.push('DUPLICATE_MENU_DISH');
    seen.add(md.dishId);
    dishIds.add(md.dishId);
    if (!isSnapshotValid(md)) violations.push('DISH_WITHOUT_SNAPSHOT');
  });

  orders.forEach((o) => {
    if (!o) return;
    if (!dishIds.has(o.dishId)) violations.push('ORDER_WITHOUT_MENU_DISH');
  });

  if (orders.length > 0 && !meal.menuLocked) violations.push('ORDERS_WITHOUT_MENU_LOCK');

  return violations;
}

module.exports = {
  buildSnapshot,
  isSnapshotValid,
  createMenuDish,
  syncSnapshot,
  menuLockPatch,
  canEditStepsInMeal,
  checkMealConsistency,
  canAddDishToMenu: state.canAddDishToMenu,
  canRemoveDishFromMenu: state.canRemoveDishFromMenu,
  canSyncSnapshot: state.canSyncSnapshot,
};
