/**
 * 权限与越权（PRD 第 3 节 25 行矩阵）
 *
 * 第一部分（TC-SEC-*）是必须由服务端 RLS / RPC / 集成测试验证的越权用例，保留 todo；
 * 第二部分是前端展示层纯函数 can(action, ctx) 与 25 行矩阵列的一致性单测（不代表安全边界）。
 * 方案 A 下安全边界只在服务端 RLS + 约束 + 事务函数；不得把 can() 当鉴权。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ROWS, MATRIX_ROW_COUNT, can, allowedActions } = require('../../miniprogram/utils/rules/permission');

// ===== 第一部分：必须由服务端强制的越权用例（DB / 云环境开通后集成验证） =====

test.todo('TC-SEC-001 访客直调读接口：带 mealId 读聚餐/汇总/采购 → 全部被拒');

test.todo('TC-SEC-002 跨家庭访问：A 家庭成员用 B 家庭 mealId 调接口 → 全部被拒（FAMILY_MISMATCH）');

test.todo('TC-SEC-003 成员调 Owner 接口：saveDish / updateDishSteps / uploadImage / removeMember / transferOwner → 全部被拒');

test.todo('TC-SEC-004 前端直写数据库：绕过规则直写 orders / dishes / meals → RLS/策略拒绝');

test.todo('TC-SEC-005 邀请码防刷：连续错误 20 次 → 限流/失败上限触发；不泄露家庭是否存在');

test.todo('TC-SEC-006 云存储直链：未授权访问图片路径 → 不可读；仅成员经授权可读');

test.todo('TC-SEC-007 XSS 文本：昵称/菜名/备注含 <script> 等 → 原样展示不执行；导出不破坏格式');

test.todo('TC-SEC-008 日志脱敏：接口返回与日志不含他人 openid/敏感明文');

test.todo('TC-SEC-009 已被移除成员：旧缓存进页面/调接口 → 403 拒绝');

test.todo('TC-SEC-010 锁单/归档后写入：closed/archived 状态调所有写接口 → 全部被拒（MEAL_LOCKED）');

// ===== 第二部分：25 行权限矩阵（前端展示层决策）=====

const MEMBER_OPEN = ['viewFamily', 'viewDishLibrary', 'createMeal', 'shareMeal', 'viewMealMenu', 'submitOrder', 'editOwnOrder', 'viewSummary', 'editShoppingItem', 'manualShoppingItem', 'viewSteps', 'leaveFamily'];

const MEAL_OWNER_OPEN = [
  'viewFamily', 'viewDishLibrary', 'createMeal', 'updateMeal', 'deleteMeal', 'shareMeal', 'removeMealMember',
  'manageMealMenu', 'viewMealMenu', 'submitOrder', 'editOwnOrder', 'deleteOthersOrder', 'viewSummary',
  'generateShoppingList', 'editShoppingItem', 'manualShoppingItem', 'viewSteps', 'lockOrReopenMeal',
  'resetMealInviteCode', 'leaveFamily',
];

const ALL_KEYS = ROWS.map((r) => r.key);

function sorted(list) {
  return list.slice().sort();
}

test('矩阵完整性：25 行（第 23 行按聚餐码/家庭码拆为两个 action），无重复 key', () => {
  assert.equal(MATRIX_ROW_COUNT, 25);
  const rowIds = new Set(ROWS.map((r) => r.matrixRow || r.id));
  assert.equal(rowIds.size, 25);
  assert.deepEqual([...rowIds].sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(new Set(ALL_KEYS).size, ALL_KEYS.length);
});

test('访客（未加入家庭）任何操作都不允许', () => {
  const ctx = { role: 'visitor' };
  ALL_KEYS.forEach((key) => {
    assert.equal(can(key, ctx).allowed, false, key);
  });
  assert.equal(can('viewFamily', ctx).reason, 'VISITOR');
  // 空上下文同样全部拒绝
  ALL_KEYS.forEach((key) => {
    assert.equal(can(key, {}).allowed, false, key);
  });
});

test('家庭成员（普通成员）列：可看/可点/可管自己点单与采购项；不可管理菜品库、菜单、他人点单、生成采购', () => {
  const ctx = { isMember: true, mealStatus: 'open' };
  assert.deepEqual(sorted(allowedActions(ctx)), sorted(MEMBER_OPEN));

  // 典型拒绝项
  ['manageDishes', 'manageDishSteps', 'uploadDishImages', 'updateMeal', 'deleteMeal', 'removeMealMember', 'manageMealMenu', 'deleteOthersOrder', 'generateShoppingList', 'lockOrReopenMeal', 'resetMealInviteCode', 'resetFamilyInviteCode', 'manageFamilyMembers', 'editStepsInMeal'].forEach((key) => {
    assert.equal(can(key, ctx).allowed, false, key);
  });
});

test('家庭成员列的第 14 行仅 open 状态允许改/删自己的点单；closed 返回 MEAL_LOCKED', () => {
  assert.equal(can('editOwnOrder', { isMember: true, mealStatus: 'open' }).allowed, true);
  assert.deepEqual(can('editOwnOrder', { isMember: true, mealStatus: 'closed' }), {
    allowed: false,
    row: 14,
    reason: 'MEAL_LOCKED',
  });
  assert.equal(can('editOwnOrder', { isMember: true }).allowed, false, '未声明 open 视为不可改');
  // 采购项在 closed 仍可勾选/改量（归档由状态机拒绝）
  assert.equal(can('editShoppingItem', { isMember: true, mealStatus: 'closed' }).allowed, true);
});

test('聚餐发起人列（普通成员身份）：增加改聚餐/菜单/删他人点单/生成采购/锁单重开/重置聚餐码；仍不可碰菜品库与家庭管理', () => {
  const ctx = { isMember: true, isMealOwner: true, mealStatus: 'open' };
  assert.deepEqual(sorted(allowedActions(ctx)), sorted(MEAL_OWNER_OPEN));

  // 不在菜品库与家庭管理
  ['manageDishes', 'manageDishSteps', 'uploadDishImages', 'resetFamilyInviteCode', 'manageFamilyMembers', 'editStepsInMeal'].forEach((key) => {
    assert.equal(can(key, ctx).allowed, false, key);
  });
  // closed 后不得删他人点单
  assert.deepEqual(can('deleteOthersOrder', { isMember: true, isMealOwner: true, mealStatus: 'closed' }), {
    allowed: false,
    row: 15,
    reason: 'MEAL_LOCKED',
  });
  // 未加入家庭的「聚餐发起人」上下文不成立：isMealOwner 单独为 true 时，成员列行仍按字面授予，
  // 但后端一定先校验家庭归属（TC-SEC-002），所以前端不得用该上下文。
});

test('家庭 Owner 列：除「聚餐内编辑步骤」「退出家庭（需先转让）」外全部允许', () => {
  const ctx = { isMember: true, isFamilyOwner: true, mealStatus: 'open' };
  const allowed = sorted(allowedActions(ctx));
  assert.equal(allowed.length, 24);
  assert.deepEqual(allowed, sorted(ALL_KEYS.filter((k) => k !== 'editStepsInMeal' && k !== 'leaveFamily')));

  // 家庭 Owner 退出家庭 → 必须提示先转让
  assert.deepEqual(can('leaveFamily', ctx), { allowed: false, row: 24, reason: 'OWNER_MUST_TRANSFER' });
  // 聚餐内编辑步骤：任何角色都拒绝
  assert.deepEqual(can('editStepsInMeal', { isMember: true, isMealOwner: true, isFamilyOwner: true, mealStatus: 'open' }), {
    allowed: false,
    row: 21,
    reason: 'FORBIDDEN',
  });
  // 家庭码只能家庭 Owner 重置
  assert.equal(can('resetFamilyInviteCode', { isMember: true, isMealOwner: true, mealStatus: 'open' }).allowed, false);
  assert.equal(can('resetFamilyInviteCode', ctx).allowed, true);

  // closed 后改自己/他人点单同样被状态锁
  assert.deepEqual(can('editOwnOrder', { isMember: true, isFamilyOwner: true, mealStatus: 'closed' }).reason, 'MEAL_LOCKED');
  assert.deepEqual(can('deleteOthersOrder', { isMember: true, isFamilyOwner: true, mealStatus: 'closed' }).reason, 'MEAL_LOCKED');
});

test('退出家庭仅限本人（isSelf=false 拒绝）；未知 action 返回 UNKNOWN_ACTION', () => {
  assert.equal(can('leaveFamily', { isMember: true, isSelf: false }).allowed, false);
  assert.equal(can('leaveFamily', { isMember: true, isSelf: true }).allowed, true);
  assert.deepEqual(can('notExists', { isMember: true }), { allowed: false, row: 0, reason: 'UNKNOWN_ACTION' });
});
