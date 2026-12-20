const { rpcRaw, codeOf, messageOf } = require('../../utils/rpc');
const { track } = require('../../utils/analytics');
const { isConsented, markConsented, ensureSessionUser } = require('../../utils/session');
const { formatDateTime, mealStatus } = require('../../utils/format');

function unwrapOk(data) {
  if (data && data.ok === false) {
    const err = new Error(data.code || 'UNKNOWN');
    err.code = data.code || 'UNKNOWN';
    err.data = data;
    throw err;
  }
  return data || {};
}

Page({
  data: {
    type: '',
    targetId: 0,
    code: '',
    stage: 'loading', // consent | logging | loading | login_error | error | confirm | invalid | removed | deleted | family_mismatch
    consentOpen: false,
    consentRefused: false,
    errorTitle: '',
    errorText: '',
    info: null,
    primaryAction: '',
    submitting: false,
    actionError: '',
  },

  onLoad(query) {
    const rawType = (query && query.type) || '';
    const type = rawType === 'family' || rawType === 'meal' ? rawType : '';
    const targetId = Number((query && query.id) || 0);
    const code = String((query && query.code) || '').trim();
    this.setData({ type, targetId, code });
    if (!type || !targetId || !code) {
      this.setData({
        stage: 'invalid',
        errorTitle: '无效的邀请链接',
        errorText: '邀请链接不完整，请向组织者重新索要。',
      });
      return;
    }
    if (!isConsented()) {
      this.setData({ stage: 'consent', consentOpen: true, consentRefused: false });
      return;
    }
    this.start();
  },

  // ===== 隐私同意（直达页也要先同意再登录，PRD F-51）=====
  onAgreePrivacy() {
    markConsented();
    track('privacy_agree', { result: 'ok' });
    this.setData({ consentOpen: false, consentRefused: false });
    this.start();
  },

  onDeclinePrivacy() {
    this.setData({ consentOpen: false, consentRefused: true, stage: 'consent' });
  },

  onReviewPrivacy() {
    this.setData({ consentOpen: true, consentRefused: false });
  },

  openPrivacyPage() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },

  // ===== 登录 → 校验邀请 =====
  async start() {
    this.setData({ stage: 'logging', errorTitle: '', errorText: '', actionError: '' });
    try {
      await ensureSessionUser();
    } catch (error) {
      track('login_fail', { result: 'fail', errCode: 'WX_LOGIN_FAIL' });
      this.setData({ stage: 'login_error', errorTitle: '登录失败', errorText: '登录失败，请重试' });
      return;
    }
    await this.loadPreview();
  },

  async loadPreview() {
    this.setData({ stage: 'loading', errorTitle: '', errorText: '', actionError: '' });
    try {
      if (this.data.type === 'family') {
        const data = await rpcRaw('preview_family_invite', {
          p_family_id: this.data.targetId,
          p_invite_code: this.data.code,
        });
        this.applyFamilyPreview(data || {});
      } else {
        const data = await rpcRaw('preview_meal_invite', {
          p_meal_id: this.data.targetId,
          p_invite_code: this.data.code,
        });
        this.applyMealPreview(data || {});
      }
    } catch (error) {
      const code = codeOf(error);
      if (code === 'UNAUTHENTICATED') {
        this.setData({ stage: 'login_error', errorTitle: '登录已过期', errorText: '登录已过期，请重试' });
        return;
      }
      this.setData({ stage: 'error', errorTitle: '加载失败', errorText: messageOf(code) });
    }
  },

  trackJoinFail(type, code) {
    const props = { result: 'fail', type, errCode: code };
    if (type === 'family') props.familyId = this.data.targetId;
    else props.mealId = this.data.targetId;
    track('join_fail', props);
  },

  applyFamilyPreview(data) {
    if (!data.ok) {
      const code = data.code || 'INVITE_INVALID';
      this.trackJoinFail('family', code);
      if (code === 'REMOVED') {
        this.setData({ stage: 'removed', errorTitle: '你已不在该家庭', errorText: '你已被移出该家庭，无法再次加入。' });
      } else if (code === 'INVITE_INVALID') {
        this.setData({ stage: 'invalid', errorTitle: '链接已失效', errorText: '链接已失效，请向组织者重新索要' });
      } else {
        this.setData({ stage: 'error', errorTitle: '加载失败', errorText: messageOf(code) });
      }
      return;
    }
    const joined = data.alreadyMember === true;
    const full = data.full === true;
    const info = {
      eyebrow: '家庭邀请',
      title: data.name || '家庭',
      desc: (data.ownerName || '家人') + ' 邀请你加入这个家庭，一起点菜备餐。',
      lines: [
        { key: '家庭名称', val: data.name || '' },
        { key: '邀请人', val: data.ownerName || '未设置昵称' },
        { key: '家庭成员', val: (data.memberCount || 0) + ' 人' },
        { key: '邀请码', val: this.data.code },
      ],
      notice: full && !joined ? '家庭成员已满（最多 30 人），暂时无法加入。' : '',
      primaryText: joined ? '进入家庭' : full ? '' : '加入家庭',
      secondaryText: '回首页',
    };
    this.setData({
      stage: 'confirm',
      info,
      primaryAction: joined ? 'enter_family' : full ? '' : 'join_family',
      submitting: false,
      actionError: '',
    });
  },

  applyMealPreview(data) {
    if (!data.ok) {
      const code = data.code || 'INVITE_INVALID';
      this.trackJoinFail('meal', code);
      if (code === 'INVITE_INVALID') {
        this.setData({ stage: 'invalid', errorTitle: '链接已失效', errorText: '链接已失效，请向组织者重新索要' });
      } else if (code === 'MEAL_DELETED') {
        this.setData({ stage: 'deleted', errorTitle: '聚餐已被删除', errorText: '该聚餐已被发起人删除，无法加入。' });
      } else if (code === 'REMOVED') {
        this.setData({ stage: 'removed', errorTitle: '你已不在该聚餐中', errorText: '你曾被移出这场聚餐，无法再次加入。' });
      } else if (code === 'FAMILY_MISMATCH') {
        this.setData({
          stage: 'family_mismatch',
          errorTitle: '请先加入家庭',
          errorText: '请先加入家庭：请让家人分享家庭邀请卡给你，加入家庭后再打开本聚餐卡。',
          familyName: data.familyName || '',
        });
      } else {
        this.setData({ stage: 'error', errorTitle: '加载失败', errorText: messageOf(code) });
      }
      return;
    }
    const statusInfo = mealStatus(data.status);
    const isOpen = data.status === 'open';
    const canJoin = isOpen && data.canJoin === true;
    const canEnter = data.canView === true || data.alreadyMember === true;
    let notice = '';
    if (!isOpen) {
      notice = data.status === 'archived' ? '聚餐已归档，仅可查看' : '聚餐已结束，仅可查看';
    } else if (!canJoin && !canEnter) {
      notice = '聚餐成员已满（最多 30 人）。';
    }
    let primaryText = '';
    let primaryAction = '';
    if (canJoin) {
      primaryText = '加入聚餐';
      primaryAction = 'join_meal';
    } else if (canEnter) {
      primaryText = '进入聚餐';
      primaryAction = 'enter_meal';
    }
    const info = {
      eyebrow: '聚餐邀请',
      title: data.title || '家庭聚餐',
      desc: (data.ownerName || '家人') + ' 邀请你加入这场聚餐，一起点菜。',
      lines: [
        { key: '聚餐名称', val: data.title || '' },
        { key: '所属家庭', val: data.familyName || '' },
        { key: '发起人', val: data.ownerName || '未设置昵称' },
        { key: '开饭时间', val: formatDateTime(data.mealTime) },
        { key: '预计人数', val: (data.peopleCount || 0) + ' 人' },
        { key: '已加入', val: (data.memberCount || 0) + ' 人' },
        { key: '当前状态', val: statusInfo.label },
      ],
      notice,
      primaryText,
      secondaryText: '回首页',
    };
    this.setData({
      stage: 'confirm',
      info,
      primaryAction,
      submitting: false,
      actionError: '',
    });
  },

  // ===== 确认页操作 =====
  onPrimary() {
    if (this.data.submitting) return;
    const action = this.data.primaryAction;
    if (action === 'join_family') {
      this.doJoinFamily();
    } else if (action === 'join_meal') {
      this.doJoinMeal();
    } else if (action === 'enter_family') {
      wx.redirectTo({ url: '/pages/family/home?familyId=' + this.data.targetId });
    } else if (action === 'enter_meal') {
      wx.redirectTo({ url: '/pages/meal/home?mealId=' + this.data.targetId });
    }
  },

  onSecondary() {
    this.onGoHome();
  },

  async doJoinFamily() {
    let nextUrl = '';
    this.setData({ submitting: true, actionError: '' });
    try {
      const data = unwrapOk(
        await rpcRaw('join_family', {
          p_family_id: this.data.targetId,
          p_invite_code: this.data.code,
        })
      );
      track('family_join', {
        result: 'ok',
        familyId: data.familyId || this.data.targetId,
        joined: data.joined !== false,
        alreadyMember: data.alreadyMember === true,
      });
      nextUrl = '/pages/family/home?familyId=' + (data.familyId || this.data.targetId);
    } catch (error) {
      const code = codeOf(error);
      this.trackJoinFail('family', code);
      if (code === 'REMOVED') {
        this.setData({ stage: 'removed', errorTitle: '你已不在该家庭', errorText: '你已被移出该家庭，无法再次加入。' });
      } else if (code === 'INVITE_INVALID') {
        this.setData({ stage: 'invalid', errorTitle: '链接已失效', errorText: '链接已失效，请向组织者重新索要' });
      } else if (code === 'FAMILY_FULL') {
        this.setData({ actionError: '家庭成员已满（最多 30 人）' });
      } else {
        this.setData({ actionError: messageOf(code) });
      }
    } finally {
      this.setData({ submitting: false });
    }
    if (nextUrl) wx.redirectTo({ url: nextUrl });
  },

  async doJoinMeal() {
    let nextUrl = '';
    this.setData({ submitting: true, actionError: '' });
    try {
      const data = unwrapOk(
        await rpcRaw('join_meal', {
          p_meal_id: this.data.targetId,
          p_invite_code: this.data.code,
        })
      );
      track('meal_join', {
        result: 'ok',
        mealId: data.mealId || this.data.targetId,
        joined: data.joined !== false,
        alreadyMember: data.alreadyMember === true,
        role: data.role || 'member',
      });
      nextUrl = '/pages/meal/home?mealId=' + (data.mealId || this.data.targetId);
    } catch (error) {
      const code = codeOf(error);
      track('meal_join', { result: 'fail', mealId: this.data.targetId, errCode: code });
      this.trackJoinFail('meal', code);
      if (code === 'MEAL_CLOSED') {
        // 聚餐已结束/归档：刷新为只读查看态
        this.setData({ submitting: false });
        await this.loadPreview();
        wx.showToast({ title: '聚餐已结束，仅可查看', icon: 'none' });
        return;
      }
      if (code === 'REMOVED') {
        this.setData({ stage: 'removed', errorTitle: '你已不在该聚餐中', errorText: '你曾被移出这场聚餐，无法再次加入。' });
      } else if (code === 'INVITE_INVALID') {
        this.setData({ stage: 'invalid', errorTitle: '链接已失效', errorText: '链接已失效，请向组织者重新索要' });
      } else if (code === 'MEAL_DELETED') {
        this.setData({ stage: 'deleted', errorTitle: '聚餐已被删除', errorText: '该聚餐已被发起人删除，无法加入。' });
      } else if (code === 'MEAL_FULL') {
        this.setData({ actionError: '聚餐成员已满（最多 30 人）' });
      } else if (code === 'FAMILY_MISMATCH') {
        this.setData({
          stage: 'family_mismatch',
          errorTitle: '请先加入家庭',
          errorText: '请先加入家庭：请让家人分享家庭邀请卡给你，加入家庭后再打开本聚餐卡。',
        });
      } else {
        this.setData({ actionError: messageOf(code) });
      }
    } finally {
      this.setData({ submitting: false });
    }
    if (nextUrl) wx.redirectTo({ url: nextUrl });
  },

  onRetryLogin() {
    this.start();
  },

  onRetry() {
    this.start();
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  onShareAppMessage() {
    return { title: '家庭聚餐点单', path: '/pages/index/index' };
  },
});
