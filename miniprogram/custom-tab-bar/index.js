// custom-tab-bar/index.js - 自定义底部导航栏 + 发布弹出菜单
const { checkLogin, requireLogin } = require('../utils/auth');

Component({
  data: {
    active: 0,            // 0: 找房源, 1: 我的
    showSheet: false,     // 是否渲染弹出菜单
    sheetAnim: false,     // 控制滑入/滑出动画
  },

  methods: {
    // 点击 tab 项
    onTabTap(e) {
      const { tab } = e.currentTarget.dataset;

      if (tab === 'publish') {
        this._showSheet();
        return;
      }

      const idx = tab === 'home' ? 0 : 1;
      if (this.data.active === idx) return;

      this.setData({ active: idx });
      const url = idx === 0 ? '/pages/index/index' : '/pages/mine/mine';
      wx.switchTab({ url });
    },

    // ===== 弹出菜单 =====
    _showSheet() {
      this.setData({ showSheet: true });
      // 下一帧触发动画，确保 DOM 已渲染
      setTimeout(() => {
        this.setData({ sheetAnim: true });
      }, 20);
    },

    _hideSheet() {
      this.setData({ sheetAnim: false });
      // 等动画结束后移除 DOM
      setTimeout(() => {
        this.setData({ showSheet: false });
      }, 280);
    },

    onMaskTap() {
      this._hideSheet();
    },

    stopPropagation() {},

    // 新建发布
    onNewPublish() {
      this._hideSheet();
      if (!checkLogin()) {
        requireLogin(() => {
          wx.navigateTo({ url: '/pages/publish/publish' });
        });
        return;
      }
      wx.navigateTo({ url: '/pages/publish/publish' });
    },

    // 让转租鸭帮忙转租
    onDuckPublish() {
      this._hideSheet();
      wx.navigateTo({ url: '/pages/agent/agent?surface=lister' });
    },

    // 管理发布
    onManagePublish() {
      this._hideSheet();
      if (!checkLogin()) {
        requireLogin(() => {
          wx.navigateTo({ url: '/pages/my-publish/my-publish' });
        });
        return;
      }
      wx.navigateTo({ url: '/pages/my-publish/my-publish' });
    },

    // 取消
    onCancel() {
      this._hideSheet();
    },
  },
});
