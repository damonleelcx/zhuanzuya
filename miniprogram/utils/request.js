// utils/request.js - 统一网络请求封装（REST API 版本）
// ⚠️ 注意：此文件为 REST API 版本，如需使用云开发，请改用 request-cloud.js
const BASE_URL = 'https://api.kuaizhongzu.com/v1';  // 替换为实际域名

let isRefreshing = false;
let pendingRequests = [];

const request = (options) => {
  return new Promise((resolve, reject) => {
    const token = wx.getStorageSync('access_token');

    wx.request({
      url: `${BASE_URL}${options.url}`,
      method: options.method || 'GET',
      data: options.data || {},
      header: {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : '',
        ...options.header,
      },
      timeout: 15000,
      success: (res) => {
        if (res.statusCode === 401) {
          // Token过期，尝试刷新
          if (!isRefreshing) {
            isRefreshing = true;
            refreshToken()
              .then((newToken) => {
                isRefreshing = false;
                // 重试所有待发请求
                pendingRequests.forEach((cb) => cb(newToken));
                pendingRequests = [];
                // 重试当前请求
                return request(options);
              })
              .then(resolve)
              .catch((err) => {
                isRefreshing = false;
                pendingRequests = [];
                // 登录过期，静默重新登录
                const app = getApp();
                if (app && app.silentLogin) {
                  app.silentLogin().then(() => {
                    if (app.globalData.isLogin) {
                      request(options).then(resolve).catch(reject);
                    } else {
                      reject(err);
                    }
                  });
                } else {
                  reject(err);
                }
              });
          } else {
            // 等待token刷新
            pendingRequests.push(() => {
              request(options).then(resolve).catch(reject);
            });
          }
          return;
        }

        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
        } else {
          const errMsg = (res.data && res.data.message) ? res.data.message : '请求失败';
          wx.showToast({ title: errMsg, icon: 'none' });
          reject({ code: res.statusCode, message: errMsg });
        }
      },
      fail: (err) => {
        wx.showToast({ title: '网络连接失败，请检查网络', icon: 'none' });
        reject({ code: -1, message: '网络错误', detail: err });
      },
    });
  });
};

// 刷新Token
const refreshToken = () => {
  return new Promise((resolve, reject) => {
    const refreshTokenStr = wx.getStorageSync('refresh_token');
    if (!refreshTokenStr) {
      reject(new Error('no refresh token'));
      return;
    }
    wx.request({
      url: `${BASE_URL}/auth/refresh`,
      method: 'POST',
      data: { refresh_token: refreshTokenStr },
      success: (res) => {
        if (res.statusCode === 200) {
          wx.setStorageSync('access_token', res.data.access_token);
          resolve(res.data.access_token);
        } else {
          wx.removeStorageSync('access_token');
          wx.removeStorageSync('refresh_token');
          reject(new Error('refresh failed'));
        }
      },
      fail: reject,
    });
  });
};

// 上传文件
const uploadFile = (filePath, cloudPath) => {
  return new Promise((resolve, reject) => {
    const token = wx.getStorageSync('access_token');
    wx.uploadFile({
      url: `${BASE_URL}/upload`,
      filePath,
      name: 'file',
      formData: { cloud_path: cloudPath },
      header: { 'Authorization': token ? `Bearer ${token}` : '' },
      success: (res) => {
        try {
          const data = JSON.parse(res.data);
          resolve(data);
        } catch (e) {
          reject(e);
        }
      },
      fail: reject,
    });
  });
};

module.exports = { request, uploadFile };
