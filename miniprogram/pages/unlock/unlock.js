// pages/unlock/unlock.js - 购买解锁卡页面
const { callCloudFunction, purchaseUnlock, waitForOrderPaid } = require('../../utils/request-cloud');
const { requireLogin } = require('../../utils/auth');
const config = require('../../config');

Page({
  data: {
    houseId: '',
    packages: [],
    selectedPackage: null,
    purchasing: false,
    showConfirmModal: false,
    loadError: false,
    unlockBalance: 0,
    paymentMode: 'mock',
  },

  onLoad(options) {
    // 支付功能关闭时不允许进入购买页（审核期间免费模式）
    if (config.features.payment !== true) {
      wx.showToast({ title: '当前为免费模式，无需购买', icon: 'none' });
      setTimeout(() => wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/index/index' }) }), 800);
      return;
    }
    this.setData({
      houseId: options.houseId || '',
    });
    this.loadPackages();
    this.loadUnlockBalance();
  },

  onShow() {
    // 返回页面时刷新余额
    this.loadUnlockBalance();
  },

  // 加载当前解锁余额
  async loadUnlockBalance() {
    try {
      const result = await callCloudFunction('unlock', { action: 'getUnlockStats' }, { toast: false });
      if (result.code === 0 && result.data) {
        this.setData({ unlockBalance: result.data.remainingUnlocks || 0 });
      }
    } catch (e) { /* 静默 */ }
  },

  // 加载套餐列表
  async loadPackages() {
    try {
      const result = await callCloudFunction('payment', { action: 'getPackages' });
      if (result.code === 0) {
        const packages = Object.entries(result.data.packages || {}).map(([id, info]) => ({
          id,
          name: info.name,
          description: info.description,
          price: info.price,
          unlocks: info.unlocks,
          days: info.days,
          icon: info.icon,
          selected: false,
          tag: this.getPackageTag(id),
        }));
        // 默认选中第二个（标准套餐）
        if (packages.length >= 2) {
          packages[1].selected = true;
          this.setData({ selectedPackage: packages[1] });
        } else if (packages.length > 0) {
          packages[0].selected = true;
          this.setData({ selectedPackage: packages[0] });
        }
        this.setData({ packages });
      }
    } catch (e) {
      console.error('加载套餐失败:', e);
      this.setData({ loadError: true });
    }
  },

  getPackageTag(id) {
    const tags = { 'basic': '', 'standard': '热卖', 'premium': '最划算' };
    return tags[id] || '';
  },

  // 选择套餐
  onSelectProduct(e) {
    const { id } = e.currentTarget.dataset;
    const packages = this.data.packages.map(pkg => ({ ...pkg, selected: pkg.id === id }));
    this.setData({ packages, selectedPackage: packages.find(pkg => pkg.id === id) });
  },

  // 购买套餐
  onPurchase() {
    if (!requireLogin()) return;
    if (!this.data.selectedPackage) {
      wx.showToast({ title: '请选择套餐', icon: 'none' });
      return;
    }
    this.setData({ showConfirmModal: true });
  },

  onCloseConfirmModal() {
    this.setData({ showConfirmModal: false });
  },

  async onConfirmPurchase() {
    this.setData({ showConfirmModal: false });
    await this.processPurchase(this.data.selectedPackage.id);
  },

  stopPropagation() {},

  // 处理购买流程
  async processPurchase(packageId) {
    this.setData({ purchasing: true });
    try {
      // 步骤1：创建订单
      wx.showLoading({ title: '创建订单...', mask: true });
      const result = await purchaseUnlock(packageId);
      if (result.code !== 0) {
        throw new Error(result.message || '创建订单失败');
      }
      const { orderId, outTradeNo, paymentParams, isMock } = result.data;
      wx.hideLoading();

      // 步骤2：拉起微信支付（mock模式跳过）
      if (!isMock) {
        try {
          await new Promise((resolve, reject) => {
            wx.requestPayment({
              timeStamp: paymentParams.timeStamp,
              nonceStr: paymentParams.nonceStr,
              package: paymentParams.package,
              signType: paymentParams.signType || 'MD5',
              paySign: paymentParams.paySign,
              success: resolve,
              fail: (err) => {
                if (err.errMsg && err.errMsg.includes('cancel')) {
                  reject({ code: -2, message: '支付已取消' });
                } else {
                  reject({ code: -1, message: '支付失败', detail: err });
                }
              },
            });
          });
        } catch (payErr) {
          this.setData({ purchasing: false });
          if (payErr.code === -2) {
            wx.showToast({ title: '支付已取消', icon: 'none' });
          } else {
            wx.showToast({ title: payErr.message || '支付失败', icon: 'none' });
          }
          return;
        }
      }

      // 步骤3：轮询订单状态，以服务端确认为准
      wx.showLoading({ title: '确认支付...', mask: true });
      const confirmed = await waitForOrderPaid(orderId, outTradeNo, isMock);
      wx.hideLoading();

      if (!confirmed) {
        this.setData({ purchasing: false });
        wx.showModal({
          title: '支付确认中',
          content: '您的支付已收到，系统正在确认。解锁次数将在确认后到账，请稍后查看。',
          showCancel: false,
          confirmText: '我知道了',
        });
        return;
      }

      // 步骤4：成功
      this.setData({ purchasing: false });
      wx.showToast({ title: '购买成功', icon: 'success', duration: 2000 });
      await this.loadUnlockBalance();
      const app = getApp();
      if (app && app.globalData) app.globalData.unlockBalance = this.data.unlockBalance;

      // 如果从详情页跳过来，直接返回
      if (this.data.houseId) {
        setTimeout(() => wx.navigateBack(), 1500);
      }
    } catch (err) {
      console.error('购买失败:', err);
      wx.hideLoading();
      this.setData({ purchasing: false });
      wx.showToast({ title: err.message || '购买失败，请重试', icon: 'none' });
    }
  },
});
