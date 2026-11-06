// pages/login/login.js - 登录页
const { loginWithAvatar } = require('../../utils/auth');

Page({
  data: {
    loading: false,
    redirectUrl: '',
    eventChannel: null,
    avatarUrl: '',   // 用户选择的头像临时路径
    nickName: '',    // 用户填写的昵称
    agreed: false,    // 是否同意用户协议和隐私政策
  },

  onLoad(options) {
    this.setData({ redirectUrl: options.redirect || '' });
    const eventChannel = this.getOpenerEventChannel();
    this.setData({ eventChannel });
  },

  // open-type="chooseAvatar" 回调
  onChooseAvatar(e) {
    const avatarUrl = e.detail.avatarUrl;
    if (!avatarUrl) return;
    this.setData({ avatarUrl });
  },

  // 昵称输入回调
  onNickNameInput(e) {
    this.setData({ nickName: e.detail.value });
  },

  // 昵称失焦回调（微信规范：type="nickname" 在 blur 时返回真实昵称）
  onNickNameBlur(e) {
    const realName = e.detail.value;
    if (realName) {
      this.setData({ nickName: realName });
    }
  },

  // 切换协议勾选状态
  onToggleAgreement() {
    this.setData({ agreed: !this.data.agreed });
  },

  // 登录
  async onLogin() {
    if (this.data.loading) return;

    if (!this.data.agreed) {
      wx.showToast({ title: '请先勾选同意用户协议和隐私政策', icon: 'none' });
      return;
    }

    const { avatarUrl, nickName } = this.data;

    if (!avatarUrl) {
      wx.showToast({ title: '请先点击设置头像', icon: 'none' });
      return;
    }

    if (!nickName.trim()) {
      wx.showToast({ title: '请先输入昵称', icon: 'none' });
      return;
    }

    this.setData({ loading: true });

    try {
      const result = await loginWithAvatar({ avatarUrl, nickName });

      if (!result || !result.success) {
        throw new Error(result?.message || '登录失败');
      }

      wx.showToast({ title: '登录成功', icon: 'success' });

      // 通知上一页登录成功
      const eventChannel = this.data.eventChannel;
      if (eventChannel && eventChannel.emit) {
        eventChannel.emit('onLoginSuccess', result);
      }

      this._navTimer = setTimeout(() => {
        if (this.data.redirectUrl) {
          wx.redirectTo({ url: decodeURIComponent(this.data.redirectUrl) });
        } else {
          wx.navigateBack({ delta: 1 });
        }
      }, 800);
    } catch (err) {
      this.setData({ loading: false });
      const errMsg = err?.message || err?.errMsg || '';
      if (errMsg.includes('超时') || errMsg.includes('timeout')) {
        wx.showToast({ title: '网络超时，请稍后重试', icon: 'none' });
      } else if (errMsg.includes('网络')) {
        wx.showToast({ title: '网络错误，请检查网络', icon: 'none' });
      } else {
        wx.showToast({ title: errMsg || '登录失败，请重试', icon: 'none' });
      }
    }
  },

  onUnload() {
    if (this._navTimer) {
      clearTimeout(this._navTimer);
      this._navTimer = null;
    }
  },

  onAgreementTap() {
    wx.navigateTo({ url: '/pages/agreement/agreement' });
  },

  onPrivacyTap() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },
});
