/**
 * 步骤纯校验与本地编辑操作单测（契约 v1.1 §2.3 / §3.4；TC-DISH-003 / 004 的纯函数部分）
 * 被测模块：miniprogram/utils/step-validate.js（纯函数，不依赖 wx / 云服务）
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sv = require('../../miniprogram/utils/step-validate');

const {
  LIMITS,
  createStep,
  normalizeSteps,
  validateSteps,
  addStep,
  removeStep,
  moveStep,
  updateStep,
} = sv;

function step(order, text, durationMin, tip, imageUrl) {
  return {
    order: order,
    text: text === undefined ? '步骤' + order : text,
    durationMin: durationMin === undefined ? null : durationMin,
    tip: tip === undefined ? '' : tip,
    imageUrl: imageUrl === undefined ? '' : imageUrl,
  };
}

test('createStep：空模板字段与契约 §2.3 一致', () => {
  assert.deepEqual(createStep(3), {
    order: 3,
    text: '',
    durationMin: null,
    tip: '',
    imageUrl: '',
  });
});

test('合法 1~3 步：通过并返回 trim 后的规范值；空数组合法', () => {
  const one = validateSteps([step(1, '五花肉切块焯水', 5, '加姜片', '')]);
  assert.equal(one.ok, true);
  assert.deepEqual(one.errors, []);
  assert.equal(one.firstError, null);
  assert.deepEqual(one.value, [
    { order: 1, text: '五花肉切块焯水', durationMin: 5, tip: '加姜片', imageUrl: '' },
  ]);

  const three = validateSteps([
    step(1, '  切肉  ', 0, '  ', ''),
    step(2, '下锅', '10', '小火慢炖', 'shared/wx:owner/dishes/abc1234567890.png'),
    step(3, '收汁', null),
  ]);
  assert.equal(three.ok, true);
  assert.deepEqual(three.value, [
    { order: 1, text: '切肉', durationMin: 0, tip: '', imageUrl: '' },
    { order: 2, text: '下锅', durationMin: 10, tip: '小火慢炖', imageUrl: 'shared/wx:owner/dishes/abc1234567890.png' },
    { order: 3, text: '收汁', durationMin: null, tip: '', imageUrl: '' },
  ]);

  const empty = validateSteps([]);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.value, []);
  assert.deepEqual(empty.errors, []);
  assert.equal(empty.firstError, null);
});

test('text：空串/纯空白/501 字拒（INVALID_STEP_TEXT）；500 字通过；非字符串拒', () => {
  ['', '   ', '\n\t '].forEach((bad) => {
    const res = validateSteps([step(1, bad)]);
    assert.equal(res.ok, false);
    assert.equal(res.firstError.index, 0);
    assert.equal(res.firstError.field, 'text');
    assert.equal(res.firstError.code, 'INVALID_STEP_TEXT');
    assert.equal(res.value, undefined);
  });

  const max500 = '好'.repeat(500);
  const okRes = validateSteps([step(1, max500)]);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value[0].text.length, 500);

  const over = validateSteps([step(1, '好'.repeat(501))]);
  assert.equal(over.ok, false);
  assert.equal(over.firstError.code, 'INVALID_STEP_TEXT');

  // trim 后 500 字可接受（首尾空白不计）
  const padded = validateSteps([step(1, '  ' + max500 + '  ')]);
  assert.equal(padded.ok, true);
  assert.equal(padded.value[0].text.length, 500);

  assert.equal(validateSteps([step(1, 123)]).firstError.code, 'INVALID_STEP_TEXT');
  assert.equal(validateSteps([step(1, null)]).firstError.code, 'INVALID_STEP_TEXT');
});

test('durationMin：0/600/整数字符串通过；null/空串/缺省归一为 null；-1/601/小数/非数字拒（INVALID_STEP_DURATION）', () => {
  const pass = validateSteps([
    step(1, 'a', 0),
    step(2, 'b', 600),
    step(3, 'c', '5'),
    step(4, 'd', ' 12 '),
    step(5, 'e', '0'),
    step(6, 'f', '600'),
    step(7, 'g', null),
    step(8, 'h', ''),
    step(9, 'i', '   '),
    step(10, 'j', undefined),
  ]);
  assert.equal(pass.ok, true);
  assert.deepEqual(
    pass.value.map((item) => item.durationMin),
    [0, 600, 5, 12, 0, 600, null, null, null, null]
  );

  const badValues = [-1, 601, 1.5, '5.5', '1.5', '-1', '601', 'abc', '5分钟', '1e2', true, NaN, Infinity, [], {}];
  badValues.forEach((bad, i) => {
    const raw = step(1, '耗时非法' + i, bad);
    const res = validateSteps([raw]);
    assert.equal(res.ok, false, 'durationMin=' + String(bad) + ' 应被拒');
    assert.equal(res.firstError.index, 0);
    assert.equal(res.firstError.field, 'durationMin');
    assert.equal(res.firstError.code, 'INVALID_STEP_DURATION');
  });
});

test('tip：200 字通过、201 字拒（INVALID_STEP_TIP）；trim；空/缺省为 ""', () => {
  const okRes = validateSteps([
    step(1, 'a', null, '贴'.repeat(200)),
    step(2, 'b', null, '  ' + '贴'.repeat(200) + '  '),
    step(3, 'c', null, ''),
    step(4, 'd', null, null),
    step(5, 'e', null, undefined),
  ]);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value[0].tip.length, 200);
  assert.equal(okRes.value[1].tip.length, 200);
  assert.equal(okRes.value[2].tip, '');
  assert.equal(okRes.value[3].tip, '');
  assert.equal(okRes.value[4].tip, '');

  const over = validateSteps([step(1, 'a', null, '贴'.repeat(201))]);
  assert.equal(over.ok, false);
  assert.equal(over.firstError.index, 0);
  assert.equal(over.firstError.field, 'tip');
  assert.equal(over.firstError.code, 'INVALID_STEP_TIP');

  assert.equal(validateSteps([step(1, 'a', null, 123)]).firstError.code, 'INVALID_STEP_TIP');
});

test('imageUrl：500 字通过、501 字拒（INVALID_STEP_IMAGE）；既有值原样透传保留', () => {
  const path = 'shared/wx:owner/dishes/abc1234567890.png';
  const okRes = validateSteps([
    step(1, 'a', null, '', '  ' + path + '  '),
    step(2, 'b', null, '', 'x'.repeat(500)),
  ]);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value[0].imageUrl, path);
  assert.equal(okRes.value[1].imageUrl.length, 500);

  const over = validateSteps([step(1, 'a', null, '', 'x'.repeat(501))]);
  assert.equal(over.ok, false);
  assert.equal(over.firstError.index, 0);
  assert.equal(over.firstError.field, 'imageUrl');
  assert.equal(over.firstError.code, 'INVALID_STEP_IMAGE');

  assert.equal(validateSteps([step(1, 'a', null, '', 123)]).firstError.code, 'INVALID_STEP_IMAGE');
});

test('order 必须等于 index+1：非连续 [1,3] / 从 0 开始 / 重复 / 缺省均拒（INVALID_STEP_ORDER）', () => {
  const gap = validateSteps([step(1, 'a'), step(3, 'b')]);
  assert.equal(gap.ok, false);
  assert.deepEqual(gap.firstError, { index: 1, field: 'order', code: 'INVALID_STEP_ORDER' });

  const fromZero = validateSteps([step(0, 'a'), step(1, 'b')]);
  assert.equal(fromZero.ok, false);
  assert.deepEqual(fromZero.firstError, { index: 0, field: 'order', code: 'INVALID_STEP_ORDER' });

  const dup = validateSteps([step(1, 'a'), step(1, 'b')]);
  assert.equal(dup.ok, false);
  assert.deepEqual(dup.firstError, { index: 1, field: 'order', code: 'INVALID_STEP_ORDER' });

  const missing = validateSteps([{ text: 'a', durationMin: null, tip: '', imageUrl: '' }]);
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.firstError, { index: 0, field: 'order', code: 'INVALID_STEP_ORDER' });

  const stringOrder = validateSteps([step('1', 'a')]);
  assert.equal(stringOrder.ok, false);
  assert.equal(stringOrder.firstError.code, 'INVALID_STEP_ORDER');
});

test('列表级校验：>50 步 / 非数组 / 项非对象 → INVALID_STEP_LIST', () => {
  const fiftyOne = [];
  for (let i = 0; i < 51; i += 1) fiftyOne.push(step(i + 1, '步骤' + (i + 1)));
  const over = validateSteps(fiftyOne);
  assert.equal(over.ok, false);
  assert.equal(over.firstError.code, 'INVALID_STEP_LIST');
  assert.equal(over.firstError.index, -1);
  assert.equal(over.firstError.field, 'steps');

  const fifty = fiftyOne.slice(0, 50);
  const okRes = validateSteps(fifty);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value.length, 50);

  [null, undefined, 'steps', 123, { 0: step(1) }].forEach((bad) => {
    const res = validateSteps(bad);
    assert.equal(res.ok, false);
    assert.equal(res.firstError.code, 'INVALID_STEP_LIST');
    assert.equal(res.value, undefined);
  });

  [null, 'text', 1, [], undefined].forEach((bad) => {
    const res = validateSteps([bad]);
    assert.equal(res.ok, false);
    assert.equal(res.firstError.index, 0);
    assert.equal(res.firstError.field, 'step');
    assert.equal(res.firstError.code, 'INVALID_STEP_LIST');
  });
});

test('errors 收集全部错误、firstError 取第一个（按步骤下标与字段顺序）', () => {
  const res = validateSteps([
    step(1, '正常', 5),
    step(2, '   ', -1, '贴'.repeat(201)),
    step(3, '也正常', 3),
  ]);
  assert.equal(res.ok, false);
  assert.equal(res.value, undefined);
  assert.deepEqual(res.firstError, { index: 1, field: 'text', code: 'INVALID_STEP_TEXT' });
  assert.deepEqual(
    res.errors.map((e) => e.index + ':' + e.field + ':' + e.code),
    [
      '1:text:INVALID_STEP_TEXT',
      '1:durationMin:INVALID_STEP_DURATION',
      '1:tip:INVALID_STEP_TIP',
    ]
  );
});

test('normalizeSteps：按 index 重排 order、规范为 5 键、不修改输入数组', () => {
  const input = [
    { order: 9, text: ' a ', durationMin: '5', tip: undefined, imageUrl: null, extra: 'drop' },
    { order: 0, text: 'b', durationMin: '', tip: 'ti', imageUrl: 'p' },
    { text: 'c', durationMin: 'abc' },
  ];
  const snapshot = JSON.stringify(input);
  const out = normalizeSteps(input);

  assert.equal(JSON.stringify(input), snapshot);
  assert.notEqual(out, input);
  assert.deepEqual(out, [
    { order: 1, text: ' a ', durationMin: 5, tip: '', imageUrl: '' },
    { order: 2, text: 'b', durationMin: null, tip: 'ti', imageUrl: 'p' },
    { order: 3, text: 'c', durationMin: 'abc', tip: '', imageUrl: '' },
  ]);
  assert.equal(Object.keys(out[0]).length, 5);

  // 非数组 → []
  assert.deepEqual(normalizeSteps(null), []);
  assert.deepEqual(normalizeSteps('x'), []);

  // 规范化后非法耗时仍保留，validateSteps 可拦截
  const checked = validateSteps(out);
  assert.equal(checked.ok, false);
  assert.deepEqual(checked.firstError, { index: 2, field: 'durationMin', code: 'INVALID_STEP_DURATION' });
});

test('addStep：追加空步骤、不改原数组、最多 50 步', () => {
  const base = [step(1, '切菜', 5)];
  const snapshot = JSON.stringify(base);
  const added = addStep(base);
  assert.equal(JSON.stringify(base), snapshot);
  assert.notEqual(added, base);
  assert.equal(added.length, 2);
  assert.deepEqual(added[0], { order: 1, text: '切菜', durationMin: 5, tip: '', imageUrl: '' });
  assert.deepEqual(added[1], createStep(2));

  // 空数组
  const first = addStep([]);
  assert.deepEqual(first, [createStep(1)]);
  assert.deepEqual(addStep(null), [createStep(1)]);

  // 上限 50
  let list = [];
  for (let i = 0; i < 55; i += 1) list = addStep(list);
  assert.equal(list.length, LIMITS.MAX_STEPS);
  assert.equal(list[49].order, 50);
  const full = addStep(list);
  assert.equal(full.length, 50);
  assert.notEqual(full, list);
});

test('removeStep：删除后重排 order 1..n；不改原数组；越界返回规范化副本', () => {
  const base = [step(1, '一'), step(2, '二'), step(3, '三')];
  const snapshot = JSON.stringify(base);
  const removed = removeStep(base, 1);
  assert.equal(JSON.stringify(base), snapshot);
  assert.deepEqual(removed, [
    { order: 1, text: '一', durationMin: null, tip: '', imageUrl: '' },
    { order: 2, text: '三', durationMin: null, tip: '', imageUrl: '' },
  ]);
  assert.equal(validateSteps(removed).ok, true);

  // 越界 / 非法下标不动
  assert.deepEqual(removeStep(base, 5), normalizeSteps(base));
  assert.deepEqual(removeStep(base, -1), normalizeSteps(base));
  assert.deepEqual(removeStep(base, 1.5), normalizeSteps(base));
  assert.deepEqual(removeStep(base, '1'), normalizeSteps(base));
  // 删到空
  assert.deepEqual(removeStep([step(1, '仅一步')], 0), []);
});

test('moveStep：上移/下移并重排 order；边界不动；不改原数组', () => {
  const base = [step(1, '一'), step(2, '二'), step(3, '三')];
  const snapshot = JSON.stringify(base);
  const texts = (list) => list.map((s) => s.order + ':' + s.text);

  const up = moveStep(base, 2, 'up');
  assert.equal(JSON.stringify(base), snapshot);
  assert.deepEqual(texts(up), ['1:一', '2:三', '3:二']);
  assert.equal(validateSteps(up).ok, true);

  const down = moveStep(base, 0, 'down');
  assert.deepEqual(texts(down), ['1:二', '2:一', '3:三']);

  // 边界不动
  assert.deepEqual(texts(moveStep(base, 0, 'up')), ['1:一', '2:二', '3:三']);
  assert.deepEqual(texts(moveStep(base, 2, 'down')), ['1:一', '2:二', '3:三']);
  // 非法方向 / 下标
  assert.deepEqual(texts(moveStep(base, 1, 'left')), ['1:一', '2:二', '3:三']);
  assert.deepEqual(texts(moveStep(base, 9, 'up')), ['1:一', '2:二', '3:三']);
  // 单步
  assert.deepEqual(texts(moveStep([step(1, '一')], 0, 'up')), ['1:一']);
  assert.deepEqual(texts(moveStep([step(1, '一')], 0, 'down')), ['1:一']);
});

test('updateStep：更新字段返回新数组、order 由下标决定、不改原数组', () => {
  const base = [step(1, '一', 5, '旧贴士', 'shared/u/dishes/old.png'), step(2, '二', '')];
  const snapshot = JSON.stringify(base);

  const updated = updateStep(base, 0, { text: '一改', durationMin: '15', tip: '新贴士' });
  assert.equal(JSON.stringify(base), snapshot);
  assert.notEqual(updated, base);
  assert.deepEqual(updated[0], {
    order: 1,
    text: '一改',
    durationMin: 15,
    tip: '新贴士',
    imageUrl: 'shared/u/dishes/old.png',
  });
  assert.deepEqual(updated[1], normalizeSteps(base)[1]);
  assert.equal(validateSteps(updated).ok, true);

  // 空串耗时 → null；imageUrl 可清空（纯空白宽松保留，校验时 trim 为 ''）；patch.order 被忽略
  const cleared = updateStep(base, 1, { durationMin: '', order: 99, imageUrl: '  ' });
  assert.equal(cleared[1].order, 2);
  assert.equal(cleared[1].durationMin, null);
  assert.equal(cleared[1].imageUrl, '  ');
  const clearedRes = validateSteps(cleared);
  assert.equal(clearedRes.ok, true);
  assert.equal(clearedRes.value[1].imageUrl, '');
  assert.equal(clearedRes.value[0].imageUrl, 'shared/u/dishes/old.png');

  // 非法值原样保留供 validateSteps 拦截
  const bad = updateStep(base, 0, { durationMin: '5.5', text: '   ' });
  const res = validateSteps(bad);
  assert.equal(res.ok, false);
  assert.equal(res.firstError.code, 'INVALID_STEP_TEXT');
  assert.equal(res.errors[1].code, 'INVALID_STEP_DURATION');

  // 越界 / 空 patch
  assert.deepEqual(updateStep(base, 9, { text: 'x' }), normalizeSteps(base));
  assert.deepEqual(updateStep(base, 0, null), normalizeSteps(base));
});

test('TC-DISH-003 纯函数场景：新增 4 步 → 上移第 4 步两次 → 删第 2 步 → order 连续 1..n 且顺序正确', () => {
  let list = [];
  list = addStep(list);
  list = addStep(list);
  list = addStep(list);
  list = addStep(list);
  list = updateStep(list, 0, { text: '五花肉切块焯水', durationMin: '5', tip: '加姜片' });
  list = updateStep(list, 1, { text: '炒糖色', durationMin: '3' });
  list = updateStep(list, 2, { text: '加水炖煮', durationMin: '40', tip: '小火' });
  list = updateStep(list, 3, { text: '大火收汁', durationMin: '8' });
  assert.deepEqual(list.map((s) => s.order), [1, 2, 3, 4]);

  list = moveStep(list, 3, 'up'); // 收汁到第 3
  list = moveStep(list, 2, 'up'); // 收汁到第 2
  assert.deepEqual(list.map((s) => s.text), ['五花肉切块焯水', '大火收汁', '炒糖色', '加水炖煮']);
  assert.deepEqual(list.map((s) => s.order), [1, 2, 3, 4]);

  list = removeStep(list, 1); // 删原第 2 步（删后下标 1 = 大火收汁）
  assert.deepEqual(list.map((s) => s.text), ['五花肉切块焯水', '炒糖色', '加水炖煮']);
  assert.deepEqual(list.map((s) => s.order), [1, 2, 3]);

  const res = validateSteps(list);
  assert.equal(res.ok, true);
  assert.deepEqual(res.value.map((s) => s.text), ['五花肉切块焯水', '炒糖色', '加水炖煮']);
  assert.deepEqual(res.value.map((s) => s.durationMin), [5, 3, 40]);
  assert.deepEqual(res.value.map((s) => s.order), [1, 2, 3]);
  assert.equal(res.value[0].tip, '加姜片');
  assert.equal(res.value[2].tip, '小火');
});

test('normalizeSteps + validateSteps 可覆盖服务端 order 重排口径：仅靠 normalizeSteps 修复乱序', () => {
  const dirty = [
    { order: 7, text: '第二步', durationMin: 10, tip: '', imageUrl: '' },
    { order: 7, text: '第一步', durationMin: null, tip: '', imageUrl: '' },
  ];
  assert.equal(validateSteps(dirty).ok, false);
  const fixed = validateSteps(normalizeSteps(dirty));
  assert.equal(fixed.ok, true);
  assert.deepEqual(fixed.value.map((s) => s.order + ':' + s.text), ['1:第二步', '2:第一步']);
});
