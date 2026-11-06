// utils/admin-config.js - 管理员配置工具
// ⚠️ 注意：管理员身份验证已迁移到云函数 verifyAdmin（基于 admins 数据库集合）
// 本文件仅用于前端 UI 展示判断（如发布页的管理员标识），不用于权限控制

// 管理员微信OpenID列表（仅用于前端 UI 展示判断，权限验证在云函数侧）
// ⚠️ 请替换为真实的管理员 OpenID，前端判断仅用于 UX 优化，不可作为权限依据
const ADMIN_OPENIDS = [
  // 请在此添加真实的管理员 OpenID
  // 可通过云函数 login 或开发者工具日志获取
];

// 检查当前用户是否为管理员
function isAdminUser() {
  try {
    const app = getApp();
    if (!app || !app.globalData) {
      return false;
    }
    // 修复：openid 在 globalData.openid，不在 userInfo.openid
    const openid = app.globalData.openid || (app.globalData.userInfo && app.globalData.userInfo.openid);
    if (!openid) {
      return false;
    }
    
    // 检查是否是管理员
    return ADMIN_OPENIDS.includes(openid);
  } catch (error) {
    console.error('检查管理员状态失败:', error);
    return false;
  }
}

// 获取当前用户的OpenID（用于添加到管理员列表）
function getCurrentUserOpenId() {
  try {
    const app = getApp();
    if (!app || !app.globalData) return null;
    return app.globalData.openid || (app.globalData.userInfo && app.globalData.userInfo.openid) || null;
  } catch (error) {
    console.error('获取用户OpenID失败:', error);
    return null;
  }
}

// 管理员发布房源时的特殊标签
function getAdminHouseTags() {
  return ['官方代发', '平台认证', '优质房源'];
}

// 管理员发布房源时的默认设施
function getAdminHouseFacilities() {
  return ['独立卫浴', '配套家电', '拎包入住', '近地铁', 'WiFi', '空调', '洗衣机', '热水器'];
}

// 管理员房源的特殊描述前缀
function getAdminHouseDescriptionPrefix() {
  return '【官方代发】';
}

module.exports = {
  isAdminUser,
  getCurrentUserOpenId,
  getAdminHouseTags,
  getAdminHouseFacilities,
  getAdminHouseDescriptionPrefix,
};