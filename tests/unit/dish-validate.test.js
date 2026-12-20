/**
 * 菜品表单校验纯函数单测 — 对应契约 v1.1 §2.1 / §2.2 / §2.4 / §3.3.1 与 TC-DISH-001 / 002 / 008（类型与地址校验部分）
 * 被测模块：miniprogram/utils/dish-validate.js（纯函数，不依赖 wx / 云服务）
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dv = require('../../miniprogram/utils/dish-validate');

const {
  DEFAULT_CATEGORIES,
  TAG_PRESETS,
  DIETARY_PRESETS,
  UNIT_OPTIONS,
  DIFFICULTY_OPTIONS,
  LIMITS,
  normalizeTags,
  normalizeIngredients,
  validateDishForm,
  buildDishPayload,
  buildSaveDishParams,
  difficultyLabel,
} = dv;

const VALID_PATH = 'shared/wx:owner/dishes/abc12345678.png';

function baseForm(overrides) {
  return Object.assign(
    {
      name: '红烧肉',
      category: '荤菜',
      standardServings: '4',
      ingredients: [
        { name: '五花肉', amount: '500', unit: 'g' },
        { name: '盐', amount: '适量', unit: 'g' },
      ],
      tags: ['费时', '辣'],
      dietaryTags: ['蛋奶'],
      cookware: '砂锅',
      difficulty: 'medium',
      imageUrl: VALID_PATH,
    },
    overrides || {}
  );
}

test('常量：分类 / 标签预设 / 忌口预设 / 单位枚举 / 难度选项', () => {
  assert.deepEqual(DEFAULT_CATEGORIES, ['荤菜', '素菜', '汤', '主食', '凉菜', '家常菜']);
  assert.deepEqual(TAG_PRESETS, ['辣', '凉', '儿童', '费时', '快手']);
  assert.deepEqual(DIETARY_PRESETS, ['花生', '海鲜', '蛋奶', '麸质']);
  assert.deepEqual(UNIT_OPTIONS, ['g', 'ml', '个', '根', '把', '勺']);
  assert.deepEqual(
    DIFFICULTY_OPTIONS.map((o) => o.value),
    ['', 'easy', 'medium', 'hard']
  );
  assert.deepEqual(
    DIFFICULTY_OPTIONS.map((o) => o.label),
    ['不设置', '简单', '中等', '困难']
  );
  assert.equal(LIMITS.INGREDIENT_MAX_ROWS, 50);
  assert.equal(LIMITS.TAG_MAX_ITEMS, 10);
});

test('TC-DISH-001 合法全字段：校验通过，payload 归一（trim、适量单位、去重）', () => {
  const res = validateDishForm(baseForm());
  assert.equal(res.ok, true);
  assert.equal(res.firstError, null);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.payload, {
    name: '红烧肉',
    category: '荤菜',
    ingredients: [
      { name: '五花肉', amount: 500, unit: 'g' },
      { name: '盐', amount: '适量', unit: '适量' },
    ],
    tags: ['费时', '辣'],
    dietaryTags: ['蛋奶'],
    standardServings: 4,
    cookware: '砂锅',
    difficulty: 'medium',
    imageUrl: VALID_PATH,
  });
});

test('空名 / 纯空白名 / 31 字名被拒；30 字名通过；首尾空白 trim', () => {
  for (const bad of ['', '   ', null, undefined, 123]) {
    const res = validateDishForm(baseForm({ name: bad }));
    assert.equal(res.ok, false);
    assert.deepEqual(res.firstError, { field: 'name', code: 'INVALID_DISH_NAME' });
  }
  const tooLong = validateDishForm(baseForm({ name: '菜'.repeat(31) }));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.firstError.code, 'INVALID_DISH_NAME');

  const max30 = validateDishForm(baseForm({ name: '菜'.repeat(30) }));
  assert.equal(max30.ok, true);
  assert.equal(max30.payload.name.length, 30);

  const trimmed = validateDishForm(baseForm({ name: '  番茄炒蛋  ' }));
  assert.equal(trimmed.payload.name, '番茄炒蛋');
});

test('分类：空 / 空白 / null → 未分类；trim；20 字通过；21 字 INVALID_CATEGORY', () => {
  for (const empty of ['', '   ', null, undefined]) {
    const res = validateDishForm(baseForm({ category: empty }));
    assert.equal(res.ok, true);
    assert.equal(res.payload.category, '未分类');
  }
  const trimmed = validateDishForm(baseForm({ category: '  汤  ' }));
  assert.equal(trimmed.payload.category, '汤');

  assert.equal(validateDishForm(baseForm({ category: '类'.repeat(20) })).ok, true);
  const tooLong = validateDishForm(baseForm({ category: '类'.repeat(21) }));
  assert.equal(tooLong.ok, false);
  assert.deepEqual(tooLong.firstError, { field: 'category', code: 'INVALID_CATEGORY' });
  assert.equal(validateDishForm(baseForm({ category: 12 })).firstError.code, 'INVALID_CATEGORY');
});

test('标准份数：缺省/空 → 1；1~20 整数（含数字字符串）通过；0/21/小数/负数/非法文本被拒', () => {
  for (const empty of ['', '  ', null, undefined]) {
    const res = validateDishForm(baseForm({ standardServings: empty }));
    assert.equal(res.ok, true);
    assert.equal(res.payload.standardServings, 1);
  }
  assert.equal(validateDishForm(baseForm({ standardServings: 1 })).payload.standardServings, 1);
  assert.equal(validateDishForm(baseForm({ standardServings: 20 })).payload.standardServings, 20);
  assert.equal(validateDishForm(baseForm({ standardServings: ' 6 ' })).payload.standardServings, 6);

  for (const bad of [0, 21, -1, 1.5, '0', '21', '2.5', '1.0', 'abc', '1e2', NaN, true]) {
    const res = validateDishForm(baseForm({ standardServings: bad }));
    assert.equal(res.ok, false, '应拒绝 ' + String(bad));
    assert.deepEqual(res.firstError, { field: 'standardServings', code: 'INVALID_SERVINGS' });
  }
});

test('厨具：可空；trim ≤20 字；21 字 INVALID_COOKWARE', () => {
  for (const empty of ['', '   ', null, undefined]) {
    const res = validateDishForm(baseForm({ cookware: empty }));
    assert.equal(res.ok, true);
    assert.equal(res.payload.cookware, '');
  }
  const trimmed = validateDishForm(baseForm({ cookware: '  烤箱  ' }));
  assert.equal(trimmed.payload.cookware, '烤箱');
  assert.equal(validateDishForm(baseForm({ cookware: '锅'.repeat(20) })).ok, true);
  const tooLong = validateDishForm(baseForm({ cookware: '锅'.repeat(21) }));
  assert.equal(tooLong.ok, false);
  assert.deepEqual(tooLong.firstError, { field: 'cookware', code: 'INVALID_COOKWARE' });
});

test('难度：空 / easy / medium / hard 通过；其他值 INVALID_DIFFICULTY', () => {
  for (const ok of ['', null, undefined, 'easy', 'medium', 'hard']) {
    const res = validateDishForm(baseForm({ difficulty: ok }));
    assert.equal(res.ok, true, '应通过 ' + String(ok));
  }
  assert.equal(validateDishForm(baseForm({ difficulty: 'easy' })).payload.difficulty, 'easy');
  assert.equal(validateDishForm(baseForm({ difficulty: '' })).payload.difficulty, '');
  for (const bad of ['EASY', '简单', 'expert', 'harder', 1]) {
    const res = validateDishForm(baseForm({ difficulty: bad }));
    assert.equal(res.ok, false, '应拒绝 ' + String(bad));
    assert.deepEqual(res.firstError, { field: 'difficulty', code: 'INVALID_DIFFICULTY' });
  }
  // 首尾空白按 trim 后判定（与服务端 btrim 口径一致）
  assert.equal(validateDishForm(baseForm({ difficulty: ' hard ' })).payload.difficulty, 'hard');
});

test('图片地址：空 / 空串 / 空白通过；合法存储 path 通过；外链、越权、穿越、空格、超长被拒', () => {
  for (const empty of ['', '   ', null, undefined]) {
    const res = validateDishForm(baseForm({ imageUrl: empty }));
    assert.equal(res.ok, true);
    assert.equal(res.payload.imageUrl, '');
  }

  for (const good of [
    'shared/<uid>/dishes/abc12345678.png',
    'shared/wx:owner/dishes/abc12345678.png',
    'shared/u1/dishes/abc1234567890.jpg',
    'users/u1/dishes/a.webp',
  ]) {
    const res = validateDishForm(baseForm({ imageUrl: good }));
    assert.equal(res.ok, true, '应通过 ' + good);
    assert.equal(res.payload.imageUrl, good);
  }

  const longPath = 'shared/u1/dishes/' + 'a'.repeat(501 - 'shared/u1/dishes/'.length - 4) + '.png';
  assert.equal(longPath.length, 501);
  const badList = [
    'https://example.com/a.png',
    'http://example.com/a.png',
    'shared/u1/../a.png',
    'other/u1/dishes/a.png',
    'shared/u1/dishes/a b.png',
    ' shared/u1/dishes/a.png',
    'shared/u1/dishes/a.png ',
    'shared//dishes/a.png',
    'shared/u1/dishes/',
    'shared/u1',
    'shared/u1/dishes/a.png?x=1',
    'shared/u1/dishes/a.png#frag',
    'shared\\u1\\dishes\\a.png',
    longPath,
  ];
  for (const bad of badList) {
    const res = validateDishForm(baseForm({ imageUrl: bad }));
    assert.equal(res.ok, false, '应拒绝 ' + bad);
    assert.deepEqual(res.firstError, { field: 'imageUrl', code: 'INVALID_IMAGE_URL' });
  }

  // 500 字内合法 path 应通过
  const maxLen = 'shared/u1/dishes/' + 'a'.repeat(500 - 'shared/u1/dishes/'.length - '.png'.length) + '.png';
  assert.equal(maxLen.length, 500);
  assert.equal(validateDishForm(baseForm({ imageUrl: maxLen })).ok, true);
});

test('TC-DISH-002 配料混合：数字+单位、适量、0、空用量→0、空行丢弃、小数、字符串数字、顺序保留', () => {
  const rows = [
    { name: ' 五花肉 ', amount: '500', unit: 'g' },
    { name: '', amount: '', unit: 'g' }, // 纯空白行丢弃
    { name: '盐', amount: '适量', unit: 'g' }, // 适量 → unit 强制 适量
    { name: '葱', amount: '', unit: '根' }, // 空用量 → 0
    { name: '姜', amount: '0', unit: '个' }, // 0 保留
    { name: ' ', amount: '  ', unit: 'ml' },
    { name: '香油', amount: 1.5, unit: '勺' },
    { name: '水', amount: ' 250 ', unit: 'ml' },
    { name: '八角', amount: '适量', unit: '适量' },
  ];
  const res = normalizeIngredients(rows);
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, [
    { name: '五花肉', amount: 500, unit: 'g' },
    { name: '盐', amount: '适量', unit: '适量' },
    { name: '葱', amount: 0, unit: '根' },
    { name: '姜', amount: 0, unit: '个' },
    { name: '香油', amount: 1.5, unit: '勺' },
    { name: '水', amount: 250, unit: 'ml' },
    { name: '八角', amount: '适量', unit: '适量' },
  ]);
  // 仅保留 name / amount / unit 三键
  res.value.forEach((item) => assert.deepEqual(Object.keys(item).sort(), ['amount', 'name', 'unit']));
});

test('配料：null/undefined/[] → []；非数组 → INVALID_INGREDIENT', () => {
  assert.deepEqual(normalizeIngredients(null), { ok: true, value: [] });
  assert.deepEqual(normalizeIngredients(undefined), { ok: true, value: [] });
  assert.deepEqual(normalizeIngredients([]), { ok: true, value: [] });
  const notArray = normalizeIngredients('五花肉 500g');
  assert.equal(notArray.ok, false);
  assert.equal(notArray.code, 'INVALID_INGREDIENT');
  assert.equal(notArray.field, 'ingredients');
});

test('配料错误定位：无名称有用量、名称超 20 字、负值、非数字、非法单位（含数值用量用"适量"）', () => {
  const noName = normalizeIngredients([{ name: '  ', amount: '500', unit: 'g' }]);
  assert.deepEqual(noName, { ok: false, code: 'INVALID_INGREDIENT', field: 'ingredients', rowIndex: 0, part: 'name' });

  const longName = normalizeIngredients([{ name: '肉'.repeat(21), amount: '1', unit: 'g' }]);
  assert.equal(longName.ok, false);
  assert.equal(longName.rowIndex, 0);
  assert.equal(longName.part, 'name');
  assert.equal(normalizeIngredients([{ name: '肉'.repeat(20), amount: '1', unit: 'g' }]).ok, true);

  for (const badAmount of ['-1', -1, 'abc', '1e3', 'NaN', NaN, Infinity, '1.2.3', '二两']) {
    const res = normalizeIngredients([
      { name: '五花肉', amount: '500', unit: 'g' },
      { name: '盐', amount: badAmount, unit: 'g' },
    ]);
    assert.equal(res.ok, false, '应拒绝用量 ' + String(badAmount));
    assert.equal(res.code, 'INVALID_INGREDIENT');
    assert.equal(res.rowIndex, 1);
    assert.equal(res.part, 'amount');
  }

  for (const badUnit of ['', 'kg', '斤', '适量', null, 5]) {
    const res = normalizeIngredients([{ name: '五花肉', amount: '500', unit: badUnit }]);
    assert.equal(res.ok, false, '应拒绝单位 ' + String(badUnit));
    assert.equal(res.rowIndex, 0);
    assert.equal(res.part, 'unit');
  }

  // 「适量」行忽略单位选择并强制 unit=适量
  const asNeeded = normalizeIngredients([{ name: '盐', amount: '适量', unit: 'kg' }]);
  assert.deepEqual(asNeeded.value, [{ name: '盐', amount: '适量', unit: '适量' }]);
});

test('配料行数上限 50：50 行通过；51 有效行 → INVALID_INGREDIENT(rowIndex=50, part=list)；空行不计入', () => {
  const rows50 = Array.from({ length: 50 }, (_, i) => ({ name: '料' + i, amount: '1', unit: 'g' }));
  assert.equal(normalizeIngredients(rows50).value.length, 50);

  const rows51 = rows50.concat([{ name: '料50', amount: '1', unit: 'g' }]);
  const res = normalizeIngredients(rows51);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'INVALID_INGREDIENT');
  assert.equal(res.rowIndex, 50);
  assert.equal(res.part, 'list');

  // 51 行里含 1 个纯空白行 → 有效 50 行通过
  const withBlank = rows50.concat([{ name: '', amount: '', unit: 'g' }]);
  assert.equal(normalizeIngredients(withBlank).value.length, 50);
});

test('配料非法通过 validateDishForm 暴露 rowIndex 并指向 field=ingredients', () => {
  const res = validateDishForm(
    baseForm({
      ingredients: [
        { name: '五花肉', amount: '500', unit: 'g' },
        { name: '盐', amount: '-2', unit: 'g' },
      ],
    })
  );
  assert.equal(res.ok, false);
  assert.deepEqual(res.firstError, {
    field: 'ingredients',
    code: 'INVALID_INGREDIENT',
    rowIndex: 1,
    part: 'amount',
  });
});

test('标签归一化：默认 []、trim、去空、去重保序、10 项 / 10 字上限', () => {
  assert.deepEqual(normalizeTags(null), { ok: true, value: [] });
  assert.deepEqual(normalizeTags(undefined), { ok: true, value: [] });
  assert.deepEqual(normalizeTags([]), { ok: true, value: [] });
  assert.deepEqual(normalizeTags([' 辣 ', '', '   ', '辣', '凉', '辣']), { ok: true, value: ['辣', '凉'] });

  const ten = Array.from({ length: 10 }, (_, i) => '标' + i);
  assert.deepEqual(normalizeTags(ten).value.length, 10);
  assert.equal(normalizeTags(['标'.repeat(10)]).ok, true);
  assert.equal(normalizeTags(['a'.repeat(10)]).value[0].length, 10);

  const eleven = Array.from({ length: 11 }, (_, i) => '标' + i);
  const r11 = normalizeTags(eleven);
  assert.equal(r11.ok, false);
  assert.equal(r11.code, 'INVALID_TAGS');
  assert.equal(r11.index, 10);

  const r11char = normalizeTags(['标'.repeat(11)]);
  assert.equal(r11char.ok, false);
  assert.equal(r11char.code, 'INVALID_TAGS');
  assert.equal(r11char.index, 0);

  assert.equal(normalizeTags('辣').ok, false);
  assert.equal(normalizeTags([{ a: 1 }]).ok, false);
  assert.equal(normalizeTags(['辣', 5]).index, 1);
});

test('validateDishForm：tags / dietaryTags 独立校验，错误码均为 INVALID_TAGS 且字段可区分', () => {
  const badTags = validateDishForm(baseForm({ tags: Array.from({ length: 11 }, (_, i) => 't' + i) }));
  assert.equal(badTags.ok, false);
  assert.deepEqual(badTags.firstError, { field: 'tags', code: 'INVALID_TAGS' });

  const badDietary = validateDishForm(baseForm({ dietaryTags: ['花'.repeat(11)] }));
  assert.equal(badDietary.ok, false);
  assert.deepEqual(badDietary.firstError, { field: 'dietaryTags', code: 'INVALID_TAGS' });

  // 两者都非法时按契约顺序 tags 在前
  const both = validateDishForm(baseForm({ tags: ['长'.repeat(11)], dietaryTags: [123] }));
  assert.deepEqual(both.errors.map((e) => e.field), ['tags', 'dietaryTags']);
  assert.deepEqual(both.firstError, { field: 'tags', code: 'INVALID_TAGS' });

  // 合法时保持独立与顺序
  const ok = validateDishForm(baseForm({ tags: ['辣', '辣', '儿童'], dietaryTags: ['花生', '蛋奶'] }));
  assert.deepEqual(ok.payload.tags, ['辣', '儿童']);
  assert.deepEqual(ok.payload.dietaryTags, ['花生', '蛋奶']);
});

test('validateDishForm：错误顺序 name → category → servings → ingredients → tags → dietaryTags → cookware → difficulty → imageUrl', () => {
  const res = validateDishForm({
    name: '',
    category: '类'.repeat(21),
    standardServings: 0,
    ingredients: [{ name: '', amount: '5', unit: 'g' }],
    tags: ['长'.repeat(11)],
    dietaryTags: '花生',
    cookware: '锅'.repeat(21),
    difficulty: 'expert',
    imageUrl: 'https://example.com/a.png',
  });
  assert.equal(res.ok, false);
  assert.deepEqual(
    res.errors.map((e) => [e.field, e.code]),
    [
      ['name', 'INVALID_DISH_NAME'],
      ['category', 'INVALID_CATEGORY'],
      ['standardServings', 'INVALID_SERVINGS'],
      ['ingredients', 'INVALID_INGREDIENT'],
      ['tags', 'INVALID_TAGS'],
      ['dietaryTags', 'INVALID_TAGS'],
      ['cookware', 'INVALID_COOKWARE'],
      ['difficulty', 'INVALID_DIFFICULTY'],
      ['imageUrl', 'INVALID_IMAGE_URL'],
    ]
  );
  assert.deepEqual(res.firstError, { field: 'name', code: 'INVALID_DISH_NAME' });
  assert.equal(res.payload.ingredients.length, 0);
});

test('空表单：仅 name 报错，其余给默认值（分类未分类、份数 1、数组空、可空字段空串）', () => {
  const res = validateDishForm({});
  assert.equal(res.ok, false);
  assert.deepEqual(res.errors, [{ field: 'name', code: 'INVALID_DISH_NAME' }]);
  assert.deepEqual(res.payload, {
    name: '',
    category: '未分类',
    ingredients: [],
    tags: [],
    dietaryTags: [],
    standardServings: 1,
    cookware: '',
    difficulty: '',
    imageUrl: '',
  });
  assert.equal(validateDishForm({ name: '蛋炒饭' }).ok, true);
});

test('buildDishPayload：通过返回 payload，不通过返回 null', () => {
  const payload = buildDishPayload(baseForm());
  assert.equal(payload.name, '红烧肉');
  assert.equal(payload.standardServings, 4);
  assert.equal(buildDishPayload(baseForm({ name: '' })), null);
  assert.equal(buildDishPayload(baseForm({ imageUrl: 'https://example.com/a.png' })), null);
});

test('buildSaveDishParams：新建/编辑映射为 save_dish 的 12 个 p_* 参数（空字段 → null）', () => {
  const payload = validateDishForm(
    baseForm({
      cookware: '',
      difficulty: '',
      imageUrl: '',
      dietaryTags: [],
      tags: [],
      ingredients: [],
    })
  ).payload;

  const created = buildSaveDishParams(payload, { familyId: 12, dishId: null, version: null });
  assert.deepEqual(Object.keys(created).sort(), [
    'p_category',
    'p_cookware',
    'p_dietary_tags',
    'p_difficulty',
    'p_dish_id',
    'p_family_id',
    'p_image_url',
    'p_ingredients',
    'p_name',
    'p_standard_servings',
    'p_tags',
    'p_version',
  ]);
  assert.deepEqual(created, {
    p_family_id: 12,
    p_dish_id: null,
    p_name: '红烧肉',
    p_category: '荤菜',
    p_ingredients: [],
    p_tags: [],
    p_dietary_tags: [],
    p_standard_servings: 4,
    p_cookware: null,
    p_difficulty: null,
    p_version: null,
    p_image_url: null,
  });

  const edited = buildSaveDishParams(validateDishForm(baseForm()).payload, {
    familyId: 12,
    dishId: 7,
    version: 3,
  });
  assert.equal(edited.p_family_id, 12);
  assert.equal(edited.p_dish_id, 7);
  assert.equal(edited.p_version, 3);
  assert.equal(edited.p_cookware, '砂锅');
  assert.equal(edited.p_difficulty, 'medium');
  assert.equal(edited.p_image_url, VALID_PATH);
  assert.deepEqual(edited.p_dietary_tags, ['蛋奶']);
  assert.deepEqual(edited.p_ingredients, [
    { name: '五花肉', amount: 500, unit: 'g' },
    { name: '盐', amount: '适量', unit: '适量' },
  ]);
});

test('difficultyLabel：""→不设置；easy→简单；medium→中等；hard→困难；未知 → ""', () => {
  assert.equal(difficultyLabel(''), '不设置');
  assert.equal(difficultyLabel('easy'), '简单');
  assert.equal(difficultyLabel('medium'), '中等');
  assert.equal(difficultyLabel('hard'), '困难');
  assert.equal(difficultyLabel(null), '不设置');
  assert.equal(difficultyLabel(undefined), '不设置');
  assert.equal(difficultyLabel('expert'), '');
});
