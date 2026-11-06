// pages/intention/intention.js - 对我感兴趣（房东视角：谁对我的房源感兴趣）
const { callCloudFunction, waitForOrderPaid } = require('../../utils/request-cloud');
const { formatPrice, formatRoomType, formatRelativeTime } = require('../../utils/format');
const { requireLogin, checkLogin } = require('../../utils/auth');
const config = require('../../config');
const app = getApp();

Page({
  data: {
    list: [],
    loading: true,
    hasMore: false,
    page: 1,
    // 解锁弹窗相关
    showUnlockModal: false,
    remainingUnlocks: 0,
    hasPurchasedPackage: false,
    // 支付功能开关（审核期间为 false，解锁免费）
    paymentEnabled: config.features.payment === true,
    // 当前要解锁的意向ID和索引
    pendingUnlockId: '',
    pendingUnlockIndex: -1,
    // 解锁中的意向ID
    unlockingId: '',
    notLogin: false,
  },

  onLoad() {
    this._checkAndLoad();
  },

  onShow() {
    this._checkAndLoad();
  },

  // 检查登录状态后加载数据
  _checkAndLoad() {
    if (!checkLogin()) {
      this.setData({ notLogin: true, loading: false, list: [] });
      return;
    }
    this.setData({ notLogin: false });
    this.loadList(true);
  },

  // 跳转登录页
  onGoLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  onPullDownRefresh() {
    this.loadList(true).then(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.hasMore) this.loadList(false);
  },

  async loadList(reset = false) {
    if (this.data.loading && !reset) return;
    const page = reset ? 1 : this.data.page;
    this.setData({ loading: true });

    try {
      const result = await callCloudFunction('interest', {
        action: 'allMyHouseIntentions',
        page,
        limit: 20,
      });

      if (result.code === 0) {
        const raw = result.data.list || [];
        const list = raw.map(item => {
          const h = item.houseInfo || {};
          return {
            _id: item._id,
            houseId: item.houseId,
            houseTitle: h.title || item.houseTitle || '我的房源',
            housePriceText: formatPrice(h.monthlyRent || item.houseMonthlyRent || 0),
            houseRoomTypeText: formatRoomType(h.roomType || item.houseRoomType || ''),
            houseCoverImage: (h.houseImages || [])[0] || item.houseMainImage || '',
            seekerNickName: item.seekerNickName || '求租者',
            seekerAvatar: item.seekerAvatar || '/assets/icons/default-avatar.png',
            timeText: formatRelativeTime(item.createdAt),
            isNewIntent: item.status === 'pending',
            isUnlocked: item.isUnlocked || false,
            contactInfo: item.contactInfo || null,
          };
        });

        this.setData({
          list: reset ? list : [...this.data.list, ...list],
          hasMore: result.data.hasMore || false,
          page: page + 1,
          loading: false,
        });
      } else {
        this.setData({ loading: false });
      }
    } catch (e) {
      console.error('加载意向列表失败:', e);
      this.setData({ loading: false });
    }
  },

  // 跳转到对应房源
  onHouseTap(e) {
    const { id } = e.currentTarget.dataset;
    if (!id) return;
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // 点击解锁按钮 → 弹出解锁弹窗
  async onUnlockTap(e) {
    if (!checkLogin()) {
      requireLogin(() => this.onUnlockTap(e));
      return;
    }

    const { id, index } = e.currentTarget.dataset;
    if (!id) return;

    // 记录要解锁的意向
    this._pendingUnlockId = id;
    this._pendingUnlockIndex = index;

    // 免费模式：跳过付费弹窗，直接免费解锁
    if (!this.data.paymentEnabled) {
      await this.doUnlockSeeker(id, index, 'free');
      return;
    }

    try {
      const result = await callCloudFunction('unlock', { action: 'getUnlockStats' });
      if (result.code === 0) {
        this.setData({
          remainingUnlocks: result.data.remainingUnlocks || 0,
          hasPurchasedPackage: (result.data.totalPurchasedUnlocks || 0) > 0,
          showUnlockModal: true,
        });
      } else {
        this.setData({ showUnlockModal: true, remainingUnlocks: 0 });
      }
    } catch (e) {
      this.setData({ showUnlockModal: true, remainingUnlocks: 0 });
    }
  },

  // 关闭解锁弹窗
  onCloseUnlockModal() {
    this.setData({ showUnlockModal: false });
  },

  stopPropagation() {},

  // 微信支付（单次付费）
  onWechatPay() {
    this.setData({ showUnlockModal: false });
    const id = this._pendingUnlockId;
    const index = this._pendingUnlockIndex;

    wx.showModal({
      title: '微信支付',
      content: '单次解锁该意向者联系方式，费用¥3.00，确认支付？',
      confirmText: '确认支付',
      cancelText: '取消',
      confirmColor: '#07C160',
      success: async (res) => {
        if (!res.confirm) return;
        await this.doUnlockSeeker(id, index, 'single');
      },
    });
  },

  // 使用解锁卡
  onUseUnlockCard() {
    const { remainingUnlocks } = this.data;
    if (remainingUnlocks <= 0) {
      wx.showToast({ title: '解锁次数不足', icon: 'none' });
      return;
    }
    this.setData({ showUnlockModal: false });

    const id = this._pendingUnlockId;
    const index = this._pendingUnlockIndex;

    wx.showModal({
      title: '确认使用解锁卡',
      content: `当前剩余 ${remainingUnlocks} 次解锁机会，本次将消耗 1 次。确认使用？`,
      confirmText: '确认使用',
      cancelText: '取消',
      confirmColor: '#FF6B6B',
      success: async (res) => {
        if (!res.confirm) return;
        await this.doUnlockSeeker(id, index, 'card');
      },
    });
  },

  // 去购买解锁卡
  onBuyPackage() {
    this.setData({ showUnlockModal: false });
    wx.navigateTo({ url: '/pages/unlock/unlock' });
  },

  // 执行解锁意向者联系方式
  async doUnlockSeeker(interestId, index, method) {
    if (!interestId) return;
    this.setData({ unlockingId: interestId });

    try {
      wx.showLoading({ title: '解锁中...' });

      if (method === 'single' && this.data.paymentEnabled) {
        // 单次支付流程
        // 从列表中获取真正的 houseId（而非 interestId）
        const listItem = this.data.list[index];
        const realHouseId = listItem ? listItem.houseId : interestId;

        const payResult = await callCloudFunction('payment', {
          action: 'singlePurchase',
          houseId: realHouseId,
        });
        if (payResult.code !== 0) {
          throw new Error(payResult.message || '创建订单失败');
        }

        // mock 模式跳过拉起支付
        const { orderId, outTradeNo, paymentParams, isMock } = payResult.data;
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
                    reject({ code: -1, message: '支付失败' });
                  }
                },
              });
            });
          } catch (payErr) {
            wx.hideLoading();
            this.setData({ unlockingId: '' });
            if (payErr.code === -2) {
              wx.showToast({ title: '支付已取消', icon: 'none' });
            } else {
              wx.showToast({ title: '支付失败', icon: 'none' });
            }
            return;
          }
        }

        // 轮询订单状态，以服务端确认为准
        const paid = await waitForOrderPaid(orderId, outTradeNo, isMock);
        if (!paid) {
          wx.hideLoading();
          this.setData({ unlockingId: '' });
          wx.showModal({
            title: '支付确认中',
            content: '系统正在确认您的支付，确认后解锁次数将到账，请稍后重试解锁。',
            showCancel: false,
            confirmText: '我知道了',
          });
          return;
        }
      }

      // 调用解锁接口
      const result = await callCloudFunction('unlock', {
        action: 'unlockSeeker',
        interestId,
      });

      wx.hideLoading();

      if (result.code === 0) {
        const list = this.data.list;
        if (list[index]) {
          list[index] = {
            ...list[index],
            isUnlocked: true,
            contactInfo: {
              phone: result.data.contactPhone || '',
              wechat: result.data.contactWechat || '',
            },
          };
          this.setData({ list, unlockingId: '' });
        }
        wx.showToast({ title: this.data.paymentEnabled ? '解锁成功' : '已获取联系方式', icon: 'success' });
      } else if (result.code === 402 && this.data.paymentEnabled) {
        this.setData({ unlockingId: '' });
        wx.showModal({
          title: '解锁次数不足',
          content: '请购买解锁卡后重试',
          confirmText: '去购买',
          cancelText: '取消',
          success: (r) => {
            if (r.confirm) wx.navigateTo({ url: '/pages/unlock/unlock' });
          },
        });
      } else {
        throw new Error(result.message || '解锁失败');
      }
    } catch (err) {
      console.error('解锁失败:', err);
      wx.hideLoading();
      if (err.code !== -2) {
        wx.showToast({ title: err.message || '解锁失败，请重试', icon: 'none' });
      }
      this.setData({ unlockingId: '' });
    }
  },

  // 复制联系方式
  onCopyContact(e) {
    const { text } = e.currentTarget.dataset;
    if (!text) return;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '已复制', icon: 'none' }),
    });
  },
});
