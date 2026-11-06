// pages/my-publish/my-publish.js
const { callCloudFunction, getErrorMessage } = require('../../utils/request-cloud');
const { formatHouseItem } = require('../../utils/format');

Page({
  data: {
    list: [],
    loading: true,
    // 操作弹窗
    showActionMenu: false,
    activeHouseId: null,
    activeHouseStatus: '',
    activeHouseTitle: '',
    // 登录状态
    notLogin: false,
    userInfo: null,
    openid: null,
  },

  onLoad() {
    this._firstShow = true;
    // 延迟800ms，确保 app 完全初始化完成，并追踪定时器ID
    this._loadTimer = setTimeout(() => {
      this.loadList();
    }, 800);
  },

  onShow() {
    // 跳过首次 onShow（onLoad 已加载）
    if (this._firstShow) {
      this._firstShow = false;
      return;
    }
    // 之后每次显示时都重新加载，确保数据最新，并追踪定时器ID
    this._showTimer = setTimeout(() => {
      this.loadList();
    }, 300);
  },

  onUnload() {
    // 清理所有未触发的定时器，防止内存泄漏
    if (this._loadTimer) {
      clearTimeout(this._loadTimer);
      this._loadTimer = null;
    }
    if (this._showTimer) {
      clearTimeout(this._showTimer);
      this._showTimer = null;
    }
  },

  async loadList() {
    this.setData({ loading: true });

    // 检查本地存储中的登录状态
    const auth = wx.getStorageSync('wx_auth');

    // 未登录：显示登录引导
    if (!auth || !auth.openid) {
      this.setData({ notLogin: true, loading: false, list: [] });
      return;
    }

    // 同步登录状态到 app.globalData
    const app = getApp();
    if (app && (!app.globalData.isLogin || app.globalData.openid !== auth.openid)) {
      app.globalData.openid = auth.openid;
      app.globalData.userInfo = auth.userInfo;
      app.globalData.isLogin = true;
    }

    this.setData({
      notLogin: false,
      openid: auth.openid,
      userInfo: auth.userInfo,
    });

    try {
      const result = await callCloudFunction('user', {
        action: 'getMyHouses',
        tab: 'all',
        page: 1,
        limit: 50,
      });

      if (result.code === 0) {
        const rawList = result.data?.list || [];

        const list = rawList.map(formatHouseItem);

        this.setData({
          list,
          loading: false,
        });
      } else {
        wx.showToast({ title: result.message || '加载失败', icon: 'none' });
        this.setData({ loading: false });
      }
    } catch (e) {
      console.error('加载我的发布列表失败:', e);
      wx.showToast({ title: getErrorMessage(e, '加载失败，请检查网络'), icon: 'none' });
      this.setData({ loading: false });
    }
  },

  // ===== tab 切换 =====
  // 已移除tab功能

  // ===== 点击房源卡片 =====
  onHouseTap(e) {
    const houseId = e.currentTarget.dataset.id;
    if (houseId) {
      wx.navigateTo({ url: `/pages/detail/detail?id=${houseId}` });
    }
  },

  // ===== 操作菜单 =====
  onMoreTap(e) {
    const { id, status, title } = e.currentTarget.dataset;
    this.setData({
      showActionMenu: true,
      activeHouseId: id,
      activeHouseStatus: status,
      activeHouseTitle: title || '该房源',
    });
  },

  onCloseActionMenu() {
    this.setData({ showActionMenu: false, activeHouseId: null });
  },

  stopProp() {},

  // ===== 下架房源 =====
  async onOffShelf() {
    const { activeHouseId, activeHouseTitle } = this.data;
    this.setData({ showActionMenu: false });

    wx.showModal({
      title: '下架确认',
      content: `确定要下架「${activeHouseTitle}」吗？下架后不会显示在搜索结果中。`,
      confirmText: '下架',
      confirmColor: '#FF4444',
      success: async (res) => {
        if (!res.confirm) return;
        wx.showLoading({ title: '处理中...' });
        try {
          const result = await callCloudFunction('user', {
            action: 'offShelfHouse',
            houseId: activeHouseId,
          });
          wx.hideLoading();
          if (result.code === 0) {
            wx.showToast({ title: '下架成功', icon: 'success' });
            this.loadList();
          } else {
            wx.showToast({ title: result.message || '下架失败', icon: 'none' });
          }
        } catch (err) {
          wx.hideLoading();
          wx.showToast({ title: getErrorMessage(err, '操作失败，请重试'), icon: 'none' });
        }
      },
    });
  },

  // ===== 删除房源（彻底删除，仅 pending/deleted/rejected 状态可用）=====
  async onDelete() {
    const { activeHouseId, activeHouseTitle } = this.data;
    this.setData({ showActionMenu: false });

    wx.showModal({
      title: '删除确认',
      content: `确定要彻底删除「${activeHouseTitle}」吗？删除后无法恢复！`,
      confirmText: '删除',
      confirmColor: '#FF4444',
      success: async (res) => {
        if (!res.confirm) return;
        wx.showLoading({ title: '删除中...' });
        try {
          const result = await callCloudFunction('house', {
            action: 'delete',
            houseId: activeHouseId,
          });
          wx.hideLoading();
          if (result.code === 0) {
            wx.showToast({ title: '删除成功', icon: 'success' });
            this.setData({ list: this.data.list.filter(item => item._id !== activeHouseId) });
          } else {
            wx.showToast({ title: result.message || '删除失败', icon: 'none' });
          }
        } catch (err) {
          wx.hideLoading();
          wx.showToast({ title: getErrorMessage(err, '操作失败，请重试'), icon: 'none' });
        }
      },
    });
  },

  // ===== 重新上架（rejected / deleted 状态可重发）=====
  async onRePublish() {
    const { activeHouseId, activeHouseTitle } = this.data;
    this.setData({ showActionMenu: false });

    wx.showModal({
      title: '重新上架',
      content: `确定要重新上架「${activeHouseTitle}」吗？上架后将重新展示给租客。`,
      confirmText: '上架',
      confirmColor: '#07c160',
      success: async (res) => {
        if (!res.confirm) return;
        wx.showLoading({ title: '处理中...' });
        try {
          const result = await callCloudFunction('user', {
            action: 'rePublishHouse',
            houseId: activeHouseId,
          });
          wx.hideLoading();
          if (result.code === 0) {
            wx.showToast({ title: result.message || '已重新上架', icon: 'none' });
            this.loadList();
          } else {
            wx.showToast({ title: result.message || '操作失败', icon: 'none' });
          }
        } catch (err) {
          wx.hideLoading();
          wx.showToast({ title: getErrorMessage(err, '操作失败，请重试'), icon: 'none' });
        }
      },
    });
  },

  // ===== 修改重发 =====
  onModify(e) {
    const item = e.currentTarget.dataset.item;
    const houseId = e.currentTarget.dataset.id;
    
    if (!item) {
      wx.showToast({ title: '房源信息获取失败', icon: 'none' });
      return;
    }
    
    wx.showModal({
      title: '修改重发',
      content: `确定要修改并重新发布「${item.title || '该房源'}」吗？`,
      confirmText: '修改重发',
      confirmColor: '#ff9500',
      success: async (res) => {
        if (!res.confirm) return;
        
        wx.showLoading({ title: '准备修改...' });
        
        try {
          // 先获取房源的完整信息
          const result = await callCloudFunction('house', {
            action: 'detail',
            id: houseId,
          });
          
          if (result.code === 0) {
            const houseDetail = result.data;
            
            // 将房源信息存储到本地，供发布页面使用
            wx.setStorageSync('modify_house_data', {
              ...houseDetail,
              isModify: true,
              originalId: houseId,
            });
            
            wx.hideLoading();
            
            // 先提示再跳转（switchTab 后当前页面卸载，Toast 可能不显示）
            wx.showToast({ 
              title: '已加载房源信息，请修改后重新发布', 
              icon: 'success',
              duration: 2000
            });
            
            // 跳转到发布页面
            wx.navigateTo({ url: '/pages/publish/publish' });
          } else {
            wx.hideLoading();
            wx.showToast({ title: result.message || '获取房源信息失败', icon: 'none' });
          }
        } catch (err) {
          wx.hideLoading();
          console.error('修改重发出错:', err);
          wx.showToast({ title: getErrorMessage(err, '操作失败，请重试'), icon: 'none' });
        }
      }
    });
  },

  // ===== 去发布 =====
  onPublish() {
    wx.navigateTo({ url: '/pages/publish/publish' });
  },

  // ===== 去登录 =====
  onGoLogin() {
    wx.navigateTo({ url: '/pages/login/login' });
  },
});

