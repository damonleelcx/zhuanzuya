// pages/my-interest/my-interest.js - 我的意向（求租者视角：我对哪些房源表达了意向）
const { callCloudFunction, resolveCloudImages } = require('../../utils/request-cloud');
const { formatPrice, formatRoomType, formatRelativeTime } = require('../../utils/format');
const { requireLogin, checkLogin } = require('../../utils/auth');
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
    notLogin: false,
    // 支付功能开关（审核期间为 false，联系方式免费查看）
    paymentEnabled: config.features.payment === true,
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
        action: 'myList',
        page,
        limit: 15,
      });

      if (result.code === 0) {
        const raw = (result.data.list || []).filter(item => item.houseInfo);
        const list = raw.map(item => {
          const h = item.houseInfo || {};
          const images = h.houseImages || [];
          return {
            _id: item._id,
            houseId: item.houseId,
            interestTime: item.createdAt,
            timeText: formatRelativeTime(item.createdAt),
            title: h.title || item.houseTitle || '房源',
            priceText: formatPrice(h.monthlyRent || item.houseMonthlyRent || 0),
            roomTypeText: formatRoomType(h.roomType || item.houseRoomType || ''),
            cityText: [h.city || item.houseCity, h.district || item.houseDistrict].filter(Boolean).join(' · '),
            coverImage: images[0] || item.houseMainImage || '',
            isOffline: h.status && h.status !== 'approved',
            // 房东是否已查看
            isOwnerViewed: item.isOwnerViewed || false,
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
      console.error('加载意向列表失败:', e);
      this.setData({ loading: false });
    }
  },

  onHouseTap(e) {
    const { id } = e.currentTarget.dataset;
    if (!id) return;
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // 显示解锁弹窗
  async onShowUnlockModal() {
    if (!checkLogin()) {
      requireLogin(() => this.onShowUnlockModal());
      return;
    }
    // 免费模式：不弹付费解锁弹窗，引导进详情页免费查看联系方式
    if (!this.data.paymentEnabled) {
      wx.showToast({ title: '联系方式可免费查看，请点击房源进入详情页', icon: 'none' });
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

  onCloseUnlockModal() {
    this.setData({ showUnlockModal: false });
  },

  stopPropagation() {},

  onWechatPay() {
    this.setData({ showUnlockModal: false });
    wx.showToast({ title: '请在房源详情页联系Ta', icon: 'none' });
  },

  onUseUnlockCard() {
    this.setData({ showUnlockModal: false });
    wx.showToast({ title: '请在房源详情页联系Ta', icon: 'none' });
  },

  onBuyPackage() {
    this.setData({ showUnlockModal: false });
    wx.navigateTo({ url: '/pages/unlock/unlock' });
  },
});
