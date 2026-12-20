/**
 * 权限矩阵（PRD v1.1 §3，25 行）— 纯函数，只用于前端展示/按钮显隐与单测对照。
 *
 * ⚠️ 安全边界不在这里：方案 A 下由 PostgreSQL RLS + 约束 + 事务函数（RPC）在服务端强制校验。
 *    本函数返回 false 时前端隐藏入口；返回 true 不代表后端一定放行（后端会再校验角色、归属、状态）。
 *
 * 上下文 ctx：
 *   role?: 'visitor' | 'member'        （'visitor' 表示未加入家庭，一律拒绝）
 *   isMember?: boolean                 （家庭成员，含 Owner / 聚餐发起人）
 *   isMealOwner?: boolean              （本场聚餐发起人）
 *   isFamilyOwner?: boolean            （家庭 Owner）
 *   mealStatus?: 'open'|'closed'|'archived'（仅第 14、15 行需要；非 open 一律拒绝 MEAL_LOCKED）
 *   isSelf?: boolean                   （第 24 行「退出家庭」仅本人；默认 true）
 *
 * 口径说明：
 *   - 第 23 行「重置邀请码」按对象拆成两个 action：resetMealInviteCode（聚餐码：发起人/家庭 Owner）
 *     与 resetFamilyInviteCode（家庭码：仅家庭 Owner），两者都归到矩阵第 23 行。
 *   - 第 24 行「退出家庭」：普通成员可退出；家庭 Owner 必须先转让 → 返回 OWNER_MUST_TRANSFER。
 */

const ROWS = [
  { id: 1, key: 'viewFamily', label: '查看家庭信息与成员列表', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 2, key: 'viewDishLibrary', label: '查看菜品库（列表/详情/步骤）', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 3, key: 'manageDishes', label: '新增/编辑/删除菜品及配料', visitor: false, member: false, mealOwner: false, familyOwner: true },
  { id: 4, key: 'manageDishSteps', label: '新增/编辑/删除/排序标准烹饪步骤', visitor: false, member: false, mealOwner: false, familyOwner: true },
  { id: 5, key: 'uploadDishImages', label: '上传菜品图片 / 步骤图片', visitor: false, member: false, mealOwner: false, familyOwner: true },
  { id: 6, key: 'createMeal', label: '创建聚会 / 聚餐', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 7, key: 'updateMeal', label: '修改聚餐信息（名称/时间/人数/备注）', visitor: false, member: false, mealOwner: true, familyOwner: true },
  { id: 8, key: 'deleteMeal', label: '删除聚餐（软删，7 天内可恢复）', visitor: false, member: false, mealOwner: true, familyOwner: true },
  { id: 9, key: 'shareMeal', label: '分享卡片邀请他人加入聚餐', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 10, key: 'removeMealMember', label: '移除聚餐成员', visitor: false, member: false, mealOwner: true, familyOwner: true },
  { id: 11, key: 'manageMealMenu', label: '从菜品库关联菜品到本聚餐菜单 / 移出菜单', visitor: false, member: false, mealOwner: true, familyOwner: true },
  { id: 12, key: 'viewMealMenu', label: '查看本聚餐菜单', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 13, key: 'submitOrder', label: '提交点单（含数量、备注、忌口）', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 14, key: 'editOwnOrder', label: '修改/删除自己的点单', visitor: false, member: true, mealOwner: true, familyOwner: true, condition: 'mealOpen' },
  { id: 15, key: 'deleteOthersOrder', label: '删除他人的点单', visitor: false, member: false, mealOwner: true, familyOwner: true, condition: 'mealOpen' },
  { id: 16, key: 'viewSummary', label: '查看点单汇总（按菜/按人）', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 17, key: 'generateShoppingList', label: '生成 / 重新生成采购清单', visitor: false, member: false, mealOwner: true, familyOwner: true },
  { id: 18, key: 'editShoppingItem', label: '勾选已购、修改采购项数量', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 19, key: 'manualShoppingItem', label: '手动新增 / 删除采购项', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 20, key: 'viewSteps', label: '查看烹饪步骤（汇总页、厨房模式）', visitor: false, member: true, mealOwner: true, familyOwner: true },
  { id: 21, key: 'editStepsInMeal', label: '在聚餐内编辑烹饪步骤（含本餐修改）', visitor: false, member: false, mealOwner: false, familyOwner: false },
  { id: 22, key: 'lockOrReopenMeal', label: '结束点单（锁单）/ 重新开放点单', visitor: false, member: false, mealOwner: true, familyOwner: true },
  { id: 23, key: 'resetMealInviteCode', label: '重置聚餐邀请码', matrixRow: 23, visitor: false, member: false, mealOwner: true, familyOwner: true },
  { id: 23, key: 'resetFamilyInviteCode', label: '重置家庭邀请码', matrixRow: 23, visitor: false, member: false, mealOwner: false, familyOwner: true },
  { id: 24, key: 'leaveFamily', label: '退出家庭（仅本人；家庭 Owner 需先转让）', visitor: false, member: true, mealOwner: false, familyOwner: false },
  { id: 25, key: 'manageFamilyMembers', label: '移除家庭成员 / 转让家庭 Owner', visitor: false, member: false, mealOwner: false, familyOwner: true },
];

const BY_KEY = {};
ROWS.forEach((r) => {
  BY_KEY[r.key] = r;
});

function allowed(row) {
  return { allowed: true, row: row.matrixRow || row.id };
}

function denied(row, reason) {
  return { allowed: false, row: row.matrixRow || row.id, reason: reason };
}

/**
 * @param {string} action 见 ROWS[].key
 * @param {object} ctx
 * @returns {{allowed:boolean, row:number, reason?:string}}
 */
function can(action, ctx) {
  const row = BY_KEY[action];
  if (!row) return { allowed: false, row: 0, reason: 'UNKNOWN_ACTION' };

  const c = ctx || {};
  if (c.role === 'visitor') return denied(row, 'VISITOR');

  // 第 24 行：普通成员本人可退出；家庭 Owner 需先转让
  if (action === 'leaveFamily') {
    if (c.isSelf === false) return denied(row, 'FORBIDDEN');
    if (c.isFamilyOwner === true) return denied(row, 'OWNER_MUST_TRANSFER');
    return c.isMember === true ? allowed(row) : denied(row, 'FORBIDDEN');
  }

  let matched =
    (c.isMember === true && row.member === true) ||
    (c.isMealOwner === true && row.mealOwner === true) ||
    (c.isFamilyOwner === true && row.familyOwner === true);

  if (!matched) return denied(row, 'FORBIDDEN');
  if (row.condition === 'mealOpen' && c.mealStatus !== 'open') return denied(row, 'MEAL_LOCKED');
  return allowed(row);
}

/** 返回某上下文下所有允许的 action key（用于单测对照矩阵列） */
function allowedActions(ctx) {
  return ROWS.filter((r) => can(r.key, ctx).allowed).map((r) => r.key);
}

module.exports = { ROWS, BY_KEY, MATRIX_ROW_COUNT: 25, can, allowedActions };
