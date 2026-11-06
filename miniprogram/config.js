// config.js - 小程序配置文件
// 请根据你的实际情况修改以下配置

module.exports = {
  // 微信云开发环境配置
  cloud: {
    // 环境ID，请在微信开发者工具中获取
    env: 'cloud1-9ghkwfwh09869e9d', // ✅ 已配置
    
    // 是否启用云开发
    enabled: true,
    
    // 云函数超时时间（毫秒）— 留足冷启动余量
    timeout: 15000,
  },
  
  // 小程序配置
  app: {
    // 小程序名称
    name: '转租鸭',
    
    // 版本号
    version: '1.0.0',
    
    // 调试模式（生产环境必须设为 false）
    debug: false,
  },
  
  // API配置
  api: {
    // 模拟数据模式（当云开发不可用时启用）
    // ⚠️ 生产环境必须设为 false
    mockMode: false,
    
    // 分页大小
    pageSize: 10,
    
    // 请求超时时间（毫秒）
    timeout: 10000,
  },
  
  // 功能开关
  features: {
    // 是否启用GPS定位
    gpsLocation: true,
    
    // 是否启用支付功能
    // ⚠️ 审核期间隐藏全部付费功能，以免费小程序形态提审
    // 接入真实微信支付并通过审核后，再改回 true
    payment: false,

    // 支付模式：'mock'=模拟支付（开发测试用），'real'=真实微信支付（生产环境）
    // payment 为 false 时此配置不生效
    paymentMode: 'mock',
    
    // 是否启用订阅消息
    subscriptionMessage: true,
    
    // 是否启用管理员功能
    admin: true,
  },
  
  // 管理员配置
  admin: {
    // 管理员OpenID列表
    openids: [
      // '请替换为实际OpenID',
    ],
    
    // 管理员房源标签
    houseTags: ['官方代发'],
    
    // 管理员房源默认设施
    houseFacilities: ['独立卫浴', '配套家电', '拎包入住', '近地铁', '电梯房'],
  },
};