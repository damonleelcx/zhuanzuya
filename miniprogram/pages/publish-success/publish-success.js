Page({
  data: {},

  onGoHome() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  onGoMyPublish() {
    wx.navigateTo({ url: '/pages/my-publish/my-publish' });
  },
});
