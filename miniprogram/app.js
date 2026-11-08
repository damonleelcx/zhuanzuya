// app.js - 转租鸭小程序（微信云开发版本）
const config = require('./config');
const { captureInviter } = require('./utils/share');

App({
  globalData: {
    userInfo: null,
    openid: null,
    isLogin: false,
    isAdmin: false, // 管理员身份（由 mine 页 loadStats 从云函数获取）
    unlockBalance: 0,
    systemInfo: null,
    db: null,
    envId: config.cloud.env,
    config: config,
  },

  // loginReady：非静默登录模式下立即 resolve（保持兼容）
  loginReady: Promise.resolve(),
  _loginResolve: null,

  onLaunch(options) {
    // 记下打开链接里分享人的邀请码（新用户注册时用）
    captureInviter(options);
    // 获取系统信息（用于支付平台判断）- 使用新的API
    wx.getDeviceInfo({
      success: (res) => {
        this.globalData.systemInfo = res;
      },
      fail: () => {
        // 如果新API失败，尝试使用旧API作为降级方案
        wx.getSystemInfo({
          success: (res) => {
            this.globalData.systemInfo = res;
          },
        });
      }
    });

    // 初始化云开发
    if (!wx.cloud) {
      console.error('请使用基础库 2.2.3 或以上版本以使用云能力');
      this._resolveLoginReady();
      return;
    }

    // 检查环境ID是否已配置
    if (this.globalData.envId === 'kuaizhongzu-xxxx' || !this.globalData.envId) {
      console.warn('⚠️ 警告：云开发环境ID未配置，请修改 config.js 中的 env 配置');
      console.warn('小程序将以模拟数据模式运行，云开发功能将不可用');
      this._resolveLoginReady();
      return;
    }

    // 初始化云开发
    wx.cloud.init({
      env: this.globalData.envId,
      traceUser: true,
    });

    // 获取数据库引用
    this.globalData.db = wx.cloud.database();
    if (config.app.debug) {
      console.log('云开发初始化成功，环境ID:', this.globalData.envId);
    }

    // 检查本地登录态（仅从缓存恢复，不自动静默登录）
    this.checkLoginStatus();

    if (config.app.debug) {
      console.log('App onLaunch 完成，当前登录状态:', {
        isLogin: this.globalData.isLogin,
        openid: this.globalData.openid ? '***' : null,
        hasAuth: !!wx.getStorageSync('wx_auth')
      });
    }
  },

  onShow(options) {
    captureInviter(options);
    // 小程序切到前台时，如果已登录则刷新解锁余额
    if (this.globalData.isLogin) {
      this.refreshUnlockBalance();
    }
  },

  // resolve loginReady
  _resolveLoginReady() {
    if (this._loginResolve) {
      this._loginResolve();
      this._loginResolve = null;
    }
  },

  // 检查登录状态：仅从本地缓存恢复，不自动静默登录
  checkLoginStatus() {
    try {
      const auth = wx.getStorageSync('wx_auth');
      if (auth && auth.openid) {
        // 从缓存恢复登录态
        this.globalData.openid = auth.openid;
        this.globalData.userInfo = auth.userInfo;
        this.globalData.inviteCode = auth.inviteCode || '';
        this.globalData.isLogin = true;
        
        // 异步刷新余额，失败不影响后续流程
        this.refreshUnlockBalance().catch(() => {});
      }
      // 无缓存登录态时不自动登录，由用户在登录页主动登录
    } catch (err) {
      console.warn('检查登录状态失败:', err);
    }
  },

  // 静默登录：自动获取 openid，无需用户交互
  async silentLogin() {
    try {
      const { result } = await wx.cloud.callFunction({
        name: 'login',
        data: {},  // 不传 userInfo，纯静默登录
        config: { timeout: 30000 }
      });

      if (result.code === 0 && result.data.openid) {
        // 从云函数返回的用户记录中获取资料
        const userRecord = result.data.userRecord || {};
        const userInfo = {
          nickName: userRecord.nickName || '微信用户',
          avatarUrl: userRecord.avatarUrl || '',
          loginType: 'silent',
        };

        const authData = {
          openid: result.data.openid,
          userInfo,
          loginTime: Date.now(),
        };
        wx.setStorageSync('wx_auth', authData);

        this.globalData.openid = result.data.openid;
        this.globalData.userInfo = userInfo;
        this.globalData.isLogin = true;

        if (config.app.debug) {
          console.log('静默登录成功');
        }

        // 异步刷新余额
        this.refreshUnlockBalance().catch(() => {});
      } else {
        console.warn('静默登录失败:', result?.message);
      }
    } catch (e) {
      console.error('静默登录失败:', e);
    } finally {
      // 无论成功失败，都 resolve loginReady
      this._resolveLoginReady();
    }
  },

  // 刷新解锁余额（云函数调用，静默处理失败）
  async refreshUnlockBalance() {
    if (!this.globalData.openid) return;

    try {
      const { result } = await wx.cloud.callFunction({
        name: 'user',
        data: {
          action: 'getBalance',
          openid: this.globalData.openid,
        },
        config: { timeout: 30000 }, // 对齐云函数 60s 超时
      });

      if (result && result.code === 0) {
        this.globalData.unlockBalance = result.data.balance || 0;
      }
    } catch (err) {
      // 冷启动/网络波动导致的超时不影响用户体验，静默处理
      console.warn('获取余额失败（启动后可重试）:', err.message || err);
    }
  },

  // 全局登录方法（需要登录时调用）
  // 未登录时弹窗提示并跳转登录页
  requireLogin(callback) {
    if (this.globalData.isLogin) {
      callback && callback(this.globalData.userInfo);
      return true;
    }

    // 未登录，弹窗提示并跳转登录页
    wx.showModal({
      title: '需要登录',
      content: '该功能需要登录后才能使用',
      confirmText: '去登录',
      cancelText: '稍后',
      success: (res) => {
        if (res.confirm) {
          wx.navigateTo({ url: '/pages/login/login' });
        }
      },
    });
    return false;
  },
});
