/**
 * 采购清单折算规则（PRD v1.1 §5.3）— 纯函数，不依赖 wx / 云服务。
 * 口径来源：docs/PRD_v1.1_范围冻结版.md §5.3（7 条规则）+ docs/测试保障方案_v1.0.md TC-SHOP-*。
 *
 * 约定（按 PRD §5.3 条目顺序执行）：
 *   1. 需求 = amount × 菜品总份数 ÷ standardServings（standardServings 缺省 1，范围 1~20 整数）
 *   2. 先折算取整：计量类 g/ml 四舍五入；计数类 个/根/把/勺 向上取整（减 EPS 防浮点噪声）
 *   3. 再合并：仅「同名 + 同单位」合并；不换算、不合并别名；同名不同单位各占一行
 *   4. 「适量」不折算，采购项 amount='适量'，unit 归一为 '适量'
 *   5. amount=0 / 空 / 非正数 视为未填，不生成采购项；无订单不生成任何系统采购项
 *   6. 重生成保护：manual 项永不覆盖（独立保留）；checked / edited / deleted 的系统项保留原数量与标记，不复活、不重置
 *   7. 不自动刷新：本模块只在调用方明确触发「生成/重新生成」时执行
 *
 * 说明：本文件是前端/事务函数共用的规则实现；数据库 RLS 与事务函数才是安全边界。
 */

const MEASURED_UNITS = ['g', 'ml'];
const COUNT_UNITS = ['个', '根', '把', '勺'];
const AS_NEEDED = '适量';
const KNOWN_UNITS = MEASURED_UNITS.concat(COUNT_UNITS, [AS_NEEDED]);
const EPS = 1e-9;

function normalizeServings(value) {
  if (value === undefined || value === null || value === '') return 1;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw new RangeError('INVALID_STANDARD_SERVINGS');
  return n;
}

function isAsNeeded(amount) {
  return amount === AS_NEEDED || (typeof amount === 'string' && amount.trim() === AS_NEEDED);
}

function parseAmount(amount) {
  if (typeof amount === 'number' && Number.isFinite(amount)) return amount;
  if (typeof amount === 'string' && amount.trim() !== '' && amount.trim() !== AS_NEEDED) {
    const n = Number(amount);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function roundQuantity(qty, unit) {
  if (MEASURED_UNITS.indexOf(unit) !== -1) return Math.round(qty + EPS);
  if (COUNT_UNITS.indexOf(unit) !== -1) return Math.ceil(qty - EPS);
  throw new RangeError('INVALID_UNIT');
}

function mergeKey(name, unit) {
  return String(name).trim() + '\u0000' + String(unit).trim();
}

/**
 * 单个配料的折算结果；返回 null 表示不生成采购项。
 * @param {{name:string, amount:number|string, unit:string}} ingredient
 * @param {{totalServings:number, standardServings?:number}} opts
 * @returns {{name:string, amount:number|string, unit:string, asNeeded:boolean}|null}
 */
function convertIngredient(ingredient, opts) {
  const ing = ingredient || {};
  const name = typeof ing.name === 'string' ? ing.name.trim() : '';
  const total = Number(opts && opts.totalServings);
  if (!name || !Number.isFinite(total) || total <= 0) return null;

  if (isAsNeeded(ing.amount)) {
    return { name: name, amount: AS_NEEDED, unit: AS_NEEDED, asNeeded: true };
  }

  const value = parseAmount(ing.amount);
  if (value === null || value <= 0) return null;

  if (KNOWN_UNITS.indexOf(ing.unit) === -1 || ing.unit === AS_NEEDED) {
    throw new RangeError('INVALID_UNIT');
  }

  const servings = normalizeServings(opts.standardServings);
  const qty = roundQuantity((value * total) / servings, ing.unit);
  if (qty <= 0) return null;
  return { name: name, amount: qty, unit: ing.unit, asNeeded: false };
}

/** 按 dishId 汇总总份数（只收正数；同 dishId 多条订单累加） */
function aggregateDishTotals(orders) {
  const totals = new Map();
  (orders || []).forEach((o) => {
    if (!o || typeof o.dishId !== 'string' || !o.dishId) return;
    const qty = Number(o.quantity);
    if (!Number.isFinite(qty) || qty <= 0) return;
    totals.set(o.dishId, (totals.get(o.dishId) || 0) + qty);
  });
  return totals;
}

/** 按当前菜单快照 + 订单生成系统需求（未与已有清单合并） */
function buildDemand(menu, orders) {
  const totals = aggregateDishTotals(orders);
  const demand = new Map();
  (menu || []).forEach((entry) => {
    if (!entry || !entry.dishId) return;
    const total = totals.get(entry.dishId);
    if (!total) return;
    const snap = entry.snapshot || {};
    (snap.ingredients || []).forEach((ing) => {
      const conv = convertIngredient(ing, {
        totalServings: total,
        standardServings: snap.standardServings,
      });
      if (!conv) return;
      const key = mergeKey(conv.name, conv.unit);
      let acc = demand.get(key);
      if (!acc) {
        acc = {
          name: conv.name,
          unit: conv.unit,
          amount: conv.asNeeded ? AS_NEEDED : 0,
          asNeeded: conv.asNeeded,
          sourceDishIds: [],
        };
        demand.set(key, acc);
      }
      if (conv.asNeeded) {
        acc.asNeeded = true;
        acc.amount = AS_NEEDED;
      } else if (!acc.asNeeded) {
        acc.amount += conv.amount;
      }
      if (acc.sourceDishIds.indexOf(entry.dishId) === -1) acc.sourceDishIds.push(entry.dishId);
    });
  });
  return Array.from(demand.values());
}

function unionIds(a, b) {
  const out = Array.isArray(a) ? a.slice() : [];
  (b || []).forEach((id) => {
    if (out.indexOf(id) === -1) out.push(id);
  });
  return out;
}

/**
 * 生成 / 重新生成采购清单（纯函数，不落库）。
 * @param {{
 *   menu?: Array<{dishId:string, snapshot:{name:string, ingredients:Array, standardServings?:number}}>,
 *   orders?: Array<{dishId:string, quantity:number}>,
 *   existingItems?: Array<object>
 * }} input
 * @returns {Array<object>} 新清单数组（含保留项）；由调用方在事务内写库并删除未返回的普通系统项
 */
function generateShoppingItems(input) {
  const menu = (input && input.menu) || [];
  const orders = (input && input.orders) || [];
  const existingItems = (input && input.existingItems) || [];

  const demand = buildDemand(menu, orders);
  const demandByKey = new Map(demand.map((d) => [mergeKey(d.name, d.unit), d]));
  const handledKeys = new Set();
  const result = [];

  existingItems.forEach((item) => {
    if (!item) return;
    if (item.source === 'manual') {
      // 手动项永不覆盖、不参与系统合并
      result.push(Object.assign({}, item));
      return;
    }
    const key = mergeKey(item.name, item.unit);
    const d = demandByKey.get(key);
    const isProtected = item.checked === true || item.edited === true || item.deleted === true;

    if (d) {
      handledKeys.add(key);
      if (isProtected) {
        // 保留原数量 / 勾选 / 已改 / 已删标记；只补来源菜
        result.push(Object.assign({}, item, { sourceDishIds: unionIds(item.sourceDishIds, d.sourceDishIds) }));
      } else {
        result.push(
          Object.assign({}, item, {
            amount: d.asNeeded ? AS_NEEDED : d.amount,
            checked: false,
            edited: false,
            deleted: false,
            source: 'dish',
            sourceDishIds: d.sourceDishIds.slice(),
          })
        );
      }
      return;
    }

    // 当前无需求：受保护项保留；普通系统项被本次重生成淘汰
    if (isProtected) result.push(Object.assign({}, item));
  });

  demand.forEach((d) => {
    const key = mergeKey(d.name, d.unit);
    if (handledKeys.has(key)) return;
    result.push({
      name: d.name,
      unit: d.unit,
      amount: d.asNeeded ? AS_NEEDED : d.amount,
      checked: false,
      edited: false,
      deleted: false,
      source: 'dish',
      sourceDishIds: d.sourceDishIds.slice(),
    });
  });

  return result;
}

/** 展示用数量文案：'500g' / '3个' / '适量' */
function formatAmount(item) {
  if (!item) return '';
  if (item.amount === AS_NEEDED || item.unit === AS_NEEDED) return AS_NEEDED;
  return String(item.amount) + (item.unit || '');
}

module.exports = {
  MEASURED_UNITS,
  COUNT_UNITS,
  AS_NEEDED,
  KNOWN_UNITS,
  normalizeServings,
  isAsNeeded,
  parseAmount,
  roundQuantity,
  mergeKey,
  convertIngredient,
  aggregateDishTotals,
  buildDemand,
  generateShoppingItems,
  formatAmount,
};
