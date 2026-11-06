// pages/my-favorite/my-favorite.js - 我的收藏
const { callCloudFunction, resolveCloudImages, getErrorMessage } = require('../../utils/request-cloud');
const { formatPrice, formatRemainingLease, formatRoomType } = require('../../utils/format');
const { checkLogin } = require('../../utils/auth');
const config = require('../../config');

Page({
  data: {
    list: [],
    loading: true,
    hasMore: false,
    page: 1,
    showUnlockModal: false,
    remainingUnlocks: 0,
    hasPurchasedPackage: false,
    currentHouseId: '',
    // 支付功能开关（审核期间为 false，联系方式免费查看）
    paymentEnabled: config.features.payment === true,
    notLogin: false,
  },

  onLoad() {
    this._firstShow = true;
    this._checkAndLoad();
  },

  onShow() {
    // 跳过首次 onShow（onLoad 已加载）
    if (this._firstShow) {
      this._firstShow = false;
      return;
    }
    // 之后每次显示时刷新（可能刚取消收藏回来，或刚登录回来）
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
      const result = await callCloudFunction('favorite', {
        action: 'list',
        page,
        limit: 15,
      });

      if (result.code === 0) {
        const raw = (result.data.list || []).filter(item => item.houseDetail);
        const list = raw.map(item => {
          const h = item.houseDetail || {};
          const images = h.houseImages || [];
          return {
            _id: item._id,
            houseId: item.houseId,
            favTime: item.createdAt,
            title: h.title || item.houseTitle || '房源',
            priceText: formatPrice(h.monthlyRent || item.houseMonthlyRent || 0),
            remainText: h.remainingDays ? formatRemainingLease(Math.round(h.remainingDays / 30)) : '',
            roomTypeText: formatRoomType(h.roomType || ''),
            cityText: [h.city || item.houseCity, h.district || item.houseDistrict].filter(Boolean).join(' · '),
            coverImage: images[0] || item.houseMainImage || '',
            isOffline: h.status && h.status !== 'approved',
          };
        }).filter(item => !item.isOffline);

        // 处理 cloud:// 图片
        const needResolve = list.filter(i => i.coverImage && i.coverImage.startsWith('cloud://'));
        if (needResolve.length > 0) {
          resolveCloudImages(needResolve.map(i => i.coverImage)).then(urls => {
            const updatedList = this.data.list.map(i => {
              const idx = needResolve.findIndex(n => n.houseId === i.houseId);
              return idx >= 0 ? { ...i, coverImage: urls[idx] || i.coverImage } : i;
            });
            this.setData({ list: updatedList });
          }).catch(() => {});
        }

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
      console.error('加载收藏列表失败:', e);
      this.setData({ loading: false });
    }
  },

  onHouseTap(e) {
    const { id } = e.currentTarget.dataset;
    if (!id) return;
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // 引导表达意向：显示解锁弹窗
  onGoExpressInterest(e) {
    const { id } = e.currentTarget.dataset;
    if (!id) return;
    this.setData({ currentHouseId: id });
    // 免费模式：不弹付费解锁弹窗，直接进详情页，点击联系Ta免费查看
    if (!this.data.paymentEnabled) {
      wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
      return;
    }
    this.showUnlockModal();
  },

  // 显示解锁弹窗
  showUnlockModal() {
    this.loadRemainingUnlocks();
    this.setData({ showUnlockModal: true });
  },

  // 关闭解锁弹窗
  onCloseUnlockModal() {
    this.setData({ showUnlockModal: false });
  },

  // 加载剩余解锁次数
  async loadRemainingUnlocks() {
    try {
      const result = await callCloudFunction('unlock', { action: 'getUnlockStats' });
      if (result.code === 0) {
        this.setData({
          remainingUnlocks: result.data.remainingUnlocks || 0,
          hasPurchasedPackage: (result.data.remainingUnlocks || 0) > 0,
        });
      }
    } catch (e) {
      console.error('加载解锁次数失败:', e);
    }
  },

  // 微信支付解锁
  onWechatPay() {
    this.onCloseUnlockModal();
    wx.navigateTo({ url: '/pages/unlock/unlock' });
  },

  // 使用解锁卡解锁
  async onUseUnlockCard() {
    const { currentHouseId, remainingUnlocks } = this.data;
    if (!currentHouseId) return;
    if (remainingUnlocks <= 0) {
      wx.showToast({ title: '解锁次数不足', icon: 'none' });
      return;
    }

    try {
      const result = await callCloudFunction('unlock', {
        action: 'unlock',
        houseId: currentHouseId,
        scene: 'contact',
      });

      if (result.code === 0) {
        wx.showToast({ title: '解锁成功', icon: 'success' });
        this.onCloseUnlockModal();
        // 跳转到详情页查看联系方式
        wx.navigateTo({ url: `/pages/detail/detail?id=${currentHouseId}` });
      } else if (result.code === 402) {
        wx.showToast({ title: '解锁次数不足', icon: 'none' });
        if (this.data.paymentEnabled) {
          this.showUnlockPurchasePrompt();
        }
      } else {
        wx.showToast({ title: result.message || '解锁失败', icon: 'none' });
      }
    } catch (e) {
      wx.showToast({ title: getErrorMessage(e, '解锁失败，请重试'), icon: 'none' });
    }
  },

  // 显示购买解锁卡提示
  showUnlockPurchasePrompt() {
    wx.showModal({
      title: '解锁次数不足',
      content: '您的解锁次数已用完，是否前往购买解锁卡？',
      confirmText: '去购买',
      cancelText: '取消',
      success: (res) => {
        if (res.confirm) {
          wx.navigateTo({ url: '/pages/unlock/unlock' });
        }
      },
    });
  },

  // 购买套餐（弹窗内按钮）
  onBuyPackage() {
    this.onCloseUnlockModal();
    wx.navigateTo({ url: '/pages/unlock/unlock' });
  },

  // 取消收藏
  async onUnfavorite(e) {
    const { id } = e.currentTarget.dataset; // houseId
    if (!id) return;

    wx.showModal({
      title: '取消收藏',
      content: '确定要取消收藏该房源吗？',
      confirmText: '取消收藏',
      cancelText: '保留',
      confirmColor: '#FF4444',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          const result = await callCloudFunction('favorite', { action: 'remove', houseId: id });
          if (result.code === 0) {
            this.setData({ list: this.data.list.filter(i => i.houseId !== id) });
            wx.showToast({ title: '已取消收藏', icon: 'none' });
          } else {
            wx.showToast({ title: result.message || '操作失败', icon: 'none' });
          }
        } catch (err) {
          wx.showToast({ title: getErrorMessage(err, '操作失败，请重试'), icon: 'none' });
        }
      },
    });
  },
});
