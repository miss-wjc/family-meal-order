/**
 * RPC 调用封装：统一错误码提取与用户文案（S1 起所有页面复用）。
 * 云服务端 RPC 约定：
 *   - 校验失败 RAISE EXCEPTION 'CODE' → SDK 返回 error；这里解析出 CODE；
 *   - 业务性「可预期失败」返回 { ok: false, code } → rpc() 抛错，rpcRaw() 原样返回。
 */
const { cloud } = require('./cloud');

const KNOWN_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'INVALID_NAME',
  'INVITE_INVALID',
  'FAMILY_FULL',
  'FAMILY_MISMATCH',
  'FAMILY_NOT_FOUND',
  'MEAL_FULL',
  'MEAL_NOT_FOUND',
  'MEAL_DELETED',
  'MEAL_CLOSED',
  'MEAL_LOCKED',
  'MEAL_ARCHIVED',
  'MEAL_OWNER_ACTIVE',
  'INVALID_TRANSITION',
  'INVALID_STATUS',
  'INVALID_TITLE',
  'INVALID_MEAL_TIME',
  'INVALID_PEOPLE_COUNT',
  'INVALID_NOTE',
  'INVALID_TARGET',
  'MEMBER_NOT_FOUND',
  'CANNOT_REMOVE_MEAL_OWNER',
  'CANNOT_REMOVE_OWNER',
  'NOT_FAMILY_MEMBER',
  'NOT_MEAL_MEMBER',
  'TRANSFER_OWNER_FIRST',
  'REMOVED',
  'RESTORE_EXPIRED',
  'CODE_GENERATION_FAILED',
];

const MESSAGES = {
  UNAUTHENTICATED: '登录已过期，请返回首页重试',
  FORBIDDEN: '没有权限执行此操作',
  INVALID_NAME: '家庭名称需为 1~30 个字',
  INVITE_INVALID: '链接已失效，请向组织者重新索要',
  FAMILY_FULL: '家庭成员已满（最多 30 人）',
  FAMILY_MISMATCH: '请先加入家庭',
  FAMILY_NOT_FOUND: '家庭不存在',
  MEAL_FULL: '聚餐成员已满（最多 30 人）',
  MEAL_NOT_FOUND: '聚餐不存在或已被删除',
  MEAL_DELETED: '该聚餐已被删除',
  MEAL_CLOSED: '聚餐已结束，仅可查看',
  MEAL_LOCKED: '聚餐已锁单，请先重新开放点单',
  MEAL_ARCHIVED: '聚餐已归档，仅可查看',
  MEAL_OWNER_ACTIVE: '对方仍是进行中聚餐的发起人，请先转让发起人或结束该聚餐',
  INVALID_TRANSITION: '当前状态不能执行此操作',
  INVALID_STATUS: '不支持的状态',
  INVALID_TITLE: '聚餐名称需为 1~50 个字',
  INVALID_MEAL_TIME: '请选择有效的聚餐时间（不早于昨天）',
  INVALID_PEOPLE_COUNT: '人数需为 1~30 的整数',
  INVALID_NOTE: '备注最多 200 字',
  INVALID_TARGET: '请选择其他成员',
  MEMBER_NOT_FOUND: '成员不存在或已退出',
  CANNOT_REMOVE_MEAL_OWNER: '不能移除聚餐发起人，请先转让发起人',
  CANNOT_REMOVE_OWNER: '不能移除家庭 Owner',
  NOT_FAMILY_MEMBER: '你已不在该家庭中',
  NOT_MEAL_MEMBER: '你还没有加入这场聚餐，请通过分享卡片加入',
  TRANSFER_OWNER_FIRST: '请先转让家庭 Owner',
  REMOVED: '你已被移出，无法再次加入',
  RESTORE_EXPIRED: '已超过 7 天，无法恢复',
  CODE_GENERATION_FAILED: '系统繁忙，请稍后重试',
  UNKNOWN: '网络不太好，请重试',
};

function extractCode(error) {
  if (!error) return 'UNKNOWN';
  if (typeof error === 'string') return matchCode(error);
  const parts = [];
  ['message', 'details', 'hint', 'code'].forEach((key) => {
    if (error[key]) parts.push(String(error[key]));
  });
  const text = parts.join(' ');
  const matched = matchCode(text);
  if (matched !== 'UNKNOWN') return matched;
  if (text.indexOf('permission denied') >= 0 || text.indexOf('42501') >= 0) return 'FORBIDDEN';
  return 'UNKNOWN';
}

function matchCode(text) {
  const raw = String(text || '');
  for (let i = 0; i < KNOWN_CODES.length; i += 1) {
    if (raw.indexOf(KNOWN_CODES[i]) >= 0) return KNOWN_CODES[i];
  }
  return 'UNKNOWN';
}

function codeOf(input) {
  if (!input) return 'UNKNOWN';
  if (typeof input === 'string') return input;
  if (input.code && input.code !== 'UNKNOWN') return input.code;
  return extractCode(input);
}

function messageOf(input, overrides) {
  const code = codeOf(input);
  if (overrides && overrides[code]) return overrides[code];
  return MESSAGES[code] || MESSAGES.UNKNOWN;
}

async function rpcRaw(name, params) {
  const res = await cloud.database.rpc(name, params || {});
  if (res && res.error) {
    const code = extractCode(res.error);
    const err = new Error(code);
    err.code = code;
    err.raw = res.error;
    throw err;
  }
  return res ? res.data : null;
}

async function rpc(name, params) {
  const data = await rpcRaw(name, params);
  if (data && data.ok === false && data.code) {
    const err = new Error(data.code);
    err.code = data.code;
    err.data = data;
    throw err;
  }
  return data;
}

module.exports = {
  rpc,
  rpcRaw,
  codeOf,
  extractCode,
  messageOf,
  MESSAGES,
};
