/**
 * 展示层格式化：时间、状态徽标、首字头像（纯函数，不依赖 wx）。
 */
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const MEAL_STATUS = {
  open: { label: '进行中', tone: 'open' },
  closed: { label: '已结束', tone: 'closed' },
  archived: { label: '已归档', tone: 'archived' },
};

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function toDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  return isNaN(d.getTime()) ? null : d;
}

function formatDateTime(iso) {
  const d = toDate(iso);
  if (!d) return '';
  const now = new Date();
  const year = d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '年';
  return (
    year +
    (d.getMonth() + 1) +
    '月' +
    d.getDate() +
    '日 ' +
    WEEK[d.getDay()] +
    ' ' +
    pad2(d.getHours()) +
    ':' +
    pad2(d.getMinutes())
  );
}

function formatDateTimeFull(iso) {
  const d = toDate(iso);
  if (!d) return '';
  return (
    d.getFullYear() +
    '年' +
    (d.getMonth() + 1) +
    '月' +
    d.getDate() +
    '日 ' +
    WEEK[d.getDay()] +
    ' ' +
    pad2(d.getHours()) +
    ':' +
    pad2(d.getMinutes())
  );
}

function formatJoined(iso) {
  const d = toDate(iso);
  if (!d) return '';
  return (d.getMonth() + 1) + '月' + d.getDate() + '日加入';
}

function dateStrOf(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function timeStrOf(d) {
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function toIso(dateStr, timeStr) {
  const dateParts = String(dateStr || '').split('-').map(Number);
  const timeParts = String(timeStr || '').split(':').map(Number);
  const d = new Date(
    dateParts[0],
    (dateParts[1] || 1) - 1,
    dateParts[2] || 1,
    timeParts[0] || 0,
    timeParts[1] || 0,
    0,
    0
  );
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

function defaultMealPicker() {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  return { date: dateStrOf(d), time: timeStrOf(d) };
}

function pickerFromIso(iso) {
  const d = toDate(iso) || new Date();
  return { date: dateStrOf(d), time: timeStrOf(d) };
}

function mealStatus(status) {
  return MEAL_STATUS[status] || { label: status || '', tone: 'default' };
}

function initialOf(name) {
  const text = String(name || '').trim();
  return text ? text.slice(0, 1) : '家';
}

module.exports = {
  MEAL_STATUS,
  pad2,
  formatDateTime,
  formatDateTimeFull,
  formatJoined,
  dateStrOf,
  timeStrOf,
  toIso,
  defaultMealPicker,
  pickerFromIso,
  mealStatus,
  initialOf,
};
