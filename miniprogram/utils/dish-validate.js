/**
 * 菜品表单纯函数校验（契约《S2_菜品库与步骤_接口契约_v1.0.md》内部 v1.1 §2.1 / §2.2 / §2.4 / §3.3.1 / §六）。
 * 归属：菜品库 UI AI（唯一可写）；不依赖 wx / 云服务，Node 单测可直接 require。
 * 口径：客户端校验仅用于提前提示，服务端 save_dish 校验是唯一权威；两侧同一套规则。
 *
 * 导出：
 *   DEFAULT_CATEGORIES / TAG_PRESETS / DIETARY_PRESETS / UNIT_OPTIONS / DIFFICULTY_OPTIONS
 *   normalizeTags(list)            -> { ok:true, value } | { ok:false, code:'INVALID_TAGS', index }
 *   normalizeIngredients(rows)     -> { ok:true, value } | { ok:false, code:'INVALID_INGREDIENT', field:'ingredients', rowIndex, part }
 *   validateDishForm(form)         -> { ok, payload, errors, firstError }（firstError 为 {field, code, rowIndex?, part?} 或 null）
 *   buildDishPayload(form)         -> payload | null
 *   buildSaveDishParams(payload, { familyId, dishId, version }) -> save_dish 的 p_* 参数（12 键齐全）
 *   difficultyLabel(value)         -> ''/easy/medium/hard → 不设置/简单/中等/困难
 */
const { isStoragePath } = require('./image-rules');

const DEFAULT_CATEGORIES = ['荤菜', '素菜', '汤', '主食', '凉菜', '家常菜'];
const TAG_PRESETS = ['辣', '凉', '儿童', '费时', '快手'];
const DIETARY_PRESETS = ['花生', '海鲜', '蛋奶', '麸质'];
const UNIT_OPTIONS = ['g', 'ml', '个', '根', '把', '勺'];
const AS_NEEDED = '适量';
const DIFFICULTY_VALUES = ['easy', 'medium', 'hard'];
const DIFFICULTY_LABELS = {
  '': '不设置',
  easy: '简单',
  medium: '中等',
  hard: '困难',
};
const DIFFICULTY_OPTIONS = [
  { value: '', label: '不设置' },
  { value: 'easy', label: '简单' },
  { value: 'medium', label: '中等' },
  { value: 'hard', label: '困难' },
];

const LIMITS = {
  NAME_MAX: 30,
  CATEGORY_MAX: 20,
  DEFAULT_CATEGORY: '未分类',
  SERVINGS_MIN: 1,
  SERVINGS_MAX: 20,
  COOKWARE_MAX: 20,
  INGREDIENT_MAX_ROWS: 50,
  INGREDIENT_NAME_MAX: 20,
  TAG_MAX_ITEMS: 10,
  TAG_MAX_LEN: 10,
  IMAGE_URL_MAX: 500,
};

/**
 * 标签 / 过敏原标签归一化（契约 §2.2）：
 * 数组（null/undefined → []）→ 每项须为字符串 → trim → 去空 → 单项 1~10 字 → 去重保序 → 最多 10 项。
 */
function normalizeTags(list) {
  if (list === null || list === undefined) return { ok: true, value: [] };
  if (!Array.isArray(list)) return { ok: false, code: 'INVALID_TAGS', index: -1 };
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (typeof raw !== 'string') return { ok: false, code: 'INVALID_TAGS', index: i };
    const text = raw.trim();
    if (!text) continue;
    if (text.length > LIMITS.TAG_MAX_LEN) return { ok: false, code: 'INVALID_TAGS', index: i };
    if (out.indexOf(text) >= 0) continue;
    out.push(text);
    if (out.length > LIMITS.TAG_MAX_ITEMS) return { ok: false, code: 'INVALID_TAGS', index: i };
  }
  return { ok: true, value: out };
}

function ingredientError(rowIndex, part) {
  return {
    ok: false,
    code: 'INVALID_INGREDIENT',
    field: 'ingredients',
    rowIndex,
    part,
  };
}

/**
 * 配料行归一化（契约 §2.1 / F-15）：
 * - 入参 rows 为表单行数组（null/undefined → []）；纯空白行（名称空且用量空）丢弃；
 * - name: 字符串 trim 后 1~20 字，必填；
 * - amount: 数字 >= 0（允许 0，表示未填）；或字符串 "适量"；空/缺省 → 0；
 *   字符串数字按十进制小数解析（不接受负数 / 科学计数 / 非数字字符串 / NaN / Infinity）；
 * - unit: 数值用量时须为 UNIT_OPTIONS（g/ml/个/根/把/勺）；amount 为 "适量" 时强制 unit = "适量"；
 * - 有效行最多 50；输出仅保留 { name, amount, unit }，顺序保持。
 * 失败返回 { ok:false, code:'INVALID_INGREDIENT', field:'ingredients', rowIndex, part: 'row'|'name'|'amount'|'unit'|'list' }。
 */
function normalizeIngredients(rows) {
  if (rows === null || rows === undefined) return { ok: true, value: [] };
  if (!Array.isArray(rows)) return ingredientError(-1, 'list');
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) return ingredientError(i, 'row');

    const nameRaw = row.name === null || row.name === undefined ? '' : row.name;
    if (typeof nameRaw !== 'string') return ingredientError(i, 'name');
    const name = nameRaw.trim();

    const amountRaw = row.amount;
    const amountBlank =
      amountRaw === null ||
      amountRaw === undefined ||
      (typeof amountRaw === 'string' && amountRaw.trim() === '');

    // 纯空白行（名称空且用量空；单位控件默认值不算已填）直接丢弃
    if (!name && amountBlank) continue;
    if (!name || name.length > LIMITS.INGREDIENT_NAME_MAX) return ingredientError(i, 'name');

    let amount;
    let asNeeded = false;
    if (typeof amountRaw === 'number') {
      if (!Number.isFinite(amountRaw) || amountRaw < 0) return ingredientError(i, 'amount');
      amount = amountRaw;
    } else if (typeof amountRaw === 'string') {
      const text = amountRaw.trim();
      if (text === AS_NEEDED) {
        asNeeded = true;
        amount = AS_NEEDED;
      } else if (text === '') {
        amount = 0;
      } else if (/^\d+(\.\d+)?$/.test(text)) {
        amount = Number(text);
        if (!Number.isFinite(amount) || amount < 0) return ingredientError(i, 'amount');
      } else {
        return ingredientError(i, 'amount');
      }
    } else if (amountRaw === null || amountRaw === undefined) {
      amount = 0;
    } else {
      return ingredientError(i, 'amount');
    }

    let unit;
    if (asNeeded) {
      unit = AS_NEEDED;
    } else {
      const unitRaw = row.unit === null || row.unit === undefined ? '' : row.unit;
      if (typeof unitRaw !== 'string') return ingredientError(i, 'unit');
      const unitText = unitRaw.trim();
      if (UNIT_OPTIONS.indexOf(unitText) < 0) return ingredientError(i, 'unit');
      unit = unitText;
    }

    out.push({ name, amount, unit });
    if (out.length > LIMITS.INGREDIENT_MAX_ROWS) return ingredientError(i, 'list');
  }
  return { ok: true, value: out };
}

function parseIntegerText(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return NaN;
    return /^\d+$/.test(text) ? Number(text) : NaN;
  }
  return NaN;
}

/**
 * 表单整体校验（契约 §3.3.1，顺序：name → category → servings → ingredients → tags → dietaryTags → cookware → difficulty → imageUrl）。
 * form 字段：name, category, standardServings, ingredients[], tags[], dietaryTags[], cookware, difficulty, imageUrl。
 * 返回 { ok, payload, errors, firstError }：
 *   - payload 与 save_dish 语义一致（camelCase；空可选字段为 ''，由页面用 buildSaveDishParams 映射为 p_* / null）；
 *   - errors 为 [{ field, code, rowIndex?, part? }]；firstError = errors[0] 或 null。
 * 字段名：'name' | 'category' | 'standardServings' | 'ingredients' | 'tags' | 'dietaryTags' | 'cookware' | 'difficulty' | 'imageUrl'。
 */
function validateDishForm(form) {
  const f = form && typeof form === 'object' ? form : {};
  const errors = [];

  // 1) 名称：trim 后 1~30 字
  const nameRaw = f.name === null || f.name === undefined ? '' : f.name;
  const nameText = typeof nameRaw === 'string' ? nameRaw.trim() : '';
  if (typeof nameRaw !== 'string' || nameText.length < 1 || nameText.length > LIMITS.NAME_MAX) {
    errors.push({ field: 'name', code: 'INVALID_DISH_NAME' });
  }

  // 2) 分类：trim；空 → 未分类；1~20 字
  const catRaw = f.category === null || f.category === undefined ? '' : f.category;
  const catText = typeof catRaw === 'string' ? catRaw.trim() : '';
  const category = catText || LIMITS.DEFAULT_CATEGORY;
  if (typeof catRaw !== 'string' || category.length > LIMITS.CATEGORY_MAX) {
    errors.push({ field: 'category', code: 'INVALID_CATEGORY' });
  }

  // 3) 标准份数：空/缺省 → 1；否则 1~20 整数
  const rawServings =
    typeof f.standardServings === 'string' ? f.standardServings.trim() : f.standardServings;
  let standardServings = 1;
  if (rawServings === null || rawServings === undefined || rawServings === '') {
    standardServings = 1;
  } else {
    const num = parseIntegerText(rawServings);
    if (
      !Number.isInteger(num) ||
      num < LIMITS.SERVINGS_MIN ||
      num > LIMITS.SERVINGS_MAX
    ) {
      errors.push({ field: 'standardServings', code: 'INVALID_SERVINGS' });
    } else {
      standardServings = num;
    }
  }

  // 4) 配料
  const ingredientsRes = normalizeIngredients(f.ingredients);
  if (!ingredientsRes.ok) {
    errors.push({
      field: 'ingredients',
      code: 'INVALID_INGREDIENT',
      rowIndex: ingredientsRes.rowIndex,
      part: ingredientsRes.part,
    });
  }

  // 5) 标签
  const tagsRes = normalizeTags(f.tags);
  if (!tagsRes.ok) errors.push({ field: 'tags', code: 'INVALID_TAGS' });

  // 6) 过敏原 / 忌口标签（错误码同 INVALID_TAGS）
  const dietaryRes = normalizeTags(f.dietaryTags);
  if (!dietaryRes.ok) errors.push({ field: 'dietaryTags', code: 'INVALID_TAGS' });

  // 7) 厨具：可空；trim ≤20 字
  const cookwareRaw = f.cookware === null || f.cookware === undefined ? '' : f.cookware;
  const cookwareText = typeof cookwareRaw === 'string' ? cookwareRaw.trim() : '';
  let cookware = cookwareText;
  if (typeof cookwareRaw !== 'string' || cookwareText.length > LIMITS.COOKWARE_MAX) {
    errors.push({ field: 'cookware', code: 'INVALID_COOKWARE' });
    cookware = '';
  }

  // 8) 难度：'' / easy / medium / hard
  const difficultyRaw = f.difficulty === null || f.difficulty === undefined ? '' : f.difficulty;
  const difficultyText = typeof difficultyRaw === 'string' ? difficultyRaw.trim() : '';
  let difficulty = difficultyText;
  if (
    typeof difficultyRaw !== 'string' ||
    (difficultyText !== '' && DIFFICULTY_VALUES.indexOf(difficultyText) < 0)
  ) {
    errors.push({ field: 'difficulty', code: 'INVALID_DIFFICULTY' });
    difficulty = '';
  }

  // 9) 图片：空/'' 通过；非空须为合法云存储对象 path（规则复用 image-rules.isStoragePath，≤500）
  const imageRaw = f.imageUrl === null || f.imageUrl === undefined ? '' : f.imageUrl;
  let imageUrl = '';
  if (typeof imageRaw !== 'string') {
    errors.push({ field: 'imageUrl', code: 'INVALID_IMAGE_URL' });
  } else if (imageRaw.trim() !== '') {
    if (imageRaw.length > LIMITS.IMAGE_URL_MAX || !isStoragePath(imageRaw)) {
      errors.push({ field: 'imageUrl', code: 'INVALID_IMAGE_URL' });
    } else {
      imageUrl = imageRaw;
    }
  }

  const payload = {
    name: nameText,
    category,
    ingredients: ingredientsRes.ok ? ingredientsRes.value : [],
    tags: tagsRes.ok ? tagsRes.value : [],
    dietaryTags: dietaryRes.ok ? dietaryRes.value : [],
    standardServings,
    cookware,
    difficulty,
    imageUrl,
  };

  return {
    ok: errors.length === 0,
    payload,
    errors,
    firstError: errors.length ? errors[0] : null,
  };
}

/** 校验通过返回 payload，否则返回 null（便捷方法） */
function buildDishPayload(form) {
  const result = validateDishForm(form);
  return result.ok ? result.payload : null;
}

/**
 * payload → save_dish RPC 参数（契约 §3.3，12 键齐全且显式传入）：
 * 新建：dishId=null → p_dish_id:null；version=null → p_version:null。
 * 可空字段：cookware/difficulty/imageUrl 为空串时传 null。
 */
function buildSaveDishParams(payload, ctx) {
  const p = payload || {};
  const c = ctx || {};
  const dishId = c.dishId === null || c.dishId === undefined || c.dishId === '' ? null : Number(c.dishId);
  const version =
    c.version === null || c.version === undefined || c.version === '' ? null : Number(c.version);
  return {
    p_family_id: Number(c.familyId),
    p_dish_id: dishId,
    p_name: p.name || '',
    p_category: p.category || LIMITS.DEFAULT_CATEGORY,
    p_ingredients: Array.isArray(p.ingredients) ? p.ingredients : [],
    p_tags: Array.isArray(p.tags) ? p.tags : [],
    p_dietary_tags: Array.isArray(p.dietaryTags) ? p.dietaryTags : [],
    p_standard_servings: p.standardServings || LIMITS.SERVINGS_MIN,
    p_cookware: p.cookware || null,
    p_difficulty: p.difficulty || null,
    p_version: version,
    p_image_url: p.imageUrl || null,
  };
}

/** 难度值 → 中文：''→不设置；easy→简单；medium→中等；hard→困难；未知 → '' */
function difficultyLabel(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  return DIFFICULTY_LABELS[key] || '';
}

module.exports = {
  DEFAULT_CATEGORIES,
  TAG_PRESETS,
  DIETARY_PRESETS,
  UNIT_OPTIONS,
  DIFFICULTY_VALUES,
  DIFFICULTY_OPTIONS,
  LIMITS,
  AS_NEEDED,
  normalizeTags,
  normalizeIngredients,
  validateDishForm,
  buildDishPayload,
  buildSaveDishParams,
  difficultyLabel,
};
