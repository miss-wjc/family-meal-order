/**
 * 菜品快照与锁定（PRD v1.1 §5.2，决策 D2）单测 — 对应 docs/测试保障方案_v1.0.md TC-SNAP-*
 * 被测模块：miniprogram/utils/rules/snapshot.js（纯函数，不依赖云服务）
 * 快照字段：{ name, category, imageUrl, ingredients, standardServings, steps, tags, dietaryTags, dishVersion }
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const snapshot = require('../../miniprogram/utils/rules/snapshot');
const purchase = require('../../miniprogram/utils/rules/purchase');
const permission = require('../../miniprogram/utils/rules/permission');
const { DEMO_DISHES } = require('../../scripts/demo-data');

const {
  buildSnapshot,
  isSnapshotValid,
  createMenuDish,
  syncSnapshot,
  menuLockPatch,
  canEditStepsInMeal,
  checkMealConsistency,
} = snapshot;

function demoDish(index, patch) {
  return Object.assign({ _id: 'dish-' + index }, DEMO_DISHES[index], patch || {});
}

test('TC-SNAP-001 关联即快照：从菜品库选菜入菜单时生成完整 snapshot（含步骤，深拷贝）', () => {
  const dish = demoDish(0, { version: 3, updatedAt: 999 });
  const menuDish = createMenuDish([], dish, 1234);

  assert.equal(menuDish.dishId, 'dish-0');
  assert.equal(menuDish.enabled, true);
  assert.equal(menuDish.snapshotAt, 1234);
  assert.equal(menuDish.dishVersion, 3);

  const snap = menuDish.snapshot;
  assert.deepEqual(Object.keys(snap).sort(), [
    'category',
    'dietaryTags',
    'dishVersion',
    'imageUrl',
    'ingredients',
    'name',
    'standardServings',
    'steps',
    'tags',
  ]);
  assert.equal(snap.name, '红烧肉');
  assert.equal(snap.category, '荤菜');
  assert.equal(snap.standardServings, 4);
  assert.equal(snap.dishVersion, 3);
  assert.equal(snap.steps.length, 5);
  assert.deepEqual(snap.steps.map((s) => s.order), [1, 2, 3, 4, 5]);
  assert.equal(snap.ingredients.length, 6);
  assert.deepEqual(snap.dietaryTags, []);
  assert.equal(snap.updatedAt, undefined, '不携带菜品库记录元数据');

  // 深拷贝：改快照不影响菜品库原对象，反之亦然
  snap.steps[0].text = '被改了';
  snap.ingredients.push({ name: '额外', amount: 1, unit: 'g' });
  assert.equal(dish.steps[0].text, '五花肉切块，冷水下锅焯水');
  assert.equal(dish.ingredients.length, 6);

  // 步骤乱序时按 order 排序；dietaryTags 随快照冻结
  const eggDish = demoDish(1, { steps: [DEMO_DISHES[1].steps[2], DEMO_DISHES[1].steps[0], DEMO_DISHES[1].steps[1]] });
  const eggMenuDish = createMenuDish([], eggDish, 1);
  assert.deepEqual(eggMenuDish.snapshot.steps.map((s) => s.order), [1, 2, 3]);
  assert.deepEqual(eggMenuDish.snapshot.dietaryTags, ['蛋奶']);

  // 同一菜品重复关联 → 返回 null（配合 meal_dishes(mealId,dishId) 唯一索引）
  assert.equal(createMenuDish([menuDish], dish, 2000), null);
});

test('TC-SNAP-002 无订单且 open：可「同步为菜品库最新」重写快照；返回新对象不修改入参', () => {
  assert.equal(snapshot.canSyncSnapshot({ status: 'open', menuLocked: false }), true);
  assert.equal(snapshot.canSyncSnapshot({ status: 'open', menuLocked: true }), false);
  assert.equal(snapshot.canSyncSnapshot({ status: 'closed', menuLocked: false }), false);
  assert.equal(snapshot.canSyncSnapshot({ status: 'open', menuLocked: false, deletedAt: 1 }), false);

  const oldDish = demoDish(2);
  const menuDish = createMenuDish([], oldDish, 1000);
  const newDish = Object.assign({}, oldDish, {
    version: 2,
    name: '清炒时蔬（新版）',
    steps: [{ order: 1, text: '新步骤', durationMin: 1, tip: '', imageUrl: '' }],
  });
  const synced = syncSnapshot(menuDish, newDish, 2000);

  assert.equal(synced.snapshotAt, 2000);
  assert.equal(synced.dishVersion, 2);
  assert.equal(synced.snapshot.name, '清炒时蔬（新版）');
  assert.equal(synced.snapshot.steps.length, 1);
  // 原对象不变
  assert.equal(menuDish.snapshot.name, '清炒时蔬');
  assert.equal(menuDish.snapshotAt, 1000);
});

test('TC-SNAP-003 首单后旧菜冻结：改菜品库步骤/配料 → 本聚餐展示与采购仍按旧快照', () => {
  const t = 1700000000000;
  const oldDish = demoDish(0); // 红烧肉：standardServings=4，五花肉 500g
  const menuDish = createMenuDish([], oldDish, t);

  // 首单落库后：menuLocked=true（同事务由 menuLockPatch 给出）
  const mealBefore = { status: 'open', menuLocked: false };
  const orders = [{ dishId: menuDish.dishId, quantity: 4 }];
  assert.deepEqual(menuLockPatch(mealBefore, orders), { menuLocked: true });
  assert.equal(menuLockPatch(mealBefore, []), null);
  assert.equal(menuLockPatch({ status: 'open', menuLocked: true }, orders), null);
  assert.equal(menuLockPatch({ status: 'closed', menuLocked: false }, orders), null);
  const mealAfter = Object.assign({}, mealBefore, menuLockPatch(mealBefore, orders));

  // 之后菜品库被大改：步骤换了、五花肉翻倍到 1000g
  const changedDish = Object.assign({}, oldDish, {
    version: 9,
    steps: [{ order: 1, text: '全新做法', durationMin: 1, tip: '', imageUrl: '' }],
    ingredients: [{ name: '五花肉', amount: 1000, unit: 'g' }],
  });

  // 本聚餐展示与采购仍按旧快照：菜单里仍是旧快照
  assert.equal(menuDish.snapshot.steps.length, 5);
  assert.equal(menuDish.snapshot.steps[0].text, '五花肉切块，冷水下锅焯水');
  assert.notDeepEqual(menuDish.snapshot, buildSnapshot(changedDish));

  // 采购按旧快照配料折算：500g × 4 份 / 4 = 500g（若读新菜品库会得到 1000g）
  const items = purchase.generateShoppingItems({ menu: [menuDish], orders, existingItems: [] });
  const pork = items.find((i) => i.name === '五花肉');
  assert.equal(pork.amount, 500);

  // 且一致：有订单 + 已锁 + 有快照
  assert.deepEqual(
    checkMealConsistency({ meal: mealAfter, menuDishes: [menuDish], orders }),
    []
  );
});

test('TC-SNAP-004 首单后加新菜：新菜即时快照且可点单；旧菜不可改、不可移出', () => {
  const meal = { status: 'open', menuLocked: true };
  assert.equal(snapshot.canAddDishToMenu(meal), true, '首单后仍可加尚未关联的新菜');
  assert.equal(snapshot.canRemoveDishFromMenu(meal), false, '已有菜品冻结，不可移出');

  const oldMenuDish = createMenuDish([], demoDish(0), 1000);
  const newMenuDish = createMenuDish([oldMenuDish], demoDish(1), 2000);
  assert.ok(newMenuDish);
  assert.equal(newMenuDish.snapshot.name, '西红柿炒蛋', '新菜即时快照');
  assert.equal(newMenuDish.snapshot.steps.length, 3);
  assert.equal(newMenuDish.snapshotAt, 2000);

  // 新菜可以立刻被点单（open 状态订单可写）
  const state = require('../../miniprogram/utils/rules/meal-state');
  assert.deepEqual(state.checkOrderWrite(meal), { ok: true });
  // 新菜 + 旧菜 + 订单 → 一致性通过
  const orders = [
    { dishId: oldMenuDish.dishId, quantity: 2 },
    { dishId: newMenuDish.dishId, quantity: 1 },
  ];
  assert.deepEqual(
    checkMealConsistency({ meal, menuDishes: [oldMenuDish, newMenuDish], orders }),
    []
  );
});

test('TC-SNAP-005 聚餐内步骤只读：任何角色（含家庭 Owner / 聚餐发起人）在聚餐内都没有步骤编辑', () => {
  assert.equal(canEditStepsInMeal(), false);
  const allRoles = { isMember: true, isMealOwner: true, isFamilyOwner: true, mealStatus: 'open' };
  assert.deepEqual(permission.can('editStepsInMeal', allRoles), {
    allowed: false,
    row: 21,
    reason: 'FORBIDDEN',
  });
  // 标准步骤编辑属菜品库（家庭 Owner 专属，矩阵第 4 行）
  assert.equal(permission.can('manageDishSteps', allRoles).allowed, true);
  assert.equal(permission.can('manageDishSteps', { isMember: true, isMealOwner: true, mealStatus: 'open' }).allowed, false);
});

test('TC-SNAP-006 快照与首单一致：一致性校验能检出「有订单但无快照 / 未锁菜单 / 订单指向菜单外菜品 / 重复关联」', () => {
  const dish = demoDish(0);
  const menuDish = createMenuDish([], dish, 1000);
  const lockedMeal = { status: 'open', menuLocked: true };
  const orders = [{ dishId: 'dish-0', quantity: 1 }];

  // 正确状态
  assert.deepEqual(checkMealConsistency({ meal: lockedMeal, menuDishes: [menuDish], orders }), []);
  // 无订单未锁 → 也一致
  assert.deepEqual(
    checkMealConsistency({ meal: { status: 'open', menuLocked: false }, menuDishes: [menuDish], orders: [] }),
    []
  );

  // 有订单但菜单未锁
  assert.deepEqual(
    checkMealConsistency({ meal: { status: 'open', menuLocked: false }, menuDishes: [menuDish], orders }),
    ['ORDERS_WITHOUT_MENU_LOCK']
  );
  // 订单指向不在菜单里的菜
  assert.deepEqual(
    checkMealConsistency({ meal: lockedMeal, menuDishes: [menuDish], orders: [{ dishId: 'ghost', quantity: 1 }] }),
    ['ORDER_WITHOUT_MENU_DISH']
  );
  // 菜单项缺少快照 / 快照无效
  const noSnapshot = { dishId: 'dish-0', enabled: true };
  assert.equal(isSnapshotValid(noSnapshot), false);
  assert.equal(isSnapshotValid({ snapshot: { name: '', ingredients: [], steps: [] } }), false);
  assert.equal(isSnapshotValid(menuDish), true);
  assert.deepEqual(
    checkMealConsistency({ meal: lockedMeal, menuDishes: [noSnapshot], orders }),
    ['DISH_WITHOUT_SNAPSHOT']
  );
  // 同一菜品重复关联
  assert.deepEqual(
    checkMealConsistency({ meal: lockedMeal, menuDishes: [menuDish, menuDish], orders }),
    ['DUPLICATE_MENU_DISH']
  );

  // 首单与加锁同事务：open 时锁 patch 只给一次
  assert.deepEqual(menuLockPatch({ status: 'open', menuLocked: false }, orders), { menuLocked: true });
});

test('TC-SNAP-007 锁单后菜单冻结：closed / archived 后增/删菜被拒', () => {
  const closed = { status: 'closed', menuLocked: true };
  const archived = { status: 'archived', menuLocked: true };
  const closedNoLock = { status: 'closed', menuLocked: false };
  [closed, archived, closedNoLock].forEach((meal) => {
    assert.equal(snapshot.canAddDishToMenu(meal), false);
    assert.equal(snapshot.canRemoveDishFromMenu(meal), false);
  });
  // 未删除且 open 才能加
  assert.equal(snapshot.canAddDishToMenu({ status: 'open', menuLocked: false }), true);
  assert.equal(snapshot.canAddDishToMenu({ status: 'open', menuLocked: false, deletedAt: 1 }), false);
});
