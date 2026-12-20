/**
 * 菜品步骤纯校验与本地编辑操作（契约 v1.1 §2.3 / §3.4；F-19 / F-20 / F-21）
 * 纯函数：不依赖 wx / 云服务；服务端 save_dish_steps 校验是唯一权威，这里用于提交前提示与本地重排。
 *
 * 步骤结构：{ order, text, durationMin, tip, imageUrl }
 *   - order: 整数，必须等于 index + 1（连续 1..n）
 *   - text: trim 后 1~500 字，必填
 *   - durationMin: null 或整数 0~600（纯数字字符串可转数字；小数/负数/非数字拒）
 *   - tip: trim 后 ≤ 200 字，未填 ''
 *   - imageUrl: trim 后 ≤ 500 字，未填 ''（本轮无上传入口，既有值原样透传）
 */

const LIMITS = {
  MAX_STEPS: 50,
  MAX_TEXT: 500,
  MAX_TIP: 200,
  MAX_IMAGE: 500,
  MAX_DURATION: 600,
};

function createStep(order) {
  return {
    order: order,
    text: '',
    durationMin: null,
    tip: '',
    imageUrl: '',
  };
}

// 宽松解析耗时：''/null/undefined → null；纯数字字符串 → 数字；其余原样保留，交给 validateSteps 判定非法
function parseDurationLoose(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s === '') return null;
    if (/^\d+$/.test(s)) return Number(s);
    return raw;
  }
  return raw;
}

function pickString(raw) {
  return raw === null || raw === undefined ? '' : raw;
}

// 将任意输入项规范为 5 键对象（order = index + 1），不校验、不静默吞掉非法值
function toStep(item, index) {
  const src = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
  return {
    order: index + 1,
    text: pickString(src.text),
    durationMin: parseDurationLoose(src.durationMin),
    tip: pickString(src.tip),
    imageUrl: pickString(src.imageUrl),
  };
}

function reindex(steps) {
  return normalizeSteps(steps);
}

// 按 index 重排 order = index + 1，并规范化每项为 5 键；不修改输入数组
function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.map((item, index) => toStep(item, index));
}

// 严格解析耗时：返回 { ok, value }，value 为 null 或 0~600 整数
function parseDurationStrict(raw) {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw >= 0 && raw <= LIMITS.MAX_DURATION) {
      return { ok: true, value: raw === 0 ? 0 : raw };
    }
    return { ok: false, value: null };
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s === '') return { ok: true, value: null };
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      if (Number.isInteger(n) && n >= 0 && n <= LIMITS.MAX_DURATION) return { ok: true, value: n };
    }
    return { ok: false, value: null };
  }
  return { ok: false, value: null };
}

function validateStepItem(item, index) {
  const errors = [];
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { errors: [{ index: index, field: 'step', code: 'INVALID_STEP_LIST' }], value: null };
  }

  // order 必须等于 index + 1
  if (item.order !== index + 1) {
    errors.push({ index: index, field: 'order', code: 'INVALID_STEP_ORDER' });
  }

  // text：字符串，trim 后 1~500 字
  let text = '';
  if (typeof item.text !== 'string') {
    errors.push({ index: index, field: 'text', code: 'INVALID_STEP_TEXT' });
  } else {
    text = item.text.trim();
    if (text.length < 1 || text.length > LIMITS.MAX_TEXT) {
      errors.push({ index: index, field: 'text', code: 'INVALID_STEP_TEXT' });
    }
  }

  // durationMin：null 或整数 0~600
  const duration = parseDurationStrict(item.durationMin);
  if (!duration.ok) {
    errors.push({ index: index, field: 'durationMin', code: 'INVALID_STEP_DURATION' });
  }

  // tip：可选字符串，trim 后 ≤ 200
  let tip = '';
  if (item.tip !== null && item.tip !== undefined) {
    if (typeof item.tip !== 'string') {
      errors.push({ index: index, field: 'tip', code: 'INVALID_STEP_TIP' });
    } else {
      tip = item.tip.trim();
      if (tip.length > LIMITS.MAX_TIP) {
        errors.push({ index: index, field: 'tip', code: 'INVALID_STEP_TIP' });
      }
    }
  }

  // imageUrl：可选字符串，trim 后 ≤ 500
  let imageUrl = '';
  if (item.imageUrl !== null && item.imageUrl !== undefined) {
    if (typeof item.imageUrl !== 'string') {
      errors.push({ index: index, field: 'imageUrl', code: 'INVALID_STEP_IMAGE' });
    } else {
      imageUrl = item.imageUrl.trim();
      if (imageUrl.length > LIMITS.MAX_IMAGE) {
        errors.push({ index: index, field: 'imageUrl', code: 'INVALID_STEP_IMAGE' });
      }
    }
  }

  if (errors.length) return { errors: errors, value: null };
  return {
    errors: [],
    value: {
      order: index + 1,
      text: text,
      durationMin: duration.value,
      tip: tip,
      imageUrl: imageUrl,
    },
  };
}

/**
 * 校验步骤数组。
 * 成功：{ ok: true, value: 规范化步骤数组, errors: [], firstError: null }
 * 失败：{ ok: false, value: undefined, errors: [{index, field, code}], firstError: {index, field, code} }
 * 列表级错误（非数组 / 超 50 项）index 为 -1、field 为 'steps'。
 */
function validateSteps(steps) {
  if (!Array.isArray(steps)) {
    const err = { index: -1, field: 'steps', code: 'INVALID_STEP_LIST' };
    return { ok: false, errors: [err], firstError: err };
  }
  if (steps.length > LIMITS.MAX_STEPS) {
    const err = { index: -1, field: 'steps', code: 'INVALID_STEP_LIST' };
    return { ok: false, errors: [err], firstError: err };
  }

  const errors = [];
  const value = [];
  let hasInvalidItem = false;

  for (let i = 0; i < steps.length; i += 1) {
    const res = validateStepItem(steps[i], i);
    if (res.errors.length) {
      hasInvalidItem = true;
      for (let j = 0; j < res.errors.length; j += 1) errors.push(res.errors[j]);
    } else {
      value.push(res.value);
    }
  }

  if (errors.length || hasInvalidItem) {
    return {
      ok: false,
      errors: errors,
      firstError: errors.length ? errors[0] : { index: -1, field: 'steps', code: 'INVALID_STEP_LIST' },
    };
  }
  return { ok: true, value: value, errors: [], firstError: null };
}

// 追加一个空步骤（最多 50 步）；返回新数组，不修改输入
function addStep(steps) {
  const list = normalizeSteps(steps);
  if (list.length >= LIMITS.MAX_STEPS) return list;
  list.push(createStep(list.length + 1));
  return list;
}

// 删除指定下标步骤并重排 order 1..n；越界返回规范化副本
function removeStep(steps, index) {
  const list = normalizeSteps(steps);
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return list;
  list.splice(index, 1);
  return reindex(list);
}

// 上移/下移一步（direction: 'up' | 'down'），边界不动；返回新数组并重排 order
function moveStep(steps, index, direction) {
  const list = normalizeSteps(steps);
  if (direction !== 'up' && direction !== 'down') return list;
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return list;
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= list.length) return list;
  const moved = list[index];
  list[index] = list[target];
  list[target] = moved;
  return reindex(list);
}

// 更新指定下标步骤字段（patch 可含 text / durationMin / tip / imageUrl；order 始终由下标决定）；返回新数组
function updateStep(steps, index, patch) {
  const list = normalizeSteps(steps);
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return list;
  const next = toStep(list[index], index);
  if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
    ['text', 'tip', 'imageUrl'].forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = pickString(patch[key]);
    });
    if (Object.prototype.hasOwnProperty.call(patch, 'durationMin')) {
      next.durationMin = parseDurationLoose(patch.durationMin);
    }
  }
  list[index] = next;
  return reindex(list);
}

module.exports = {
  LIMITS,
  createStep,
  normalizeSteps,
  validateSteps,
  addStep,
  removeStep,
  moveStep,
  updateStep,
};
