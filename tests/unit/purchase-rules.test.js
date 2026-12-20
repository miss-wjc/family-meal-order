/**
 * 采购折算规则（PRD v1.1 §5.3）单测 — 对应 docs/测试保障方案_v1.0.md TC-SHOP-*
 * 被测模块：miniprogram/utils/rules/purchase.js（纯函数，不依赖云服务）
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const purchase = require('../../miniprogram/utils/rules/purchase');

const {
  convertIngredient,
  roundQuantity,
  normalizeServings,
  generateShoppingItems,
  formatAmount,
} = purchase;

test('TC-SHOP-001 折算公式：standardServings=4、点 3 份、配料 200g → 需求 = 150g', () => {
  const r = convertIngredient({ name: '五花肉', amount: 200, unit: 'g' }, { totalServings: 3, standardServings: 4 });
  assert.deepEqual(r, { name: '五花肉', amount: 150, unit: 'g', asNeeded: false });
});

test('TC-SHOP-002 取整规则：计数类向上取整，计量类四舍五入', () => {
  assert.equal(roundQuantity(1.5, '个'), 2);
  assert.equal(roundQuantity(2.0000000001, '根'), 2); // 浮点噪声不误进位
  assert.equal(roundQuantity(1.0001, '把'), 2);
  assert.equal(roundQuantity(0.1, '勺'), 1);
  assert.equal(roundQuantity(1250.4, 'g'), 1250);
  assert.equal(roundQuantity(2.5, 'g'), 3);
  assert.equal(roundQuantity(1249.5, 'ml'), 1250);

  // 姜 1 个 / 4 份标准 × 3 份 = 0.75 个 → 1 个（向上取整）
  const ginger = convertIngredient({ name: '生姜', amount: 1, unit: '个' }, { totalServings: 3, standardServings: 4 });
  assert.equal(ginger.amount, 1);
  // 鸡蛋 3 个 / 4 份标准 × 1 份 = 0.75 个 → 1 个
  const egg = convertIngredient({ name: '鸡蛋', amount: 3, unit: '个' }, { totalServings: 1, standardServings: 4 });
  assert.equal(egg.amount, 1);
});

test('TC-SHOP-003 「适量」不折算；手改（edited）后重生成不被覆盖', () => {
  const salt = convertIngredient({ name: '盐', amount: '适量', unit: '适量' }, { totalServings: 9, standardServings: 2 });
  assert.deepEqual(salt, { name: '盐', amount: '适量', unit: '适量', asNeeded: true });
  assert.equal(formatAmount({ amount: '适量', unit: '适量' }), '适量');

  const menu = [
    {
      dishId: 'd-pork',
      snapshot: {
        standardServings: 4,
        ingredients: [
          { name: '五花肉', amount: 500, unit: 'g' },
          { name: '盐', amount: '适量', unit: '适量' },
        ],
      },
    },
  ];
  const orders = [{ dishId: 'd-pork', quantity: 4 }];
  const existing = [
    { name: '五花肉', unit: 'g', amount: 999, checked: false, edited: true, deleted: false, source: 'dish', sourceDishIds: ['d-pork'] },
    { name: '盐', unit: '适量', amount: '适量', checked: true, edited: true, deleted: false, source: 'dish', sourceDishIds: ['d-pork'] },
  ];
  const items = generateShoppingItems({ menu, orders, existingItems: existing });
  const pork = items.find((i) => i.name === '五花肉');
  const saltItem = items.find((i) => i.name === '盐');
  assert.equal(pork.amount, 999, 'edited 系统项不被重生成覆盖');
  assert.equal(pork.edited, true);
  assert.equal(saltItem.amount, '适量');
  assert.equal(saltItem.checked, true);
});

test('TC-SHOP-004 同名同单位合并：两道菜都含「五花肉 500g」→ 合并一行、数量相加', () => {
  const menu = [
    { dishId: 'd1', snapshot: { standardServings: 4, ingredients: [{ name: '五花肉', amount: 500, unit: 'g' }] } },
    { dishId: 'd2', snapshot: { standardServings: 2, ingredients: [{ name: '五花肉', amount: 500, unit: 'g' }] } },
  ];
  const orders = [
    { dishId: 'd1', quantity: 3 }, // 500 × 3 / 4 = 375
    { dishId: 'd2', quantity: 1 }, // 500 × 1 / 2 = 250
  ];
  const items = generateShoppingItems({ menu, orders });
  const pork = items.filter((i) => i.name === '五花肉');
  assert.equal(pork.length, 1);
  assert.equal(pork[0].amount, 625);
  assert.equal(pork[0].unit, 'g');
  assert.deepEqual(pork[0].sourceDishIds.slice().sort(), ['d1', 'd2']);
  assert.equal(pork[0].source, 'dish');
  assert.equal(pork[0].checked, false);
});

test('TC-SHOP-005 同名不同单位：不合并、不换算（「葱 2 根」与「葱 100g」各占一行）', () => {
  const menu = [
    { dishId: 'd1', snapshot: { standardServings: 1, ingredients: [{ name: '葱', amount: 2, unit: '根' }] } },
    { dishId: 'd2', snapshot: { standardServings: 1, ingredients: [{ name: '葱', amount: 100, unit: 'g' }] } },
  ];
  const orders = [
    { dishId: 'd1', quantity: 1 },
    { dishId: 'd2', quantity: 1 },
  ];
  const items = generateShoppingItems({ menu, orders });
  const onions = items.filter((i) => i.name === '葱');
  assert.equal(onions.length, 2);
  assert.equal(onions.find((i) => i.unit === '根').amount, 2);
  assert.equal(onions.find((i) => i.unit === 'g').amount, 100);
});

test('TC-SHOP-012 无订单：不产生任何采购项（空态，不生成空行）', () => {
  const menu = [
    { dishId: 'd-pork', snapshot: { standardServings: 4, ingredients: [{ name: '五花肉', amount: 500, unit: 'g' }] } },
  ];
  assert.deepEqual(generateShoppingItems({ menu, orders: [], existingItems: [] }), []);
  // 菜没被点（0 份）同样不生成
  assert.deepEqual(
    generateShoppingItems({ menu, orders: [{ dishId: 'other-dish', quantity: 2 }], existingItems: [] }),
    []
  );
});

test('边界：standardServings 缺省按 1；amount=0/空视为未填不生成；非法值显式报错', () => {
  assert.equal(normalizeServings(undefined), 1);
  assert.equal(normalizeServings(null), 1);
  assert.equal(normalizeServings(''), 1);
  assert.equal(normalizeServings(20), 20);
  assert.throws(() => normalizeServings(0), /INVALID_STANDARD_SERVINGS/);
  assert.throws(() => normalizeServings(21), /INVALID_STANDARD_SERVINGS/);
  assert.throws(() => normalizeServings(1.5), /INVALID_STANDARD_SERVINGS/);

  // 缺省 servings=1 → 200 × 3 / 1 = 600
  const r = convertIngredient({ name: '五花肉', amount: 200, unit: 'g' }, { totalServings: 3 });
  assert.equal(r.amount, 600);

  // 未填 / 0 / 空串 → 不生成
  assert.equal(convertIngredient({ name: '盐', amount: 0, unit: 'g' }, { totalServings: 2, standardServings: 1 }), null);
  assert.equal(convertIngredient({ name: '盐', amount: '0', unit: 'g' }, { totalServings: 2, standardServings: 1 }), null);
  assert.equal(convertIngredient({ name: '盐', amount: '', unit: 'g' }, { totalServings: 2, standardServings: 1 }), null);
  // 无份数 → 不生成
  assert.equal(convertIngredient({ name: '盐', amount: 2, unit: 'g' }, { totalServings: 0, standardServings: 1 }), null);
  // 「适量」即便单位写成 g，也归一为「适量」不折算
  assert.deepEqual(
    convertIngredient({ name: '盐', amount: '适量', unit: 'g' }, { totalServings: 5, standardServings: 1 }),
    { name: '盐', amount: '适量', unit: '适量', asNeeded: true }
  );
  // 未知单位 / 小到取整为 0 → 不静默当有效项
  assert.throws(() => roundQuantity(1, 'kg'), /INVALID_UNIT/);
  assert.throws(
    () => convertIngredient({ name: '盐', amount: 2, unit: 'kg' }, { totalServings: 1, standardServings: 1 }),
    /INVALID_UNIT/
  );
  assert.equal(convertIngredient({ name: '香料', amount: 0.1, unit: 'g' }, { totalServings: 1, standardServings: 10 }), null);
});

test('重生成保护：manual 永不覆盖且不并入系统行；checked 保留；deleted 不复活；普通系统项按新订单刷新或淘汰', () => {
  const menu = [
    {
      dishId: 'd-pork',
      snapshot: {
        standardServings: 4,
        ingredients: [
          { name: '五花肉', amount: 500, unit: 'g' },
          { name: '生姜', amount: 1, unit: '个' },
        ],
      },
    },
    {
      dishId: 'd-greens',
      snapshot: {
        standardServings: 2,
        ingredients: [
          { name: '上海青', amount: 300, unit: 'g' },
          { name: '蒜', amount: 2, unit: '个' },
        ],
      },
    },
  ];
  const orders = [{ dishId: 'd-pork', quantity: 4 }]; // 本餐只点了红烧肉

  const existing = [
    // 手动项：同名同单位也独立保留，不并入系统行
    { _id: 'm1', name: '五花肉', unit: 'g', amount: 600, source: 'manual', checked: false, edited: false, deleted: false },
    // 已勾选：保留原数量与勾选态
    { _id: 's1', name: '生姜', unit: '个', amount: 5, source: 'dish', checked: true, edited: false, deleted: false, sourceDishIds: ['d-pork'] },
    // 已软删：不复活
    { _id: 's2', name: '上海青', unit: 'g', amount: 300, source: 'dish', checked: false, edited: false, deleted: true, sourceDishIds: ['d-greens'] },
    // 已勾选但本餐已无需求：保留（不因重生成丢失）
    { _id: 's3', name: '蒜', unit: '个', amount: 3, source: 'dish', checked: true, edited: false, deleted: false, sourceDishIds: ['d-greens'] },
    // 普通系统项：本餐无需求 → 被本次重生成淘汰
    { _id: 's4', name: '料酒', unit: '勺', amount: 8, source: 'dish', checked: false, edited: false, deleted: false, sourceDishIds: ['d-greens'] },
  ];

  const items = generateShoppingItems({ menu, orders, existingItems: existing });

  // manual 五花肉 600 保留，同时另生成系统行 五花肉 500（新需求）
  const porkRows = items.filter((i) => i.name === '五花肉');
  assert.equal(porkRows.length, 2);
  assert.equal(porkRows.find((i) => i.source === 'manual').amount, 600);
  const sysPork = porkRows.find((i) => i.source === 'dish');
  assert.equal(sysPork.amount, 500);
  assert.equal(sysPork._id, undefined); // 新行，等待落库

  // checked 生姜 保留原数量 5、checked=true
  const ginger = items.find((i) => i.name === '生姜');
  assert.equal(ginger.amount, 5);
  assert.equal(ginger.checked, true);
  assert.equal(ginger._id, 's1');

  // deleted 上海青 保留 deleted=true，且不产生新的有效行
  const greens = items.filter((i) => i.name === '上海青');
  assert.equal(greens.length, 1);
  assert.equal(greens[0].deleted, true);
  assert.equal(greens[0]._id, 's2');

  // checked 蒜 无需求也保留
  const garlic = items.find((i) => i.name === '蒜');
  assert.equal(garlic.amount, 3);
  assert.equal(garlic.checked, true);

  // 普通系统项 料酒 无需求 → 被本次重生成淘汰
  assert.equal(items.some((i) => i.name === '料酒'), false);
});

test('普通系统项按当前订单刷新；多订单同一道菜合并份数；重复生成幂等', () => {
  const menu = [
    {
      dishId: 'd-tomato-egg',
      snapshot: {
        standardServings: 2,
        ingredients: [
          { name: '西红柿', amount: 2, unit: '个' },
          { name: '鸡蛋', amount: 3, unit: '个' },
        ],
      },
    },
  ];
  // 两人各点 1 份 → 总 2 份 → 西红柿 2 个、鸡蛋 3 个（按 2 份标准折算回 1 倍）
  const orders = [
    { dishId: 'd-tomato-egg', quantity: 1 },
    { dishId: 'd-tomato-egg', quantity: 1 },
  ];
  const existing = [
    { _id: 'x', name: '西红柿', unit: '个', amount: 99, checked: false, edited: false, deleted: false, source: 'dish', sourceDishIds: ['d-tomato-egg'] },
  ];
  const once = generateShoppingItems({ menu, orders, existingItems: existing });
  const tomato = once.find((i) => i.name === '西红柿');
  assert.equal(tomato._id, 'x');
  assert.equal(tomato.amount, 2);
  const egg = once.find((i) => i.name === '鸡蛋');
  assert.equal(egg.amount, 3);

  // 幂等：用第一次结果再生成一次，数据不变
  const twice = generateShoppingItems({ menu, orders, existingItems: once });
  assert.deepEqual(twice, once);
});
