/**
 * 聚餐状态机（PRD v1.1 §5.1 / §5.2）单测 — 对应 docs/测试保障方案_v1.0.md TC-MEAL-*
 * 被测模块：miniprogram/utils/rules/meal-state.js（纯函数，不依赖云服务）
 * 说明：TC-MEAL-010（锁单与点单并发）必须由数据库事务验证，纯函数层无法证明，保留 todo。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const state = require('../../miniprogram/utils/rules/meal-state');

const { ERR, DAY_MS, transition, checkOrderWrite, checkShoppingWrite, shouldAutoArchive } = state;
const owner = { isMealOwner: true };
const member = { isMember: true };
const familyOwner = { isFamilyOwner: true };

test('TC-MEAL-005 锁单 open→closed：点单/改单/删单被拒（MEAL_LOCKED）；仅发起人/家庭 Owner 可锁单', () => {
  const open = { status: 'open' };
  assert.deepEqual(checkOrderWrite(open), { ok: true });

  // 成员不能锁单
  assert.deepEqual(transition(open, 'close', member, 1000), { ok: false, code: ERR.FORBIDDEN });
  // 发起人锁单
  const closedRes = transition(open, 'close', owner, 1000);
  assert.equal(closedRes.ok, true);
  assert.equal(closedRes.patch.status, 'closed');

  // closed 后点单/改单/删单一律 MEAL_LOCKED
  const closed = { status: 'closed' };
  assert.deepEqual(checkOrderWrite(closed), { ok: false, code: ERR.MEAL_LOCKED });
  // 重复锁单 → INVALID_STATE
  assert.deepEqual(transition(closed, 'close', owner, 2000), { ok: false, code: ERR.INVALID_STATE });
});

test('TC-MEAL-006 重开 closed→open：仅未归档、仅发起人/家庭 Owner 可重开；member 调用被拒', () => {
  const closed = { status: 'closed' };
  assert.deepEqual(transition(closed, 'reopen', member, 1000), { ok: false, code: ERR.FORBIDDEN });

  const byMealOwner = transition(closed, 'reopen', owner, 1000);
  assert.equal(byMealOwner.ok, true);
  assert.equal(byMealOwner.patch.status, 'open');
  assert.equal(byMealOwner.patch.closedAt, null);

  assert.equal(transition(closed, 'reopen', familyOwner, 1000).ok, true);

  // 已归档不可重开
  const archived = { status: 'archived', archivedAt: 500 };
  assert.deepEqual(transition(archived, 'reopen', owner, 1000), { ok: false, code: ERR.INVALID_STATE });
  assert.deepEqual(transition(archived, 'reopen', familyOwner, 1000), { ok: false, code: ERR.INVALID_STATE });

  // open 状态没有重开语义
  assert.deepEqual(transition({ status: 'open' }, 'reopen', owner, 1000), { ok: false, code: ERR.INVALID_STATE });
});

test('TC-MEAL-007 自动归档：聚餐时间 +7 天 → archived；只读；不可重开', () => {
  const mealTime = Date.parse('2026-12-20T18:00:00+08:00');
  const meal = { status: 'open', mealTime };

  assert.equal(shouldAutoArchive(meal, mealTime + 6 * DAY_MS), false);
  assert.equal(shouldAutoArchive(meal, mealTime + 7 * DAY_MS - 1), false);
  assert.equal(shouldAutoArchive(meal, mealTime + 7 * DAY_MS), true);

  // 未到期 / 非法时间不归档
  assert.deepEqual(transition(meal, 'autoArchive', {}, mealTime + 6 * DAY_MS), { ok: false, code: ERR.INVALID_STATE });
  assert.equal(shouldAutoArchive({ status: 'open' }, Date.now()), false);
  // 已归档 / 已删除不重复归档
  assert.equal(shouldAutoArchive({ status: 'archived', mealTime }, mealTime + 30 * DAY_MS), false);
  assert.equal(shouldAutoArchive({ status: 'open', mealTime, deletedAt: 1 }, mealTime + 8 * DAY_MS), false);

  const res = transition(meal, 'autoArchive', {}, mealTime + 7 * DAY_MS);
  assert.equal(res.ok, true);
  assert.equal(res.patch.status, 'archived');
  assert.equal(res.patch.archivedAt, mealTime + 7 * DAY_MS);

  const archived = { status: 'archived' };
  // 只读：点单与采购写全部拒绝
  assert.deepEqual(checkOrderWrite(archived), { ok: false, code: ERR.MEAL_LOCKED });
  assert.deepEqual(checkShoppingWrite(archived), { ok: false, code: ERR.MEAL_LOCKED });
  assert.equal(state.canEditMealInfo(archived), false);
  // 不可重开
  assert.deepEqual(transition(archived, 'reopen', owner, mealTime + 8 * DAY_MS), { ok: false, code: ERR.INVALID_STATE });
});

test('TC-MEAL-008 软删/恢复：deletedAt 写入后内容不可访问；7 天内恢复', () => {
  const meal = { status: 'open', deletedAt: 1000 };

  assert.equal(state.isDeleted(meal), true);
  assert.equal(state.canView(meal), false);
  assert.deepEqual(checkOrderWrite(meal), { ok: false, code: ERR.MEAL_DELETED });

  // 仅发起人 / 家庭 Owner 可恢复
  assert.deepEqual(transition(meal, 'restore', member, 1000 + 3 * DAY_MS), { ok: false, code: ERR.FORBIDDEN });
  const restored = transition(meal, 'restore', owner, 1000 + 3 * DAY_MS);
  assert.equal(restored.ok, true);
  assert.equal(restored.patch.deletedAt, null);

  // 恢复后内容可访问（成员/订单/采购/步骤数据在库中未物理删除，由落库层保证）
  const after = Object.assign({}, meal, restored.patch);
  assert.equal(state.canView(after), true);
  assert.deepEqual(checkOrderWrite(after), { ok: true });

  // 删除：仅发起人 / 家庭 Owner
  assert.deepEqual(transition({ status: 'open' }, 'delete', member, 5000), { ok: false, code: ERR.FORBIDDEN });
  const del = transition({ status: 'open' }, 'delete', owner, 5000);
  assert.equal(del.ok, true);
  assert.equal(del.patch.deletedAt, 5000);
  // 未删除的聚餐调 restore → INVALID_STATE
  assert.deepEqual(transition({ status: 'open' }, 'restore', owner, 6000), { ok: false, code: ERR.INVALID_STATE });
});

test('TC-MEAL-009 软删超 7 天：恢复返回 RESTORE_EXPIRED', () => {
  const meal = { status: 'open', deletedAt: 1000 };
  // 边界：正好满 7 天仍可恢复
  assert.equal(transition(meal, 'restore', owner, 1000 + 7 * DAY_MS).ok, true);
  // 超过 7 天 1ms → 已过期
  assert.deepEqual(transition(meal, 'restore', owner, 1000 + 7 * DAY_MS + 1), {
    ok: false,
    code: ERR.RESTORE_EXPIRED,
  });
  assert.deepEqual(transition(meal, 'restore', familyOwner, 1000 + 30 * DAY_MS), {
    ok: false,
    code: ERR.RESTORE_EXPIRED,
  });
});

test.todo('TC-MEAL-010 锁单与点单并发：结果二选一且一致——订单落入且 open，或订单被拒且 closed（需数据库事务/RPC 集成验证）');

test('TC-MEAL-011 改时间/信息：仅未锁单可改；已锁单/归档不可改', () => {
  assert.equal(state.canEditMealInfo({ status: 'open' }), true);
  assert.equal(state.canEditMealInfo({ status: 'closed' }), false);
  assert.equal(state.canEditMealInfo({ status: 'archived' }), false);
  assert.equal(state.canEditMealInfo({ status: 'open', deletedAt: 1 }), false);
});

test('menuLocked 规则：任一订单存在后旧菜冻结、新菜可加（即时快照）；closed 后菜单冻结', () => {
  const openUnlocked = { status: 'open', menuLocked: false };
  const openLocked = { status: 'open', menuLocked: true };
  const closed = { status: 'closed', menuLocked: true };
  const archived = { status: 'archived', menuLocked: true };

  // 未锁：可加、可移出、可同步快照
  assert.equal(state.canAddDishToMenu(openUnlocked), true);
  assert.equal(state.canRemoveDishFromMenu(openUnlocked), true);
  assert.equal(state.canSyncSnapshot(openUnlocked), true);

  // 首单后：新菜仍可加；已有菜不可移出/同步，快照冻结
  assert.equal(state.canAddDishToMenu(openLocked), true);
  assert.equal(state.canRemoveDishFromMenu(openLocked), false);
  assert.equal(state.canSyncSnapshot(openLocked), false);

  // closed / archived：菜单完全冻结
  [closed, archived].forEach((meal) => {
    assert.equal(state.canAddDishToMenu(meal), false);
    assert.equal(state.canRemoveDishFromMenu(meal), false);
    assert.equal(state.canSyncSnapshot(meal), false);
  });

  // 采购写：open / closed 允许；archived / deleted 拒绝
  assert.deepEqual(checkShoppingWrite({ status: 'open' }), { ok: true });
  assert.deepEqual(checkShoppingWrite({ status: 'closed' }), { ok: true });
  assert.deepEqual(checkShoppingWrite({ status: 'archived' }), { ok: false, code: ERR.MEAL_LOCKED });
  assert.deepEqual(checkShoppingWrite({ status: 'open', deletedAt: 1 }), { ok: false, code: ERR.MEAL_DELETED });
});
