/**
 * 聚餐状态机（PRD v1.1 §5.1 / §5.2）— 纯函数，不依赖 wx / 云服务。
 *
 * 状态：open（创建即进入）→ closed（发起人「结束点单」）→ archived（聚餐时间 +7 天自动 / 发起人手动归档，只读且不可重开）
 * 软删：deletedAt 写入后 7 天内可恢复（仅发起人 / 家庭 Owner），超时清除并返回 RESTORE_EXPIRED。
 *
 * 注意：本模块只做「决策」；真正的并发安全（锁单与点单互斥、首单与快照同事务）
 * 由数据库事务 / RPC 保证，见 PRD §5.4 与测试方案 TC-MEAL-010。
 */

const MEAL_STATUS = { OPEN: 'open', CLOSED: 'closed', ARCHIVED: 'archived' };
const ERR = {
  MEAL_LOCKED: 'MEAL_LOCKED',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_STATE: 'INVALID_STATE',
  RESTORE_EXPIRED: 'RESTORE_EXPIRED',
  MEAL_DELETED: 'MEAL_DELETED',
};
const DAY_MS = 24 * 60 * 60 * 1000;
const AUTO_ARCHIVE_AFTER_DAYS = 7;
const RESTORE_WINDOW_DAYS = 7;

function toMs(value) {
  if (value === undefined || value === null || value === '') return NaN;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  return Date.parse(value);
}

function isDeleted(meal) {
  return !!(meal && meal.deletedAt);
}

function isOwnerActor(actor) {
  return !!(actor && (actor.isMealOwner || actor.isFamilyOwner));
}

function fail(code) {
  return { ok: false, code: code };
}

function ok(patch) {
  return patch ? { ok: true, patch: patch } : { ok: true };
}

/** 软删后内容不可访问 */
function canView(meal) {
  return !!meal && !isDeleted(meal);
}

/** 点单 / 改单 / 删单（自己的或他人）是否可写：仅 open 且未删除 */
function checkOrderWrite(meal) {
  if (!meal || isDeleted(meal)) return fail(ERR.MEAL_DELETED);
  if (meal.status !== MEAL_STATUS.OPEN) return fail(ERR.MEAL_LOCKED);
  return ok();
}

/** 修改聚餐信息（名称/时间/人数/备注）：仅 open 且仅发起人/家庭 Owner（角色由权限矩阵判定） */
function canEditMealInfo(meal) {
  return !!meal && !isDeleted(meal) && meal.status === MEAL_STATUS.OPEN;
}

/** 关联新菜到菜单：open 即可（menuLocked 不阻止新增尚未关联的菜，新增即按当期菜品库快照） */
function canAddDishToMenu(meal) {
  return !!meal && !isDeleted(meal) && meal.status === MEAL_STATUS.OPEN;
}

/** 移出菜单 / 改已有菜单项：open 且菜单未锁（首单后 menuLocked=true，已有菜品不可改、不可移出） */
function canRemoveDishFromMenu(meal) {
  return !!meal && !isDeleted(meal) && meal.status === MEAL_STATUS.OPEN && !meal.menuLocked;
}

/** 快照「同步为菜品库最新」：open 且尚无订单（menuLocked=false） */
function canSyncSnapshot(meal) {
  return !!meal && !isDeleted(meal) && meal.status === MEAL_STATUS.OPEN && !meal.menuLocked;
}

/** 采购清单写操作（勾选/改量/手动增删）：open、closed 允许；archived 一律只读 */
function checkShoppingWrite(meal) {
  if (!meal || isDeleted(meal)) return fail(ERR.MEAL_DELETED);
  if (meal.status !== MEAL_STATUS.OPEN && meal.status !== MEAL_STATUS.CLOSED) return fail(ERR.MEAL_LOCKED);
  return ok();
}

/** 是否到期自动归档：聚餐时间 + 7 天（未删除、未归档） */
function shouldAutoArchive(meal, now) {
  if (!meal || isDeleted(meal)) return false;
  if (meal.status === MEAL_STATUS.ARCHIVED) return false;
  const mealTime = toMs(meal.mealTime);
  if (!Number.isFinite(mealTime)) return false;
  return toMs(now) >= mealTime + AUTO_ARCHIVE_AFTER_DAYS * DAY_MS;
}

/**
 * 状态迁移（纯决策，返回要写入的 patch；不修改入参）
 * action: close | reopen | archive | delete | restore
 * actor: { isMealOwner?:boolean, isFamilyOwner?:boolean }
 */
function transition(meal, action, actor, now) {
  if (!meal) return fail(ERR.INVALID_STATE);
  const at = Number.isFinite(toMs(now)) ? toMs(now) : Date.now();

  if (action === 'restore') {
    if (!isDeleted(meal)) return fail(ERR.INVALID_STATE);
    if (!isOwnerActor(actor)) return fail(ERR.FORBIDDEN);
    const deletedAt = toMs(meal.deletedAt);
    if (!Number.isFinite(deletedAt) || at - deletedAt > RESTORE_WINDOW_DAYS * DAY_MS) {
      return fail(ERR.RESTORE_EXPIRED);
    }
    return ok({ deletedAt: null, restoredAt: at });
  }

  if (isDeleted(meal)) return fail(ERR.MEAL_DELETED);

  switch (action) {
    case 'delete':
      if (!isOwnerActor(actor)) return fail(ERR.FORBIDDEN);
      return ok({ deletedAt: at });

    case 'close':
      if (meal.status !== MEAL_STATUS.OPEN) return fail(ERR.INVALID_STATE);
      if (!isOwnerActor(actor)) return fail(ERR.FORBIDDEN);
      return ok({ status: MEAL_STATUS.CLOSED, closedAt: at });

    case 'reopen':
      // 已归档不可重开
      if (meal.status !== MEAL_STATUS.CLOSED) return fail(ERR.INVALID_STATE);
      if (!isOwnerActor(actor)) return fail(ERR.FORBIDDEN);
      return ok({ status: MEAL_STATUS.OPEN, closedAt: null });

    case 'archive':
      if (meal.status === MEAL_STATUS.ARCHIVED) return fail(ERR.INVALID_STATE);
      if (!isOwnerActor(actor)) return fail(ERR.FORBIDDEN);
      return ok({ status: MEAL_STATUS.ARCHIVED, archivedAt: at });

    case 'autoArchive':
      // 定时触发器调用：无需操作者，只看是否到「聚餐时间 + 7 天」
      if (!shouldAutoArchive(meal, at)) return fail(ERR.INVALID_STATE);
      return ok({ status: MEAL_STATUS.ARCHIVED, archivedAt: at });

    default:
      return fail(ERR.INVALID_STATE);
  }
}

module.exports = {
  MEAL_STATUS,
  ERR,
  DAY_MS,
  AUTO_ARCHIVE_AFTER_DAYS,
  RESTORE_WINDOW_DAYS,
  isDeleted,
  canView,
  checkOrderWrite,
  canEditMealInfo,
  canAddDishToMenu,
  canRemoveDishFromMenu,
  canSyncSnapshot,
  checkShoppingWrite,
  shouldAutoArchive,
  transition,
};
