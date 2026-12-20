/**
 * 会话与隐私同意（直达页如邀请加入页复用；首页仍保留自己的展示流程）。
 * 约定：首启必须先同意隐私保护指引，才发起登录（PRD F-51）。
 */
const { cloud } = require('./cloud');

const CONSENT_KEY = 'fm_privacy_consent_v1';

function isConsented() {
  try {
    return wx.getStorageSync(CONSENT_KEY) === '1';
  } catch (error) {
    return false;
  }
}

function markConsented() {
  try {
    wx.setStorageSync(CONSENT_KEY, '1');
  } catch (error) {
    // 本地存储失败不阻断本次同意
  }
}

function wxLogin() {
  return new Promise((resolve, reject) => {
    wx.login({
      success(res) {
        if (res && res.code) resolve(res.code);
        else reject(new Error('WX_LOGIN_NO_CODE'));
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || 'WX_LOGIN_FAIL'));
      },
    });
  });
}

async function signInWithWechat() {
  const code = await wxLogin();
  const appid = wx.getAccountInfoSync().miniProgram.appId;
  const res = await cloud.auth.signInWithWechat(code, appid);
  if (res && res.error) {
    const err = new Error('SIGN_IN_FAIL');
    err.raw = res.error;
    throw err;
  }
  if (!res || !res.data || !res.data.user) {
    throw new Error('NO_SESSION');
  }
  return res.data.user;
}

/**
 * 确保已登录并返回会话用户；无会话时静默走 wx.login → signInWithWechat → app_login 建档。
 */
async function ensureSessionUser() {
  try {
    const res = await cloud.auth.getSession();
    if (res && res.data && res.data.user) return res.data.user;
  } catch (error) {
    // 会话读取失败时继续尝试静默登录
  }
  const user = await signInWithWechat();
  try {
    await cloud.database.rpc('app_login', { p_nickname: null, p_avatar_url: null });
  } catch (error) {
    // 建档失败由后续 RPC 的 FK/鉴权兜底，不吞掉登录结果
  }
  return user;
}

module.exports = {
  CONSENT_KEY,
  isConsented,
  markConsented,
  ensureSessionUser,
};
