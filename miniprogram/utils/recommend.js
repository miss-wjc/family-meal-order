/**
 * 推荐道数纯函数（S4 三项定稿之二，规划 §10.3）。
 * clamp(round(n*1.25), 2, 15)；人数 <1 / >30 / 非数字 → null（前端隐藏推荐段，不拦截点单）。
 * 无副作用、不依赖 wx / 云 SDK，可被 Node 单测直接 require。
 */

function recommendDishCount(peopleCount) {
  if (peopleCount === null || peopleCount === undefined || peopleCount === '') return null;
  const n = Number(peopleCount);
  if (!Number.isFinite(n) || n < 1 || n > 30) return null;
  const raw = Math.round(n * 1.25);
  return Math.min(15, Math.max(2, raw));
}

/** 底部条推进文案：未达推荐 → "还差 X 道"；达到/超出 → "已够，可停手"；无推荐 → "" */
function recommendHint(orderDishCount, recommendCount) {
  const n = Number(orderDishCount) || 0;
  if (recommendCount === null || recommendCount === undefined) return '';
  const target = Number(recommendCount) || 0;
  if (n >= target) return '已够，可停手';
  return '还差 ' + (target - n) + ' 道';
}

module.exports = { recommendDishCount, recommendHint };
