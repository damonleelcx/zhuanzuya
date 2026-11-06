# 快转租 - 微信小程序

> 一个专注个人转租者与求租者信息撮合的微信小程序

## 项目结构

```
miniprogram/
├── app.js                          # 应用入口、全局状态管理
├── app.json                        # 全局配置（页面路由、tabBar）
├── app.wxss                        # 全局样式（CSS变量、公共组件）
├── project.config.json             # 微信开发者工具配置
├── sitemap.json                    # 微信搜索索引配置
│
├── pages/
│   ├── index/                      # P1 主页 - 找房源列表（tabBar）
│   ├── detail/                     # 房源详情页
│   ├── publish/                    # P2 发布房源（tabBar中央按钮）
│   ├── mine/                       # P3 我的（tabBar）
│   ├── login/                      # 微信一键登录页
│   ├── intention/                  # 意向列表（转租者视角）
│   ├── unlock/                     # 购买解锁次数/支付页
│   ├── my-publish/                 # 我的发布列表
│   ├── my-favorite/                # 我的收藏列表
│   ├── my-interest/                # 我的意向（求租者视角）
│   ├── browse-history/             # 浏览记录
│   ├── agreement/                  # 用户协议
│   └── privacy/                    # 隐私政策
│
├── utils/
│   ├── request.js                  # 统一网络请求封装（带Token刷新）
│   ├── auth.js                     # 微信登录、Token管理
│   ├── payment.js                  # 支付模块（iOS/Android分流）
│   └── format.js                   # 数据格式化工具
│
├── assets/
│   └── icons/                      # 图标资源（需自行准备）
│
└── cloudfunctions/
    └── login/                      # 登录云函数（仅示例）
```

## 核心功能

### 求租者流程
1. 浏览主页房源列表，支持关键字搜索
2. 按**位置/户型/价格/剩余租期**四维筛选
3. 进入详情页需微信一键登录
4. 详情页可**收藏**或**点击感兴趣**（触发隐私授权提示）

### 转租者流程
1. 点击中央"+"按钮进入发布页
2. 上传3-6张图片，填写必填信息（位置/户型/价格/剩余租期/联系方式）
3. 联系方式加密存储，仅付费解锁后可见
4. "我的"页面查看**对我感兴趣**通知，付费解锁获取联系方式

### 支付模块（重要）
```
iOS:   wx.requestSubscribeMessage → 微信虚拟支付插件 → Apple IAP
Android: wx.requestPayment → 微信支付（服务端下单 → 客户端唤起）
```

## 上线前必要配置

### 1. 微信开发者后台配置
- [ ] 填写小程序 AppID（修改 `project.config.json` 中的 `appid`）
- [ ] 配置**服务器域名白名单**（request/uploadFile/downloadFile 域名）
- [ ] 申请并配置**微信支付商户号**（Android端）
- [ ] 申请**微信虚拟支付插件**（iOS端，需单独申请）
- [ ] 配置**订阅消息模板**（填写 `detail.js` 中的 `tmplIds`）

### 2. 修改 API 基础地址
```javascript
// utils/request.js 第一行
const BASE_URL = 'https://api.你的域名.com/v1';
```

### 3. 后端接口要求
| 接口 | 说明 |
|------|------|
| POST /auth/wechat-login | 微信登录换token |
| GET /houses | 房源列表（支持多条件筛选） |
| POST /houses | 发布房源 |
| GET /houses/:id | 房源详情 |
| POST /houses/:id/interest | 表达意向 |
| POST /houses/:id/favorite | 收藏 |
| DELETE /houses/:id/favorite | 取消收藏 |
| POST /intention/unlock | 解锁意向（消耗余额） |
| POST /payment/create-order | 创建支付订单 |
| POST /payment/verify | 验证支付结果 |
| POST /payment/ios-token | 获取IAP token |
| POST /payment/ios-verify | 验证IAP收据 |
| GET /user/stats | 用户数据统计 |
| GET /user/balance | 解锁余额 |

### 4. 所需图标资源（assets/icons/）
- home.png / home-active.png
- publish.png / publish-active.png
- mine.png / mine-active.png
- search.png, close.png, arrow-down.png, arrow-right.png
- heart.png, heart-filled.png, location.png, lock.png, unlock.png
- service.png, agreement.png, privacy.png, shield.png, menu.png
- default-avatar.png, logo.png
- empty-house.png, empty-intention.png

## 性能要点

- 主包大小目标：< 1.5MB（当前结构可控）
- 首屏使用**骨架屏**，避免白屏感知
- 图片使用 `lazy-load` 属性，降低首屏请求压力
- `setData` 只传差量数据，列表使用分页加载
- 地图功能和大资源可考虑移入**分包**

## 合规事项

1. **iOS支付**：必须使用微信虚拟支付插件，不得尝试绕过苹果IAP
2. **用户联系方式**：数据库加密存储，仅解锁时解密，符合PIPL要求
3. **隐私授权**：获取位置前必须有明确说明，已在 `app.json` 中配置
4. **内容安全**：上线前接入 `msgSecCheck` 和 `imgSecCheck` API（PRD F-09要求）
5. **冷启动工具**：后台管理端（F-08, F-09）需单独开发管理平台

---

*开发框架：微信小程序原生（WXML/WXSS/JS）*  
*基础库：>= 3.3.4*
