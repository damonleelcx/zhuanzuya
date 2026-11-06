// utils/payment.js - 支付模块（iOS/Android分流）- 云开发版本
const { callCloudFunction } = require('./request-cloud');

/**
 * 解锁意向用户 - 核心盈利流程
 * @param {string} intentionId 意向记录ID
 * @param {Function} onSuccess 成功回调
 */
const unlockIntention = async (intentionId, onSuccess) => {
  const app = getApp();

  // 先调用云函数解锁（服务端校验余额并原子扣减）
  try {
    const res = await callCloudFunction('unlock', {
      action: 'unlockSeeker',
      interestId: intentionId,
    });
    // 云函数成功后才更新本地状态
    if (res.code === 0) {
      if (app.globalData.unlockBalance > 0) {
        app.globalData.unlockBalance -= 1;
      }
      onSuccess && onSuccess(res);
    } else {
      wx.showToast({ title: res.message || '解锁失败', icon: 'none' });
    }
  } catch (err) {
    wx.showToast({ title: '解锁失败，请重试', icon: 'none' });
  }
  return;

  // 余额不足，引导购买
  wx.navigateTo({ url: `/pages/unlock/unlock?intention_id=${intentionId}` });
};

/**
 * 购买解锁卡
 * @param {string} productId 商品ID（套餐ID）
 * @param {Function} onSuccess 购买成功回调
 */
const purchaseUnlockCard = async (productId, onSuccess) => {
  const app = getApp();
  const platform = getPlatform();

  try {
    wx.showLoading({ title: '处理中...' });

    if (platform === 'ios') {
      // iOS - 苹果IAP流程（通过微信虚拟支付插件）
      await purchaseIOS(productId, onSuccess);
    } else {
      // Android - 微信支付
      await purchaseAndroid(productId, onSuccess);
    }
  } catch (err) {
    wx.showToast({ title: '支付失败', icon: 'none' });
  } finally {
    wx.hideLoading();
  }
};

/**
 * Android - 微信支付流程
 */
const purchaseAndroid = async (productId, onSuccess) => {
  // Step 1: 调用云函数创建支付订单，获取预付款参数
  const prepayRes = await callCloudFunction('payment', {
    action: 'purchase',
    packageId: productId,
    platform: 'android',
  });

  const { timeStamp, nonceStr, package: pkg, signType, paySign, orderId } = prepayRes;

  return new Promise((resolve, reject) => {
    wx.requestPayment({
      timeStamp,
      nonceStr,
      package: pkg,
      signType,
      paySign,
      success: async () => {
        // Step 2: 云函数核验支付结果，发放解锁次数
        try {
          const verifyRes = await callCloudFunction('payment', {
            action: 'confirmPayment',
            orderId,
          });
          const app = getApp();
          app.globalData.unlockBalance = verifyRes.newBalance || app.globalData.unlockBalance;
          wx.showToast({ title: '购买成功！', icon: 'success' });
          onSuccess && onSuccess(verifyRes);
          resolve();
        } catch (e) {
          reject(e);
        }
      },
      fail: (err) => {
        if (err.errMsg && err.errMsg.includes('cancel')) {
          wx.showToast({ title: '已取消支付', icon: 'none' });
          resolve({ cancelled: true });
        } else {
          reject(err);
        }
      },
    });
  });
};

/**
 * iOS - 苹果IAP流程（通过微信虚拟支付插件）
 * 注意：需要在app.json中配置虚拟支付插件
 * 如果插件未注册，自动降级为微信支付
 */
const purchaseIOS = async (productId, onSuccess) => {
  // 安全检查：虚拟支付插件是否可用
  let plugin;
  try {
    plugin = requirePlugin('virtualPaymentPlugin');
    if (!plugin || !plugin.requestVirtualPayment) {
      console.warn('虚拟支付插件未正确加载，降级为微信支付');
      plugin = null;
    }
  } catch (e) {
    console.warn('虚拟支付插件未注册，降级为微信支付:', e.message);
    plugin = null;
  }

  // 如果插件不可用，降级到 Android 微信支付流程
  if (!plugin) {
    console.log('iOS 虚拟支付插件不可用，使用微信支付');
    return await purchaseAndroid(productId, onSuccess);
  }

  // 从云函数获取商品token
  const tokenRes = await callCloudFunction('payment', {
    action: 'getIosToken',
    packageId: productId,
  });

  return new Promise((resolve, reject) => {
    plugin.requestVirtualPayment({
      offerId: tokenRes.offerId,
      offerVersion: tokenRes.offerVersion,
      attachedData: tokenRes.attachedData,
      success: async (res) => {
        try {
          // 云函数验证IAP收据
          const verifyRes = await callCloudFunction('payment', {
            action: 'confirmPayment',
            transactionId: res.transactionId,
            productId,
            platform: 'ios',
          });
          const app = getApp();
          app.globalData.unlockBalance = verifyRes.newBalance || app.globalData.unlockBalance;
          wx.showToast({ title: '购买成功！', icon: 'success' });
          onSuccess && onSuccess(verifyRes);
          resolve();
        } catch (e) {
          reject(e);
        }
      },
      fail: (err) => {
        if (err.errCode === -1) {
          wx.showToast({ title: '已取消支付', icon: 'none' });
          resolve({ cancelled: true });
        } else {
          reject(err);
        }
      },
    });
  });
};

/**
 * 获取当前平台
 */
const getPlatform = () => {
  const app = getApp();
  const sysInfo = app.globalData.systemInfo;
  if (!sysInfo) return 'other';
  const system = (sysInfo.system || '').toLowerCase();
  if (system.includes('ios')) return 'ios';
  return 'android';
};

module.exports = { unlockIntention, purchaseUnlockCard, getPlatform };
