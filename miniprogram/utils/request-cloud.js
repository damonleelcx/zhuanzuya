// utils/request-cloud.js - 微信云开发专用请求封装
// 替换原 request.js，移除对外部 REST API 的依赖

/**
 * 带超时与清除控制的 Promise 包装
 * 修复：正确清理 setTimeout，避免内存泄漏
 * 云函数已设置 config.json timeout:60s，此兜底设为 25s
 */
const withTimeout = (promise, ms = 25000) => {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`云函数调用超时（>${ms / 1000}s），可能是冷启动，请稍后重试`));
    }, ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timerId);
  });
};

// 这些业务码由调用方按 result.code 分别处理，因此 resolve 而不是 reject
// 402=解锁次数不足 409=重复操作/状态冲突 410=房源已下架
const RESOLVED_BUSINESS_CODES = [402, 409, 410];

/**
 * 调用云函数，统一错误处理
 * - code 0 及 RESOLVED_BUSINESS_CODES：resolve 完整结果，调用方须检查 result.code
 * - 其他非 0 业务码：reject 一个带 .code / .data 的 Error，message 为服务端提示
 * - 网络失败、超时：reject 原始错误（没有 .code）
 * @param {string} name 云函数名称
 * @param {object} data 请求数据
 * @param {object} options 可选配置 { loading, toast, timeout }
 * @returns {Promise<any>}
 */
const callCloudFunction = (name, data = {}, options = {}) => {
  const { loading = false, toast = true, timeout = 25000 } = options;
  
  return new Promise((resolve, reject) => {
    if (loading) {
      wx.showLoading({ title: '加载中', mask: true });
    }

    const callPromise = new Promise((res, rej) => {
      wx.cloud.callFunction({
        name,
        data,
        config: { timeout: 60000 }, // 对齐云函数 config.json 的 60s 超时
        success: (callRes) => {
          const { result } = callRes;
          
          // 统一返回格式 { code, message, data }
          if (result && (result.code === 0 || RESOLVED_BUSINESS_CODES.includes(result.code))) {
            res(result);
          } else {
            const error = new Error(result?.message || '请求失败');
            error.code = result?.code;
            error.data = result?.data;
            rej(error);
          }
        },
        fail: (err) => {
          rej(err);
        },
      });
    });

    withTimeout(callPromise, timeout)
      .then((result) => {
        if (loading) wx.hideLoading();
        resolve(result);
      })
      .catch((err) => {
        if (loading) wx.hideLoading();
        
        const errMsg = err.message || err.errMsg || '网络错误';
        console.error(`云函数 [${name}] 调用失败:`, errMsg);
        
        if (toast) {
          if (err.code !== undefined) {
            wx.showToast({ title: errMsg, icon: 'none', duration: 2000 });
          } else if (errMsg.includes('超时') || errMsg.includes('timeout')) {
            wx.showToast({ title: '加载较慢，请稍后重试', icon: 'none', duration: 2000 });
          } else {
            wx.showToast({ title: '网络错误，请重试', icon: 'none' });
          }
        }
        reject(err);
      });
  });
};

/**
 * 取 catch 中应展示的文案：业务错误用服务端提示，网络类错误用兜底文案
 * @param {Error} err callCloudFunction reject 的错误
 * @param {string} fallback 兜底文案
 * @returns {string}
 */
const getErrorMessage = (err, fallback) => {
  return err && err.code !== undefined && err.message ? err.message : fallback;
};

/**
 * 等待订单支付完成。是否已支付只以服务端的订单状态为准。
 * mock 模式由服务端直接确认；真实支付由回调或 queryOrder 主动查询入账。
 * @param {string} orderId 订单 _id
 * @param {string} outTradeNo 商户订单号
 * @param {boolean} isMock 服务端返回的 mock 标记
 * @param {number} attempts 查询次数
 * @returns {Promise<boolean>} 是否已确认支付
 */
const waitForOrderPaid = async (orderId, outTradeNo, isMock, attempts = 5) => {
  if (isMock) {
    try {
      await callCloudFunction('payment', { action: 'confirmPayment', orderId }, { toast: false });
    } catch (err) {
      console.warn('[confirmPayment] mock 确认失败:', err.message || err.errMsg);
    }
  }

  for (let i = 0; i < attempts; i++) {
    try {
      const result = await callCloudFunction('payment', {
        action: 'queryOrder',
        orderId,
        outTradeNo,
      }, { toast: false });
      const status = result.data && result.data.status;
      if (status === 'paid' || status === 'completed') return true;
    } catch (err) {
      console.warn('[queryOrder] 查询失败:', err.message || err.errMsg);
    }
    if (i < attempts - 1) {
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  return false;
};

/**
 * 上传文件到云存储
 * @param {string} filePath 本地文件路径
 * @param {string} cloudPath 云端存储路径
 * @param {object} options 可选配置 { loading, toast }
 * @returns {Promise<string>} 返回 fileID
 */
const uploadFile = (filePath, cloudPath, options = {}) => {
  const { loading = true, toast = true } = options;
  
  return new Promise((resolve, reject) => {
    if (loading) {
      wx.showLoading({ title: '上传中', mask: true });
    }

    wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success: (res) => {
        if (loading) wx.hideLoading();
        
        // 返回 fileID（用于后续访问）
        resolve(res.fileID);
      },
      fail: (err) => {
        if (loading) wx.hideLoading();
        
        console.error('文件上传失败:', err);
        if (toast) {
          wx.showToast({ title: '上传失败', icon: 'none' });
        }
        reject(err);
      },
    });
  });
};

/**
 * 下载云存储文件到本地
 * @param {string} fileID 云文件ID
 * @returns {Promise<string>} 返回临时文件路径
 */
const downloadFile = (fileID) => {
  return new Promise((resolve, reject) => {
    wx.cloud.downloadFile({
      fileID,
      success: (res) => {
        resolve(res.tempFilePath);
      },
      fail: (err) => {
        console.error('文件下载失败:', err);
        reject(err);
      },
    });
  });
};

/**
 * 获取数据库引用
 * @returns {DB.Database} 数据库实例
 */
const getDB = () => {
  const app = getApp();
  if (app && app.globalData.db) {
    return app.globalData.db;
  }
  console.warn('数据库未初始化，请确保 onLaunch 已执行');
  return wx.cloud.database();
};

/**
 * 获取当前用户 openid
 * @returns {string|null}
 */
const getOpenid = () => {
  const app = getApp();
  return app && app.globalData.openid;
};

/**
 * 检查用户是否已登录
 * @returns {boolean} 是否已登录
 */
const checkLogin = () => {
  try {
    const app = getApp();
    return !!(app && app.globalData && app.globalData.isLogin);
  } catch (err) {
    console.warn('checkLogin 错误:', err);
    return false;
  }
};

/**
 * 检查是否登录，未登录则弹窗并跳转登录页
 * @param {Function} callback 登录成功后的回调
 * @returns {boolean} 是否已登录
 */
const requireLogin = (callback) => {
  try {
    const app = getApp();
    if (app && app.globalData && app.globalData.isLogin) {
      callback && callback();
      return true;
    }
  } catch (err) {
    console.warn('requireLogin 错误:', err);
  }
  
  // 未登录，弹窗提示并跳转登录页
  wx.showModal({
    title: '需要登录',
    content: '该功能需要登录后才能使用',
    confirmText: '去登录',
    cancelText: '稍后',
    success: (res) => {
      if (res.confirm) {
        wx.navigateTo({ url: '/pages/login/login' });
      }
    },
  });
  return false;
};

// 业务相关快捷方法

/**
 * 获取房源列表（带筛选）
 * @param {object} filter 筛选条件
 * @returns {Promise<Array>}
 */
const getHouseList = async (filter = {}) => {
  const result = await callCloudFunction('house', {
    action: 'list',
    ...filter,
  });
  
  // 适配首页代码期望的格式
  // 云函数返回: {code: 0, message: "获取成功", data: {list: [], total: 0, page: 1, limit: 5, hasMore: false}}
  // 首页期望: {list: [], total: 0, page: 1, limit: 5, hasMore: false, message: "获取成功"}
  return {
    ...result.data, // 包含 list, total, page, limit, hasMore
    message: result.message // 保留消息字段，用于判断是否是优化查询
  };
};

/**
 * 获取房源详情
 * @param {string} houseId 房源ID
 * @returns {Promise<object>}
 */
const getHouseDetail = (houseId) => {
  return callCloudFunction('house', {
    action: 'detail',
    houseId,
  });
};

/**
 * 发布房源
 * @param {object} houseData 房源数据
 * @returns {Promise<object>}
 *
 * ⚠️ 安全说明：联系方式加密应在云函数（服务端）完成，不应在前端处理。
 * 前端代码可被反编译，任何客户端"加密"都无法提供真正的安全性。
 * 生产环境应在 house 云函数的 publish 动作中加密存储联系方式，
 * 解密在 unlock 云函数中完成，确保联系方式只有付费用户能获取。
 */

const publishHouse = (houseData) => {
  // 直接传明文给云函数，由云函数负责加密存储
  return callCloudFunction('house', {
    action: 'publish',
    ...houseData,
  });
};

/**
 * 更新房源
 * @param {string} houseId 房源ID
 * @param {object} updateData 更新数据
 * @returns {Promise<object>}
 */
const updateHouse = (houseId, updateData) => {
  return callCloudFunction('house', {
    action: 'update',
    houseId,
    ...updateData,
  });
};

/**
 * 删除房源
 * @param {string} houseId 房源ID
 * @returns {Promise<object>}
 */
const deleteHouse = (houseId) => {
  return callCloudFunction('house', {
    action: 'delete',
    houseId,
  });
};

/**
 * 收藏房源
 * @param {string} houseId 房源ID
 * @returns {Promise<object>}
 */
const addFavorite = (houseId) => {
  return callCloudFunction('favorite', {
    action: 'add',
    houseId,
  });
};

/**
 * 取消收藏
 * @param {string} houseId 房源ID
 * @returns {Promise<object>}
 */
const removeFavorite = (houseId) => {
  return callCloudFunction('favorite', {
    action: 'remove',
    houseId,
  });
};

/**
 * 表达意向
 * @param {string} houseId 房源ID
 * @param {string} note 意向备注
 * @returns {Promise<object>}
 */
const addInterest = (houseId, note = '') => {
  return callCloudFunction('interest', {
    action: 'add',
    houseId,
    note,
  });
};

/**
 * 解锁联系方式
 * @param {string} houseId 房源ID
 * @returns {Promise<object>} 包含联系方式的详细信息
 */
const unlockContact = (houseId) => {
  return callCloudFunction('unlock', {
    action: 'unlock',
    houseId,
  });
};

/**
 * 购买解锁次数
 * @param {string} packageId 套餐ID
 * @returns {Promise<object>} 支付结果
 */
const purchaseUnlock = (packageId) => {
  return callCloudFunction('payment', {
    action: 'purchase',
    packageId,
  });
};

/**
 * 获取用户统计数据
 * @returns {Promise<object>}
 */
const getUserStats = () => {
  return callCloudFunction('user', {
    action: 'getMyStats',
  });
};

/**
 * 获取我的发布列表
 * @param {number} page 页码
 * @param {number} limit 每页条数
 * @returns {Promise<Array>}
 */
const getMyPublish = (page = 1, limit = 10) => {
  return callCloudFunction('user', {
    action: 'getMyHouses',
    tab: 'all',
    page,
    limit,
  });
};

/**
 * 获取我的收藏列表
 * @param {number} page 页码
 * @param {number} limit 每页条数
 * @returns {Promise<Array>}
 */
const getMyFavorite = (page = 1, limit = 10) => {
  return callCloudFunction('favorite', {
    action: 'list',
    page,
    limit,
  });
};

/**
 * 获取我的意向列表
 * @param {number} page 页码
 * @param {number} limit 每页条数
 * @returns {Promise<Array>}
 */
const getMyInterest = (page = 1, limit = 10) => {
  return callCloudFunction('interest', {
    action: 'myList',
    page,
    limit,
  });
};

/**
 * 获取意向列表（转租者查看谁感兴趣）
 * @param {string} houseId 房源ID
 * @param {number} page 页码
 * @param {number} limit 每页条数
 * @returns {Promise<Array>}
 */
const getIntentionList = (houseId, page = 1, limit = 10) => {
  return callCloudFunction('interest', {
    action: 'houseIntentions',
    houseId,
    page,
    limit,
  });
};

/**
 * 批量将 cloud:// fileID 转换为可访问的临时 http URL
 * 小程序 <image> 标签可直接使用 cloud:// fileID，但某些场景下需要 http URL
 * 本函数专门解决图片不显示的问题：如果 fileID 已是 http 直接返回，否则批量转换
 * @param {string[]} fileIDs  fileID 数组（可以混入 http URL）
 * @returns {Promise<string[]>} 对应的可用 URL 数组
 */
const resolveCloudImages = async (fileIDs) => {
  if (!fileIDs || fileIDs.length === 0) return [];

  // 分类：哪些需要转换，哪些直接用
  const needConvert = [];
  const resultMap = {}; // fileID → url

  fileIDs.forEach(id => {
    if (!id) {
      resultMap[id] = '';
    } else if (id.startsWith('cloud://')) {
      needConvert.push(id);
    } else {
      resultMap[id] = id; // http/https 或本地路径，直接用
    }
  });

  if (needConvert.length > 0) {
    try {
      const res = await wx.cloud.getTempFileURL({ fileList: needConvert });
      (res.fileList || []).forEach(item => {
        resultMap[item.fileID] = item.tempFileURL || item.fileID;
      });
    } catch (e) {
      console.warn('云存储图片转换失败，降级使用 fileID:', e);
      needConvert.forEach(id => { resultMap[id] = id; });
    }
  }

  return fileIDs.map(id => resultMap[id] || '');
};

module.exports = {
  // 基础方法
  callCloudFunction,
  getErrorMessage,
  waitForOrderPaid,
  uploadFile,
  downloadFile,
  getDB,
  getOpenid,
  checkLogin,
  requireLogin,
  
  // 业务方法
  getHouseList,
  getHouseDetail,
  publishHouse,
  updateHouse,
  deleteHouse,
  
  addFavorite,
  removeFavorite,
  addInterest,
  unlockContact,
  purchaseUnlock,
  
  getUserStats,
  getMyPublish,
  getMyFavorite,
  getMyInterest,
  getIntentionList,
  resolveCloudImages,
};