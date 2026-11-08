// utils/auth.js - 微信登录（云开发版本 + 头像昵称填写能力）
const { callCloudFunction } = require('./request-cloud');
const { pendingInviter, clearInviter } = require('./share');

/**
 * 微信登录（头像昵称填写能力版本）
 * @param {object} params - { avatarUrl: 临时路径, nickName: 昵称 }
 * @returns {Promise<object>} 登录结果
 */
const loginWithAvatar = async (params = {}) => {
  try {
    const { avatarUrl, nickName } = params;

    // 1. 如果有头像临时路径，先上传到云存储获取 fileID
    let cloudAvatarUrl = '';
    if (avatarUrl) {
      try {
        const cloudPath = `avatars/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
        const uploadRes = await wx.cloud.uploadFile({
          cloudPath,
          filePath: avatarUrl,
        });
        cloudAvatarUrl = uploadRes.fileID;
        console.log('头像上传成功');
      } catch (uploadErr) {
        console.warn('头像上传失败，将使用默认头像');
        wx.showToast({ title: '头像上传失败，将使用默认头像', icon: 'none', duration: 2000 });
      }
    }

    // 2. 调用云函数获取 openid
    const result = await callCloudFunction('login', {
      userInfo: {
        nickName: nickName || '微信用户',
        avatarUrl: cloudAvatarUrl,
      },
      customAvatarUrl: cloudAvatarUrl,
      customNickName: nickName || '',
      inviteCode: pendingInviter(),
    }, { toast: false });
    clearInviter();
    const inviteCode = result.data?.userRecord?.inviteCode || '';

    // 3. 构建用户信息对象
    const userInfo = {
      nickName: nickName || '微信用户',
      avatarUrl: cloudAvatarUrl,
      loginType: 'avatar-fill',
    };

    // 4. 更新全局状态
    const app = getApp();
    if (app) {
      app.globalData.openid = result.data?.openid;
      app.globalData.inviteCode = inviteCode;
      app.globalData.userInfo = userInfo;
      app.globalData.isLogin = true;
    }

    // 5. 存储登录状态
    wx.setStorageSync('wx_auth', {
      openid: result.data?.openid,
      userInfo,
      inviteCode,
      loginTime: Date.now(),
    });

    return { success: true, data: result, userInfo };
  } catch (err) {
    // 修复 CRITICAL: 必须 throw 而非返回 {success:false}
    // 否则调用方的 try/catch 无法捕获，会导致登录失败仍显示"登录成功"
    throw err;
  }
};

/**
 * 静默登录（无用户交互，自动获取 openid）
 * @returns {Promise<object>} 登录结果
 */
const silentLogin = async () => {
  try {
    // 调用云函数获取 openid，不传任何 userInfo
    const result = await callCloudFunction('login', { inviteCode: pendingInviter() }, { toast: false });
    clearInviter();
    const inviteCode = result.data?.userRecord?.inviteCode || '';

    // 从云函数返回的用户记录中获取资料
    const userRecord = result.data?.userRecord || {};
    const userInfo = {
      nickName: userRecord.nickName || '微信用户',
      avatarUrl: userRecord.avatarUrl || '',
      loginType: 'silent',
    };

    // 更新全局状态
    const app = getApp();
    if (app) {
      app.globalData.openid = result.data?.openid;
      app.globalData.inviteCode = inviteCode;
      app.globalData.userInfo = userInfo;
      app.globalData.isLogin = true;
    }

    // 存储登录状态
    wx.setStorageSync('wx_auth', {
      openid: result.data?.openid,
      userInfo,
      inviteCode,
      loginTime: Date.now(),
    });

    return { success: true, data: result, userInfo };
  } catch (err) {
    console.error('静默登录失败:', err);
    throw err;
  }
};

/**
 * 更新用户头像和昵称（已登录状态下调用）
 * @param {string} avatarUrl - 头像临时路径
 * @param {string} nickName - 昵称
 * @returns {Promise<object>} 更新结果
 */
const updateProfile = async (avatarUrl, nickName) => {
  try {
    const result = await callCloudFunction('login', {
      action: 'updateProfile',
      customAvatarUrl: avatarUrl || '',
      customNickName: nickName || '',
    }, { toast: false });

    if (result.code === 0) {
      // 更新本地存储
      const app = getApp();
      const userInfo = {
        nickName: nickName || app?.globalData?.userInfo?.nickName || '微信用户',
        avatarUrl: avatarUrl || app?.globalData?.userInfo?.avatarUrl || '',
        loginType: 'avatar-fill',
      };

      if (app && app.globalData.isLogin) {
        app.globalData.userInfo = userInfo;
      }

      wx.setStorageSync('wx_auth', {
        openid: app?.globalData?.openid,
        userInfo,
        inviteCode: app?.globalData?.inviteCode || '',
        loginTime: Date.now(),
      });

      return { success: true };
    }
    return { success: false, message: result.message };
  } catch (err) {
    console.error('更新用户资料失败:', err);
    return { success: false, message: err.message };
  }
};

/**
 * 检查登录状态
 * @returns {boolean} 是否已登录
 */
const checkLogin = () => {
  const app = getApp();
  return !!(app && app.globalData.isLogin);
};

/**
 * 获取当前用户信息
 * @returns {object|null}
 */
const getUserInfo = () => {
  const app = getApp();
  return app ? app.globalData.userInfo : null;
};

/**
 * 获取 openid
 * @returns {string|null}
 */
const getOpenid = () => {
  const app = getApp();
  return app ? app.globalData.openid : null;
};

/**
 * 退出登录
 */
const logout = () => {
  // 清除本地存储
  wx.removeStorageSync('wx_auth');
  wx.removeStorageSync('admin_auth');

  // 清除全局状态
  const app = getApp();
  if (app) {
    app.globalData.openid = null;
    app.globalData.userInfo = null;
    app.globalData.isLogin = false;
    app.globalData.isAdmin = false;
    app.globalData.unlockBalance = 0;
  }
  
  // 提示用户
  wx.showToast({ title: '已退出登录', icon: 'success' });
};

/**
 * 登录守卫（需要登录时调用）
 * 未登录时弹窗提示并跳转登录页
 * @param {Function} callback 登录成功后的回调
 * @returns {boolean} 是否已登录
 */
const requireLogin = (callback) => {
  const app = getApp();
  if (!app) return false;
  
  if (app.globalData.isLogin) {
    callback && callback(app.globalData.userInfo);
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
};

module.exports = {
  login: silentLogin,  // 兼容旧引用，login 现在指向静默登录
  silentLogin,
  loginWithAvatar,
  updateProfile,
  checkLogin,
  getUserInfo,
  getOpenid,
  logout,
  requireLogin,
};
