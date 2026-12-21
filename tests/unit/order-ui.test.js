/**
 * S4 点单/汇总 UI 纯函数单测 — 对应 S4_点单与汇总_接口契约_v1.0.md §4/§5。
 * 被测模块：miniprogram/utils/order-ui.js（不依赖 wx / 云 SDK）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ui = require('../../miniprogram/utils/order-ui');

test('ORDER-UI cookCountText：K>0 → 做过 K 次；0/缺失 → 首次做', () => {
  assert.equal(ui.cookCountText(2), '做过 2 次');
  assert.equal(ui.cookCountText(0), '首次做');
  assert.equal(ui.cookCountText(undefined), '首次做');
  assert.equal(ui.cookCountText('3'), '做过 3 次');
});

test('ORDER-UI standardLine：标准 N 份 · 做过 K 次 / 首次做', () => {
  assert.equal(ui.standardLine(4, 2), '标准 4 份 · 做过 2 次');
  assert.equal(ui.standardLine(3, 0), '标准 3 份 · 首次做');
  assert.equal(ui.standardLine(undefined, 0), '标准 1 份 · 首次做');
});

test('ORDER-UI decoratePickItems：过滤 disabled、补做过次数/份数/忌口/占位/本地量', () => {
  const items = [
    { dishId: 10, name: '红烧肉', category: '家常菜', standardServings: 4, dietaryTags: ['蛋奶'], imageUrl: '', enabled: true },
    { dishId: 11, name: '已移出', enabled: false },
    { dishId: 12, name: '鲈鱼', category: '家常菜', standardServings: 3, dietaryTags: [], imageUrl: 'shared/a.png', enabled: true },
  ];
  const out = ui.decoratePickItems(items, { 10: 2 }, { 10: 1, 12: 3 });
  assert.equal(out.length, 2);
  assert.equal(out[0].cookText, '做过 2 次');
  assert.equal(out[0].standardText, '标准 4 份 · 做过 2 次');
  assert.equal(out[0].quantity, 1);
  assert.equal(out[0].imageDisplayUrl, '');
  assert.equal(out[0].imageFailed, false);
  assert.deepEqual(out[0].dietaryTags, ['蛋奶']);
  assert.equal(out[1].cookText, '首次做');
  assert.equal(out[1].quantity, 3);
});

test('ORDER-UI decoratePickItems：做过次数 RPC 失败（空对象）→ 全部首次做，不阻塞', () => {
  const out = ui.decoratePickItems([{ dishId: 1, name: '菜', enabled: true }], {}, {});
  assert.equal(out[0].cookCount, 0);
  assert.equal(out[0].cookText, '首次做');
});

test('ORDER-UI groupByCategory：按分类聚合，保持传入顺序，缺省归未分类', () => {
  const items = ui.decoratePickItems(
    [
      { dishId: 1, category: '家常菜', enabled: true },
      { dishId: 2, category: '汤羹', enabled: true },
      { dishId: 3, category: '家常菜', enabled: true },
      { dishId: 4, enabled: true },
    ],
    {},
    {}
  );
  const groups = ui.groupByCategory(items);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].category, '家常菜');
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[1].category, '汤羹');
  assert.equal(groups[2].category, '未分类');
});

test('ORDER-UI computePickFlags：open 可写；closed/archived 只读并显示结束态', () => {
  const open = ui.computePickFlags('open');
  assert.equal(open.readOnly, false);
  assert.equal(open.showStepper, true);
  assert.equal(open.showEnded, false);
  for (const s of ['closed', 'archived']) {
    const f = ui.computePickFlags(s);
    assert.equal(f.readOnly, true);
    assert.equal(f.showStepper, false);
    assert.equal(f.showEnded, true);
  }
});

test('ORDER-UI buildBottomBar：只统计自己 quantity>0 的菜与份数', () => {
  const items = ui.decoratePickItems(
    [
      { dishId: 1, name: 'A', enabled: true },
      { dishId: 2, name: 'B', enabled: true },
      { dishId: 3, name: 'C', enabled: true },
    ],
    {},
    { 1: 2, 2: 0, 3: 3 }
  );
  const bar = ui.buildBottomBar(items);
  assert.equal(bar.dishCount, 2);
  assert.equal(bar.totalQty, 5);
  assert.equal(bar.countText, '已点 2 道 · 5 份');
});

test('ORDER-UI nextQuantity：上限 20、下限 0', () => {
  assert.equal(ui.nextQuantity(0, 1), 1);
  assert.equal(ui.nextQuantity(19, 1), 20);
  assert.equal(ui.nextQuantity(20, 1), 20);
  assert.equal(ui.nextQuantity(1, -1), 0);
  assert.equal(ui.nextQuantity(0, -1), 0);
});

test('ORDER-UI decorateSummary：按菜/按人补 left 标注、份数、免责文案', () => {
  const raw = {
    byDish: [{ dishId: 1, totalQty: '3', dietaryTags: ['花生'], orderers: [{ userId: 'u1', quantity: 3, left: true }] }],
    byPerson: [{ userId: 'u1', left: true, items: [{ dishId: 1, quantity: '3' }] }],
    stats: { dishCount: '1', totalQty: '3', personCount: '1' },
  };
  const out = ui.decorateSummary(raw);
  assert.equal(out.byDish[0].totalQty, 3);
  assert.equal(out.byDish[0].orderers[0].leftText, '已退出');
  assert.equal(out.byPerson[0].leftText, '已退出');
  assert.equal(out.byPerson[0].items[0].quantity, 3);
  assert.equal(out.stats.dishCount, 1);
  assert.equal(out.disclaimer, '忌口信息由家人填写，请烹饪前核实');
});

test('ORDER-UI decorateSummary：空汇总 → 空数组 + 免责文案兜底', () => {
  const out = ui.decorateSummary({});
  assert.deepEqual(out.byDish, []);
  assert.deepEqual(out.byPerson, []);
  assert.equal(out.disclaimer, ui.DISCLAIMER);
});
