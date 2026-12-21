/**
 * S4 推荐道数纯函数单测 — 对应 S4-01 任务卡 §utils/recommend.js 边界用例。
 * 被测模块：miniprogram/utils/recommend.js（clamp(round(n*1.25),2,15)）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recommendDishCount, recommendHint } = require('../../miniprogram/utils/recommend');

test('RECOMMEND 4 人 → 5 道', () => {
  assert.equal(recommendDishCount(4), 5);
});

test('RECOMMEND 8 人 → 10 道', () => {
  assert.equal(recommendDishCount(8), 10);
});

test('RECOMMEND 12 人 → 15 道（上限 clamp）', () => {
  assert.equal(recommendDishCount(12), 15);
});

// 口径澄清：S4-01 任务卡写「2→2」，但与规划 §10.3 冻结公式 clamp(round(n*1.25),2,15) 冲突
// （round(2.5)=3）。按「冻结公式优先于任务卡用例」的项目纪律，以公式为准 → 2 人得 3 道。
test('RECOMMEND 2 人 → 3 道（冻结公式 round(2.5)=3；下限 clamp 在 1 人生效）', () => {
  assert.equal(recommendDishCount(2), 3);
});

test('RECOMMEND 1 人 → 2 道（1*1.25=1.25 round=1 → 下限 clamp 2）', () => {
  assert.equal(recommendDishCount(1), 2);
});

test('RECOMMEND 30 人 → 15 道（上限）', () => {
  assert.equal(recommendDishCount(30), 15);
});

test('RECOMMEND 非数字 → null', () => {
  assert.equal(recommendDishCount('abc'), null);
  assert.equal(recommendDishCount(NaN), null);
  assert.equal(recommendDishCount(undefined), null);
  assert.equal(recommendDishCount(null), null);
  assert.equal(recommendDishCount(''), null);
});

test('RECOMMEND 越界：<1 与 >30 → null', () => {
  assert.equal(recommendDishCount(0), null);
  assert.equal(recommendDishCount(-3), null);
  assert.equal(recommendDishCount(31), null);
});

test("RECOMMEND 数字字符串可用（'8' → 10）", () => {
  assert.equal(recommendDishCount('8'), 10);
});

test('RECOMMEND 底部条文案：未达 → 还差 X 道；达到 → 已够，可停手；无推荐 → 空', () => {
  assert.equal(recommendHint(3, 5), '还差 2 道');
  assert.equal(recommendHint(5, 5), '已够，可停手');
  assert.equal(recommendHint(8, 5), '已够，可停手');
  assert.equal(recommendHint(3, null), '');
  assert.equal(recommendHint(3, undefined), '');
});
