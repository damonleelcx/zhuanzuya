// pages/my-unlocked/my-unlocked.js - 我已解锁（求租者视角：直接联系过的房源及联系方式）
const { callCloudFunction, resolveCloudImages } = require('../../utils/request-cloud');
const { formatPrice, formatRoomType, formatRelativeTime } = require('../../utils/format');
const { checkLogin } = require('../../utils/auth');

Page({
  data: {
    list: [],
    loading: true,
    hasMore: false,
    page: 1,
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
      const result = await callCloudFunction('unlock', {
        action: 'myUnlockList',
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
            unlockTime: item.createdAt,
            timeText: formatRelativeTime(item.createdAt),
            title: h.title || item.houseTitle || '房源',
            priceText: formatPrice(h.monthlyRent || item.houseMonthlyRent || 0),
            roomTypeText: formatRoomType(h.roomType || ''),
            cityText: [h.city || item.houseCity, h.district].filter(Boolean).join(' · '),
            coverImage: images[0] || item.houseMainImage || '',
            isOffline: h.status && h.status !== 'approved',
            // 联系方式（明文）
            contactPhone: item.contactPhone || '',
            contactWechat: item.contactWechat || '',
            contactName: item.contactName || '',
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
      console.error('加载解锁列表失败:', e);
      this.setData({ loading: false });
    }
  },

  // 跳转到房源详情
  onHouseTap(e) {
    const { id } = e.currentTarget.dataset;
    if (!id) return;
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // 复制联系方式
  onCopyTap(e) {
    const { text } = e.currentTarget.dataset;
    if (!text) return;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '已复制', icon: 'none' }),
    });
  },
});
