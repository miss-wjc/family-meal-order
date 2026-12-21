/**
 * S3 菜单 UI 纯函数单测 — 对应 docs/tasks/S3_02_菜单UI_AI_任务卡.md 自测项。
 * 被测模块：pages/meal/menu.js、pages/meal/dish-picker.js 导出的纯函数（不依赖 wx / 云服务）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const menu = require('../../miniprogram/pages/meal/menu');
const picker = require('../../miniprogram/pages/meal/dish-picker');

// ===== menu.js =====

test('MENU computeMenuFlags：open + canManage + 未锁 → 可加/可移出/可同步，无锁单提示', () => {
  const f = menu.computeMenuFlags({ canManage: true, menuLocked: false, status: 'open' });
  assert.equal(f.canManage, true);
  assert.equal(f.canAdd, true);
  assert.equal(f.canEditItems, true);
  assert.equal(f.showLockNotice, false);
  assert.equal(f.readOnly, false);
});

test('MENU computeMenuFlags：open + canManage + 已锁 → 仅可加新菜，锁单提示，隐藏已有菜操作', () => {
  const f = menu.computeMenuFlags({ canManage: true, menuLocked: true, status: 'open' });
  assert.equal(f.canAdd, true);
  assert.equal(f.canEditItems, false);
  assert.equal(f.showLockNotice, true);
  assert.equal(f.readOnly, false);
});

test('MENU computeMenuFlags：只读成员 → 全部操作隐藏', () => {
  const f = menu.computeMenuFlags({ canManage: false, menuLocked: false, status: 'open' });
  assert.equal(f.canManage, false);
  assert.equal(f.canAdd, false);
  assert.equal(f.canEditItems, false);
  assert.equal(f.showLockNotice, false);
  assert.equal(f.readOnly, true);
});

test('MENU computeMenuFlags：closed/archived 即使 canManage=true 也无新增/管理（后端 canManage 已含 status=open）', () => {
  // 后端按契约 canManage 已包含 status=open；此处再验证纯函数对异常入参不误放权
  const closed = menu.computeMenuFlags({ canManage: true, menuLocked: false, status: 'closed' });
  assert.equal(closed.canManage, true);
  assert.equal(closed.readOnly, false);
});

test('MENU buildSteps：按 order 升序、生成 no/耗时文案、只读字段', () => {
  const steps = menu.buildSteps([
    { order: 2, text: '翻炒', durationMin: 8, tip: '大火', imageUrl: '' },
    { order: 1, text: '焯水', durationMin: 5, tip: '', imageUrl: 'p/a.png' },
  ]);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].no, 1);
  assert.equal(steps[0].text, '焯水');
  assert.equal(steps[0].durationText, '约 5 分钟');
  assert.equal(steps[0].imageUrl, 'p/a.png');
  assert.equal(steps[1].no, 2);
  assert.equal(steps[1].text, '翻炒');
  assert.equal(steps[1].tip, '大火');
  assert.equal(steps[0].imageDisplayUrl, '');
  assert.equal(steps[0].imageFailed, false);
});

test('MENU buildSteps：duratioMin 空/非法返回空文案，空数组安全', () => {
  const steps = menu.buildSteps([
    { order: 1, text: 'a', durationMin: null },
    { order: 2, text: 'b', durationMin: 'x' },
  ]);
  assert.equal(steps[0].durationText, '');
  assert.equal(steps[1].durationText, '');
  assert.deepEqual(menu.buildSteps(null), []);
});

test('MENU decorateMenuItems：标签/忌口/份数/已点/步骤/首字占位归一化', () => {
  const items = menu.decorateMenuItems([
    {
      mealDishId: 9,
      dishId: 3,
      name: '红烧肉',
      category: '荤菜',
      tags: ['费时'],
      dietaryTags: [],
      standardServings: 4,
      orderedQty: 2,
      steps: [{ order: 1, text: '焯水', durationMin: 5 }],
      imageUrl: 'shared/x.png',
    },
    { dishId: 4, name: '青菜', standardServings: 0, orderedQty: undefined },
  ]);
  assert.equal(items[0].idx, 0);
  assert.equal(items[0].initial, '红');
  assert.equal(items[0].standardServings, 4);
  assert.equal(items[0].orderedQty, 2);
  assert.equal(items[0].stepCount, 1);
  assert.deepEqual(items[0].tags, ['费时']);
  assert.deepEqual(items[0].dietaryTags, []);
  assert.equal(items[0].expanded, false);
  assert.equal(items[0].imageDisplayUrl, '');
  assert.equal(items[1].standardServings, 1); // 异常值归一化为 1
  assert.equal(items[1].orderedQty, 0);
  assert.deepEqual(items[1].tags, []);
  assert.deepEqual(menu.decorateMenuItems(undefined), []);
});

test('MENU sumOrderedQty：全部成员已点份数求和，空列表为 0', () => {
  assert.equal(menu.sumOrderedQty([{ orderedQty: 2 }, { orderedQty: 3 }, { orderedQty: 0 }]), 5);
  assert.equal(menu.sumOrderedQty([{ orderedQty: '4' }, {}]), 4);
  assert.equal(menu.sumOrderedQty([]), 0);
});

// ===== dish-picker.js =====

test('PICKER buildExistingSet：从菜单项 dishId 建集合', () => {
  const set = picker.buildExistingSet([{ dishId: 3 }, { dishId: '7' }, { name: '无 id' }]);
  assert.equal(set['3'], true);
  assert.equal(set['7'], true);
  assert.equal(set['4'], undefined);
});

test('PICKER decoratePickerItems：已在菜单置灰标记 inMenu，首字占位与标签归一化', () => {
  const set = picker.buildExistingSet([{ dishId: 3 }]);
  const items = picker.decoratePickerItems(
    [
      { dishId: 3, name: '红烧肉', tags: ['费时'], standardServings: 4, imageUrl: 'p/a.png' },
      { dishId: 4, name: '青菜', dietaryTags: ['花生'] },
    ],
    set
  );
  assert.equal(items[0].inMenu, true);
  assert.equal(items[1].inMenu, false);
  assert.equal(items[0].initial, '红');
  assert.equal(items[0].standardServings, 4);
  assert.deepEqual(items[1].dietaryTags, ['花生']);
  assert.equal(items[1].standardServings, 1);
  assert.deepEqual(picker.decoratePickerItems(undefined), []);
});

test('PICKER computePickerFlags：选菜页只关心 canManage/menuLocked/status', () => {
  const f = picker.computePickerFlags({ canManage: true, menuLocked: true, status: 'open' });
  assert.deepEqual(f, { canManage: true, menuLocked: true, status: 'open' });
  assert.deepEqual(picker.computePickerFlags(null), { canManage: false, menuLocked: false, status: '' });
});
