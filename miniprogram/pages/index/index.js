const { cloud } = require('../../utils/cloud');
const { track } = require('../../utils/analytics');
const { rpc } = require('../../utils/rpc');

const CONSENT_KEY = 'fm_privacy_consent_v1';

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

function readFileBuffer(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      success(res) {
        resolve(res.data);
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || 'READ_FILE_FAIL'));
      },
    });
  });
}

function errCodeOf(error) {
  if (!error) return 'UNKNOWN';
  return String(error.code || error.message || 'UNKNOWN').slice(0, 60);
}

function initialOf(name) {
  const text = String(name || '').trim();
  return text ? text.slice(0, 1) : '家';
}

Page({
  data: {
    stage: 'consent', // consent | logging | login_error | error | home
    consentOpen: true,
    consentRefused: false,
    loggingIn: false,
    user: null,
    families: [],
    nicknameDraft: '',
    avatarPreview: '',
    avatarInitial: '家',
    savingProfile: false,
    uploadingAvatar: false,
    errorMessage: '',
  },

  onLoad() {
    let consented = '';
    try {
      consented = wx.getStorageSync(CONSENT_KEY);
    } catch (error) {
      consented = '';
    }
    if (consented !== '1') {
      this.setData({ stage: 'consent', consentOpen: true });
      return;
    }
    this.setData({ consentOpen: false });
    this.startSession();
  },

  // ===== 隐私协议（F-51）=====
  onAgreePrivacy() {
    try {
      wx.setStorageSync(CONSENT_KEY, '1');
    } catch (error) {
      // 本地存储失败不阻断本次同意，但下次会再次询问
    }
    track('privacy_agree', { result: 'ok' });
    this.setData({ consentOpen: false, consentRefused: false, stage: 'logging', loggingIn: true });
    this.startSession();
  },

  onDeclinePrivacy() {
    // 不同意：不发起登录、不进入业务（TC-FAM-002）
    this.setData({ consentOpen: false, consentRefused: true, stage: 'consent', loggingIn: false });
  },

  onReviewPrivacy() {
    this.setData({ consentOpen: true });
  },

  openPrivacyPage() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },

  // ===== 登录与会话（F-01）=====
  async startSession() {
    this.setData({ stage: 'logging', loggingIn: true, errorMessage: '' });
    try {
      const res = await cloud.auth.getSession();
      if (res && res.data && res.data.user) {
        await this.afterSignedIn(res.data);
        return;
      }
    } catch (error) {
      // 会话读取失败时继续尝试静默登录
    }
    await this.doWechatLogin();
  },

  async doWechatLogin() {
    let code = '';
    try {
      code = await wxLogin();
    } catch (error) {
      track('login_fail', { result: 'fail', errCode: 'WX_LOGIN_FAIL' });
      this.showLoginError('登录失败，请重试');
      return;
    }

    try {
      const appid = wx.getAccountInfoSync().miniProgram.appId;
      const res = await cloud.auth.signInWithWechat(code, appid);
      if (res && res.error) {
        track('login_fail', { result: 'fail', errCode: errCodeOf(res.error) });
        this.showLoginError('登录失败，请重试');
        return;
      }
      if (!res || !res.data || !res.data.user) {
        track('login_fail', { result: 'fail', errCode: 'NO_SESSION' });
        this.showLoginError('登录失败，请重试');
        return;
      }
      await this.afterSignedIn(res.data);
    } catch (error) {
      track('login_fail', { result: 'fail', errCode: errCodeOf(error) });
      this.showLoginError('登录失败，请重试');
    }
  },

  async afterSignedIn() {
    try {
      const rpc = await cloud.database.rpc('app_login', {
        p_nickname: null,
        p_avatar_url: null,
      });
      if (rpc.error) throw rpc.error;
      const profile = rpc.data || {};
      const user = {
        id: profile.id || '',
        nickname: profile.nickname || '',
        avatarUrl: profile.avatarUrl || '',
        avatarDisplayUrl: '',
      };
      track('login', { result: 'ok' });
      this.setData({
        stage: 'home',
        loggingIn: false,
        errorMessage: '',
        user,
        nicknameDraft: user.nickname,
        avatarInitial: initialOf(user.nickname),
        avatarPreview: '',
      });
      this.resolveAvatar(user);
      await this.loadHome();
    } catch (error) {
      track('login_fail', { result: 'fail', errCode: errCodeOf(error) });
      this.showLoginError('登录失败，请重试');
    }
  },

  showLoginError(message) {
    this.setData({ stage: 'login_error', loggingIn: false, errorMessage: message || '登录失败，请重试' });
  },

  onLoginRetry() {
    this.startSession();
  },

  async resolveAvatar(user) {
    if (!user || !user.avatarUrl || user.avatarUrl.indexOf('users/') !== 0) return;
    try {
      const res = await cloud.storage.createSignedUrl(user.avatarUrl, 600);
      if (res && res.data && res.data.signedUrl) {
        this.setData({ 'user.avatarDisplayUrl': res.data.signedUrl });
      }
    } catch (error) {
      // 头像签名链接失败不影响主流程
    }
  },

  onShow() {
    // 从创建家庭 / 家庭主页返回时刷新“我的家庭”（首次进入由 onLoad 驱动登录，不重复加载）
    if (this.data.stage === 'home' && this.data.user) {
      this.loadHome();
    }
  },

  // ===== 首页数据（P-01）=====
  async loadHome() {
    try {
      // 先做一次过期聚餐自动归档（替代定时触发器：聚餐时间 +7 天 → archived，PRD 5.1）
      try {
        await rpc('sweep_meals', {});
      } catch (sweepError) {
        // 归档清理失败不阻断首页
      }
      const res = await cloud.database
        .from('families')
        .select('id, name, owner_id, invite_code, created_at')
        .order('created_at', { ascending: true });
      if (res.error) throw res.error;
      const families = (res.data || []).map((item) =>
        Object.assign({}, item, { initial: initialOf(item.name) })
      );
      this.setData({ stage: 'home', families, errorMessage: '' });
    } catch (error) {
      this.setData({ stage: 'error', errorMessage: '网络不太好，请重试' });
    }
  },

  onRetryLoad() {
    if (this.data.user && this.data.user.id) {
      this.setData({ stage: 'home', errorMessage: '' });
      this.loadHome();
    } else {
      this.startSession();
    }
  },

  onGoCreateFamily() {
    wx.navigateTo({ url: '/pages/family/create' });
  },

  onOpenFamily(event) {
    const familyId = event.currentTarget.dataset.id;
    if (!familyId) return;
    wx.navigateTo({ url: '/pages/family/home?familyId=' + familyId });
  },

  // ===== 头像昵称（官方填写能力）=====
  async onChooseAvatar(event) {
    const tempUrl = event && event.detail ? event.detail.avatarUrl : '';
    if (!tempUrl || !this.data.user) return;
    this.setData({ avatarPreview: tempUrl, uploadingAvatar: true });

    try {
      const ext = /\.png($|\?)/i.test(tempUrl) ? 'png' : 'jpg';
      const contentType = ext === 'png' ? 'image/png' : 'image/jpeg';
      const buffer = await readFileBuffer(tempUrl);
      const path = cloud.storage.userPath(this.data.user.id, 'avatars/' + Date.now() + '.' + ext);
      // 不传 metadata：当前小程序 SDK 的 x-metadata 编码依赖 btoa（基础库无此全局），
      // 且二进制 body 上传在 SDK 小程序适配层尚未支持（见 docs/项目档案.md T-10）。
      const up = await cloud.storage.upload(path, buffer, {
        contentType,
        upsert: false,
      });
      if (up && up.error) throw up.error;
      this.setData({
        user: Object.assign({}, this.data.user, {
          avatarUrl: path,
          avatarDisplayUrl: tempUrl,
        }),
      });
      await this.saveProfile(true);
    } catch (error) {
      track('profile_save_fail', { result: 'fail', errCode: errCodeOf(error) });
      wx.showToast({ title: '头像上传失败，请稍后重试', icon: 'none' });
    } finally {
      this.setData({ uploadingAvatar: false });
    }
  },

  onNicknameInput(event) {
    this.setData({ nicknameDraft: (event.detail && event.detail.value) || '' });
  },

  onNicknameBlur(event) {
    const value = String((event.detail && event.detail.value) || '').trim();
    this.setData({ nicknameDraft: value });
  },

  onSaveProfile() {
    this.saveProfile(false);
  },

  async saveProfile(silent) {
    const nickname = String(this.data.nicknameDraft || '').trim();
    if (nickname.length > 30) {
      wx.showToast({ title: '昵称最多 30 个字', icon: 'none' });
      return;
    }
    const user = this.data.user || {};
    this.setData({ savingProfile: true });
    try {
      const res = await cloud.database.rpc('app_login', {
        p_nickname: nickname || null,
        p_avatar_url: user.avatarUrl || null,
      });
      if (res.error) throw res.error;
      const profile = res.data || {};
      const nextUser = Object.assign({}, user, {
        nickname: profile.nickname || '',
        avatarUrl: profile.avatarUrl || '',
      });
      this.setData({
        user: nextUser,
        nicknameDraft: nextUser.nickname,
        avatarInitial: initialOf(nextUser.nickname),
      });
      if (!silent) wx.showToast({ title: '已保存', icon: 'success' });
    } catch (error) {
      track('profile_save_fail', { result: 'fail', errCode: errCodeOf(error) });
      if (!silent) wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    } finally {
      this.setData({ savingProfile: false });
    }
  },

  onShareAppMessage() {
    return {
      title: '家庭聚餐点单',
      path: '/pages/index/index',
    };
  },
});
