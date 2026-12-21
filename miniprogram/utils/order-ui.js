/**
 * S4 点单与汇总页 UI 纯函数（选菜项归一化 / 只读态判定 / 底部条 / 汇总视图）。
 * 无副作用、不依赖 wx / 云 SDK，可被 tests/unit/order-ui.test.js 直接 require。
 * 数据源字段见 docs/S4_点单与汇总_接口契约_v1.0.md §4。
 */

/** 做过次数显示：K>0 → "做过 K 次"，否则 "首次做" */
function cookCountText(count) {
  const k = Number(count) || 0;
  return k > 0 ? '做过 ' + k + ' 次' : '首次做';
}

/** 菜品行第二行：标准 N 份 · 做过 K 次 / 首次做 */
function standardLine(standardServings, cookCount) {
  const n = Number(standardServings) || 1;
  return '标准 ' + n + ' 份 · ' + cookCountText(cookCount);
}

/**
 * 选菜项归一化：只保留 enabled，图片占位态、忌口、份数、做过次数、本地点单量。
 * cookCounts 形如 { "<dishId>": K }；myQty 形如 { "<dishId>": qty }（自己已点）。
 */
function decoratePickItems(items, cookCounts, myQty) {
  const cc = cookCounts || {};
  const mq = myQty || {};
  return (items || [])
    .filter((it) => it && it.enabled !== false)
    .map((it, index) => {
      const dishId = it.dishId;
      const key = String(dishId);
      const tags = Array.isArray(it.tags) ? it.tags : [];
      const dietaryTags = Array.isArray(it.dietaryTags) ? it.dietaryTags : [];
      const imageUrl = (it && it.imageUrl) || '';
      return Object.assign({}, it, {
        idx: index,
        dishId,
        key,
        name: it.name || '',
        category: it.category || '未分类',
        imageUrl,
        imageDisplayUrl: '',
        imageFailed: false,
        tags,
        dietaryTags,
        standardServings: Number(it.standardServings) || 1,
        cookCount: Number(cc[key]) || 0,
        cookText: cookCountText(cc[key]),
        standardText: standardLine(it.standardServings, cc[key]),
        quantity: Number(mq[key]) || 0,
      });
    });
}

/** 按 category 分组（保持传入顺序），返回 [{ category, items }]，供左侧锚点 + 右侧滚动 */
function groupByCategory(items) {
  const groups = [];
  const map = Object.create(null);
  (items || []).forEach((it) => {
    const cat = (it && it.category) || '未分类';
    if (!map[cat]) {
      map[cat] = { category: cat, items: [] };
      groups.push(map[cat]);
    }
    map[cat].items.push(it);
  });
  return groups;
}

/**
 * 只读态判定：closed/archived 整页只读；open 可写。
 * menuLocked 只影响菜单管理，不影响点单可写（首单后仍可继续点单），此处仅透出提示。
 */
function computePickFlags(status) {
  const s = status || '';
  const readOnly = s === 'closed' || s === 'archived';
  return {
    status: s,
    readOnly,
    showEnded: readOnly,
    showStepper: !readOnly,
  };
}

/**
 * 底部条：N=已点菜数（quantity>0 的项数）、M=Σ 自己 quantity。
 * 返回 { countText, dishCount, totalQty }；推荐文案由 recommend.recommendHint 拼。
 */
function buildBottomBar(items) {
  let dishCount = 0;
  let totalQty = 0;
  (items || []).forEach((it) => {
    const q = Number(it && it.quantity) || 0;
    if (q > 0) {
      dishCount += 1;
      totalQty += q;
    }
  });
  return {
    dishCount,
    totalQty,
    countText: '已点 ' + dishCount + ' 道 · ' + totalQty + ' 份',
  };
}

/** 数量步进：plus 上限 20；minus 最小 0（0 触发删除，由页面层调 delete_my_order） */
function nextQuantity(current, delta) {
  const cur = Number(current) || 0;
  if (delta > 0) return Math.min(20, cur + 1);
  if (delta < 0) return Math.max(0, cur - 1);
  return cur;
}

/** 汇总免责文案（契约 §2.4 冻结值） */
const DISCLAIMER = '忌口信息由家人填写，请烹饪前核实';

/** 汇总视图归一化：按菜 / 按人两视图补展示字段（left → "已退出"标注） */
function decorateSummary(summary) {
  const s = summary || {};
  const byDish = (s.byDish || []).map((d) => {
    const tags = Array.isArray(d.dietaryTags) ? d.dietaryTags : [];
    return Object.assign({}, d, {
      dietaryTags: tags,
      totalQty: Number(d.totalQty) || 0,
      standardServings: Number(d.standardServings) || 1,
      orderers: (d.orderers || []).map((o) =>
        Object.assign({}, o, {
          quantity: Number(o.quantity) || 0,
          leftText: o.left ? '已退出' : '',
        })
      ),
    });
  });
  const byPerson = (s.byPerson || []).map((p) =>
    Object.assign({}, p, {
      leftText: p.left ? '已退出' : '',
      items: (p.items || []).map((it) =>
        Object.assign({}, it, { quantity: Number(it.quantity) || 0 })
      ),
    })
  );
  const stats = s.stats || {};
  return Object.assign({}, s, {
    byDish,
    byPerson,
    stats: {
      dishCount: Number(stats.dishCount) || 0,
      totalQty: Number(stats.totalQty) || 0,
      personCount: Number(stats.personCount) || 0,
    },
    disclaimer: s.disclaimer || DISCLAIMER,
  });
}

const helpers = {
  cookCountText,
  standardLine,
  decoratePickItems,
  groupByCategory,
  computePickFlags,
  buildBottomBar,
  nextQuantity,
  decorateSummary,
  DISCLAIMER,
};
if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
