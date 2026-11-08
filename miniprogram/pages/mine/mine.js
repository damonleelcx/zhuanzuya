// pages/mine/mine.js - 我的页面
const { checkLogin, requireLogin, logout, updateProfile } = require('../../utils/auth');
const { callCloudFunction } = require('../../utils/request-cloud');
const config = require('../../config');
const { withInviter, timelineQuery } = require('../../utils/share');

Page({
  data: {
    userInfo: null,
    isLogin: false,
    // 支付功能开关（审核期间为 false，隐藏解锁卡相关入口）
    paymentEnabled: config.features.payment === true,
    stats: {
      myPublish: 0,
      interestedInMe: 0,
      unlocked: 0,
      browseHistory: 0,
      myFavorite: 0,
      myIntention: 0,
    },
    statsIncrement: {
      myPublish: 0,
      interestedInMe: 0,
      unlocked: 0,
      browseHistory: 0,
      myFavorite: 0,
      myIntention: 0,
    },
    unlockBalance: 0,
    showNickNameModal: false,
    editNickName: '',
    showServiceModal: false,
    // 联系方式设置
    showContactModal: false,
    editContactPhone: '',
    editContactWechat: '',
    contactInfoSaved: false,
    contactInfoPreview: '',
    isAdmin: false, // 是否为管理员（控制管理员入口可见性）
    growth: null, // 积分：签到 / 邀请 / 兑换
    checkingIn: false,
    redeeming: false,
  },

  onShow() {
    const app = getApp();
    const isLogin = app.globalData.isLogin;
    const userInfo = app.globalData.userInfo;

    // 更新自定义 tabBar 选中状态
    if (this.getTabBar()) {
      this.getTabBar().setData({ active: 1 });
    }

    this.setData({ isLogin, userInfo });

    if (isLogin) {
      this.loadStats();
      this.loadUnlockBalance();
      this.loadContactInfo();
      this.loadGrowth();
    } else {
      // 未登录时隐藏管理员入口
      this.setData({ isAdmin: false });
    }
  },

  // 加载统计数据
  async loadStats() {
    try {
      // 调用云函数获取统计数据
      const result = await callCloudFunction('user', {
        action: 'getMyStats'
      });
      
      if (result.code === 0 && result.data) {
        const stats = result.data;
        const isAdmin = !!stats.isAdmin;
        this.setData({
          stats: {
            myPublish: stats.myPublish || 0,
            interestedInMe: stats.interestedInMe || 0,
            unlocked: stats.unlocked || 0,
            browseHistory: stats.browseHistory || 0,
            myFavorite: stats.myFavorite || 0,
            myIntention: stats.myIntention || 0,
          },
          // 增量数据（用于右上角小加号显示）
          statsIncrement: {
            myPublish: stats.myPublishIncrement || 0,
            interestedInMe: stats.interestedInMeIncrement || 0,
            unlocked: stats.unlockedIncrement || 0,
            browseHistory: stats.browseHistoryIncrement || 0,
            myFavorite: stats.myFavoriteIncrement || 0,
            myIntention: stats.myIntentionIncrement || 0,
          },
          isAdmin,
        });
        // 同步到 globalData 供其他页面使用（如发布页）
        const app = getApp();
        if (app.globalData) {
          app.globalData.isAdmin = isAdmin;
          app.globalData.openid = stats.openid || app.globalData.openid;
        }
        // 首次使用时打印 openid，方便管理员复制添加到 admins 集合
        if (!isAdmin && stats.openid) {
          console.log('[mine] 当前用户 openid:', stats.openid, '（添加到 admins 集合即可成为管理员）');
        }
      }
    } catch (e) { 
      console.error('加载统计数据失败:', e);
      // 静默失败，使用默认值
    }
  },

  // 积分状态。邀请码也从这里来，分享路径要用它，所以收费关闭时也加载。
  async loadGrowth() {
    try {
      const result = await callCloudFunction('user', { action: 'growthStatus' }, { toast: false });
      if (result.code === 0 && result.data) {
        this.setData({ growth: result.data });
        const app = getApp();
        if (app.globalData && result.data.inviteCode) app.globalData.inviteCode = result.data.inviteCode;
      }
    } catch (e) { /* 静默：积分卡片不显示即可 */ }
  },

  async onCheckinTap() {
    if (this.data.checkingIn || !this.data.growth || this.data.growth.checkedInToday) return;
    this.setData({ checkingIn: true });
    try {
      const result = await callCloudFunction('user', { action: 'checkin' }, { toast: false });
      wx.showToast({ title: result.code === 0 ? `签到成功 +${result.data.earned}` : result.message, icon: result.code === 0 ? 'success' : 'none' });
    } catch (e) {
      wx.showToast({ title: '签到失败，请重试', icon: 'none' });
    } finally {
      this.setData({ checkingIn: false });
      this.loadGrowth();
    }
  },

  async onRedeemTap() {
    const g = this.data.growth;
    if (!g || this.data.redeeming) return;
    if (g.points < g.pointsPerUnlock) {
      wx.showToast({ title: `需要 ${g.pointsPerUnlock} 积分才能兑换`, icon: 'none' });
      return;
    }
    const { confirm } = await new Promise((resolve) => wx.showModal({
      title: '兑换解锁次数',
      content: `用 ${g.pointsPerUnlock} 积分兑换 1 次解锁？`,
      success: resolve,
      fail: () => resolve({ confirm: false }),
    }));
    if (!confirm) return;
    this.setData({ redeeming: true });
    try {
      const result = await callCloudFunction('user', { action: 'redeemPoints' }, { toast: false });
      // success toasts show at most 7 characters
      wx.showToast({ title: result.code === 0 ? '已兑换1次解锁' : result.message, icon: result.code === 0 ? 'success' : 'none' });
    } catch (e) {
      wx.showToast({ title: '兑换失败，请重试', icon: 'none' });
    } finally {
      this.setData({ redeeming: false });
      this.loadGrowth();
      this.loadUnlockBalance();
    }
  },

  // 分享给好友 / 朋友圈（含「邀请好友」按钮）。分享文案不提任何奖励（微信禁止诱导分享）。
  onShareAppMessage() {
    return { title: '转租鸭：提前退租不白亏，转租房源一站找', path: withInviter('/pages/index/index') };
  },

  onShareTimeline() {
    return { title: '转租鸭：提前退租不白亏，转租房源一站找', query: timelineQuery() };
  },

  // 加载解锁余额（实时从云函数获取）
  async loadUnlockBalance() {
    try {
      const result = await callCloudFunction('unlock', { action: 'getUnlockStats' }, { toast: false });
      if (result.code === 0 && result.data) {
        const balance = result.data.remainingUnlocks || 0;
        this.setData({ unlockBalance: balance });
        // 同步到 globalData 供其他页面使用
        const app = getApp();
        if (app.globalData) {
          app.globalData.unlockBalance = balance;
        }
      }
    } catch (e) {
      // 静默失败，使用 globalData 中的旧值
      this.setData({ unlockBalance: (getApp().globalData.unlockBalance) || 0 });
    }
  },

  // 前往登录
  onLoginTap() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  // ===== 导航 =====
  onMyPublishTap() {
    if (!this.data.isLogin) {
      // 未登录，提示登录
      requireLogin(() => {
        // 登录成功后跳转
        wx.navigateTo({ 
          url: '/pages/my-publish/my-publish' 
        });
      });
      return;
    }
    // 跳转到我的发布页面，管理自己发布的房源信息
    wx.navigateTo({ 
      url: '/pages/my-publish/my-publish' 
    });
  },

  onInterestedInMeTap() {
    if (!this.data.isLogin) {
      requireLogin(() => this.onInterestedInMeTap());
      return;
    }
    wx.navigateTo({ url: '/pages/intention/intention' });
  },

  onUnlockedTap() {
    if (!this.data.isLogin) {
      requireLogin(() => this.onUnlockedTap());
      return;
    }
    wx.navigateTo({ url: '/pages/my-unlocked/my-unlocked' });
  },

  onBrowseHistoryTap() {
    if (!this.data.isLogin) {
      requireLogin(() => this.onBrowseHistoryTap());
      return;
    }
    wx.navigateTo({ url: '/pages/browse-history/browse-history' });
  },

  onMyFavoriteTap() {
    if (!this.data.isLogin) {
      requireLogin(() => this.onMyFavoriteTap());
      return;
    }
    wx.navigateTo({ url: '/pages/my-favorite/my-favorite' });
  },

  onMyIntentionTap() {
    if (!this.data.isLogin) {
      requireLogin(() => this.onMyIntentionTap());
      return;
    }
    wx.navigateTo({ url: '/pages/my-interest/my-interest' });
  },

  // 客服
  onContactService() {
    this.setData({ showServiceModal: true });
  },

  onCloseServiceModal() {
    this.setData({ showServiceModal: false });
  },

  onCopyWechat() {
    wx.setClipboardData({
      data: 'alex_gogoup',
      success: () => wx.showToast({ title: '微信号已复制', icon: 'success' }),
    });
  },

  onCopyEmail() {
    wx.setClipboardData({
      data: '996441137@qq.com',
      success: () => wx.showToast({ title: '邮箱已复制', icon: 'success' }),
    });
  },

  // 用户协议
  onAgreementTap() {
    wx.navigateTo({ url: '/pages/agreement/agreement' });
  },

  // 隐私政策
  onPrivacyTap() {
    wx.navigateTo({ url: '/pages/privacy/privacy' });
  },

  // 购买解锁卡（支付功能关闭时不可达，兜底拦截）
  onBuyUnlockTap() {
    if (!this.data.paymentEnabled) {
      wx.showToast({ title: '当前为免费模式，无需购买', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/unlock/unlock' });
  },

  // 退出登录
  onLogoutTap() {
    wx.showModal({
      title: '退出登录',
      content: '确定要退出当前账号吗？',
      confirmText: '退出',
      confirmColor: '#FF4444',
      success: (res) => {
        if (res.confirm) {
          logout();
          this.setData({ isLogin: false, userInfo: null, isAdmin: false, stats: {
            myPublish: 0, interestedInMe: 0, unlocked: 0, browseHistory: 0, myFavorite: 0, myIntention: 0,
          }});
          wx.showToast({ title: '已退出登录', icon: 'none' });
        }
      },
    });
  },

  // ===== 头像昵称编辑功能 =====

  // 用户点击头像按钮 → 选图（只用 album，避免 camera 权限问题）
  onChooseAvatarTap() {
    wx.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType: ['album'],
      success: (res) => {
        console.log('[mine] chooseImage success:', res.tempFilePaths);
        const avatarUrl = res.tempFilePaths[0];
        if (!avatarUrl) return;
        this.uploadAvatar(avatarUrl);
      },
      fail: (err) => {
        console.error('[mine] chooseImage fail:', JSON.stringify(err));
        if (err.errMsg && (
          err.errMsg.includes('cancel') ||
          err.errMsg.includes('cancel:')
        )) return;
        wx.showToast({ title: '选择图片失败，请重试', icon: 'none' });
      }
    });
  },

  // 上传头像到云存储
  uploadAvatar(avatarUrl) {
    wx.showLoading({ title: '上传中...' });

    const cloudPath = `avatars/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
    wx.cloud.uploadFile({
      cloudPath,
      filePath: avatarUrl,
      success: (uploadRes) => {
        const fileID = uploadRes.fileID;
        // 更新云数据库中的头像
        this.doUpdateProfile(fileID, null);
      },
      fail: (err) => {
        console.error('头像上传失败:', err);
        wx.hideLoading();
        wx.showToast({ title: '头像上传失败', icon: 'none' });
      },
    });
  },

  // 点击昵称区域打开编辑弹窗
  onEditNickName() {
    this.setData({
      showNickNameModal: true,
      editNickName: this.data.userInfo?.nickName || '',
    });
  },

  // 昵称输入
  onEditNickNameInput(e) {
    this.setData({ editNickName: e.detail.value });
  },

  // 昵称失焦（微信 type="nickname" 会在此时返回真实昵称）
  onEditNickNameBlur(e) {
    const realName = e.detail.value;
    if (realName) {
      this.setData({ editNickName: realName });
    }
  },

  // 确认修改昵称
  onNickNameConfirm() {
    const newNickName = this.data.editNickName.trim();
    if (!newNickName) {
      wx.showToast({ title: '昵称不能为空', icon: 'none' });
      return;
    }
    this.doUpdateProfile(null, newNickName);
    this.setData({ showNickNameModal: false });
  },

  // 关闭昵称编辑弹窗
  onNickNameModalClose() {
    this.setData({ showNickNameModal: false });
  },

  // 阻止事件冒泡
  stopPropagation() {},

  // ===== 联系方式设置 =====

  // 加载已保存的联系方式
  async loadContactInfo() {
    try {
      const result = await callCloudFunction('user', { action: 'getContactInfo' });
      if (result.code === 0 && result.data) {
        const { contactPhone, contactWechat } = result.data;
        const saved = !!(contactPhone || contactWechat);
        const preview = contactPhone ? contactPhone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : (contactWechat ? contactWechat.substring(0, 2) + '****' : '');
        this.setData({
          contactInfoSaved: saved,
          contactInfoPreview: preview,
        });
      }
    } catch (e) { /* 静默 */ }
  },

  // 打开联系方式编辑弹窗
  async onEditContactTap() {
    if (!this.data.isLogin) {
      requireLogin(() => this.onEditContactTap());
      return;
    }
    // 先读取已保存的联系方式
    try {
      const result = await callCloudFunction('user', { action: 'getContactInfo' });
      if (result.code === 0 && result.data) {
        this.setData({
          editContactPhone: result.data.contactPhone || '',
          editContactWechat: result.data.contactWechat || '',
          showContactModal: true,
        });
        return;
      }
    } catch (e) {}
    this.setData({
      editContactPhone: '',
      editContactWechat: '',
      showContactModal: true,
    });
  },

  onEditContactPhoneInput(e) {
    this.setData({ editContactPhone: e.detail.value });
  },

  onEditContactWechatInput(e) {
    this.setData({ editContactWechat: e.detail.value });
  },

  onContactModalClose() {
    this.setData({ showContactModal: false });
  },

  // 保存联系方式
  async onContactSave() {
    const { editContactPhone, editContactWechat } = this.data;
    if (!editContactPhone && !editContactWechat) {
      wx.showToast({ title: '请至少填写一种联系方式', icon: 'none' });
      return;
    }

    wx.showLoading({ title: '保存中...' });
    try {
      const result = await callCloudFunction('user', {
        action: 'saveContactInfo',
        contactPhone: editContactPhone,
        contactWechat: editContactWechat,
      });
      wx.hideLoading();
      if (result.code === 0) {
        this.setData({ showContactModal: false });
        wx.showToast({ title: '保存成功', icon: 'success' });
        this.loadContactInfo();
      } else {
        wx.showToast({ title: result.message || '保存失败', icon: 'none' });
      }
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    }
  },

  // 统一更新用户资料（头像和/或昵称）
  doUpdateProfile(avatarUrl, nickName) {
    const app = getApp();
    const currentInfo = this.data.userInfo || {};
    
    const newAvatarUrl = avatarUrl || currentInfo.avatarUrl || '';
    const newNickName = nickName || currentInfo.nickName || '用户';

    updateProfile(newAvatarUrl, newNickName).then((res) => {
      wx.hideLoading();
      if (res.success) {
        const newUserInfo = { ...currentInfo, avatarUrl: newAvatarUrl, nickName: newNickName };
        this.setData({ userInfo: newUserInfo });
        app.globalData.userInfo = newUserInfo;
        wx.showToast({ title: '更新成功', icon: 'success' });
      } else {
        wx.showToast({ title: res.message || '更新失败', icon: 'none' });
      }
    }).catch(() => {
      wx.hideLoading();
      wx.showToast({ title: '更新失败', icon: 'none' });
    });
  },

  // 前往管理员后台
  onAgentTap() {
    wx.navigateTo({ url: '/pages/agent/agent?surface=general' });
  },
  onAgentAdminTap() {
    wx.navigateTo({ url: '/pages/admin-agent/admin-agent' });
  },
  onAdminTap() {
    if (!this.data.isLogin) {
      // 未登录，提示登录
      requireLogin(() => {
        // 登录成功后跳转到管理员后台
        this.goToAdminPage();
      });
      return;
    }
    
    // 已登录，直接跳转
    this.goToAdminPage();
  },

  // 跳转到管理员页面
  goToAdminPage() {
    wx.navigateTo({ 
      url: '/pages/admin/admin' 
    });
  },
});
