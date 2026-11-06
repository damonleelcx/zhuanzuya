# 转租鸭管理后台 API 接口文档

> 本文档供 Web 管理后台（方案三）开发参考。所有接口通过微信云开发云函数 `house` 调用。

## 认证机制

### 小程序端（当前）
- `wx.cloud.callFunction` 自动携带 openid
- 云函数 `verifyAdmin(openid, adminPassword)` 双重验证：
  1. 查询 `admins` 集合（`openid + status:'active'`）
  2. 降级到环境变量 `ADMIN_PASSWORD` 密码比对

### Web 端（方案三预留）
- 通过微信云开发 HTTP API 调用云函数
- 需要一个中间层（云函数 `webAdmin`）做 Web 端鉴权
- Web 端用户名/密码登录 → 获取 token → 后续请求携带 token
- `webAdmin` 云函数验证 token 后，内部调用 `house` 云函数

### 管理员管理
- 添加管理员：在 `admins` 集合添加 `{ openid, status: 'active', name: '张三' }`
- 移除管理员：将 `status` 改为 `'inactive'` 或删除记录
- 环境变量兜底：`ADMIN_PASSWORD`（开发阶段使用）

---

## 统一响应格式

```json
{
  "code": 0,
  "message": "操作成功",
  "data": { ... }
}
```

| code | 含义 |
|------|------|
| 0 | 成功 |
| 400 | 参数错误 |
| 403 | 认证失败 |
| -1 | 服务器错误 |

---

## API 列表

### 1. adminList — 分页查询房源列表

**请求参数：**
```json
{
  "action": "adminList",
  "adminPassword": "xxx",
  "page": 1,
  "limit": 20,
  "status": "pending",
  "isOfficial": true,
  "city": "上海",
  "keyword": "南京东路",
  "startDate": "2026-01-01",
  "endDate": "2026-12-31"
}
```

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| page | number | 否 | 页码，默认 1 |
| limit | number | 否 | 每页数量，默认 20 |
| status | string | 否 | pending/approved/rejected/deleted |
| isOfficial | boolean | 否 | 是否官方房源 |
| city | string | 否 | 城市名（精确匹配） |
| keyword | string | 否 | 搜索标题（正则匹配） |
| startDate | string | 否 | 起始日期 |
| endDate | string | 否 | 截止日期 |

**响应：**
```json
{
  "code": 0,
  "message": "获取成功",
  "data": {
    "list": [ { ...house } ],
    "total": 100,
    "page": 1,
    "limit": 20,
    "hasMore": true
  }
}
```

---

### 2. adminStats — 仪表盘统计

**请求参数：**
```json
{
  "action": "adminStats",
  "adminPassword": "xxx"
}
```

**响应：**
```json
{
  "code": 0,
  "message": "获取成功",
  "data": {
    "total": 150,
    "byStatus": {
      "pending": 5,
      "approved": 130,
      "rejected": 10,
      "deleted": 5
    },
    "byMark": {
      "official": 20,
      "featured": 8,
      "top": 3
    }
  }
}
```

---

### 3. adminUpdate — 更新单条房源

**请求参数：**
```json
{
  "action": "adminUpdate",
  "adminPassword": "xxx",
  "houseId": "记录ID",
  "status": "approved",
  "isOfficial": true,
  "isFeatured": false,
  "isTop": true,
  "rejectReason": "房源信息不完整"
}
```

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| houseId | string | 是 | 房源记录 _id |
| status | string | 否 | pending/approved/rejected/deleted |
| isOfficial | boolean | 否 | 官方标记 |
| isFeatured | boolean | 否 | 精选标记 |
| isTop | boolean | 否 | 置顶标记 |
| rejectReason | string | 否 | 拒绝/下架原因 |

**响应：**
```json
{
  "code": 0,
  "message": "操作成功",
  "data": { ...updatedHouse }
}
```

---

### 4. create — 创建房源

**请求参数：**
```json
{
  "action": "create",
  "adminPassword": "xxx",
  "title": "房源标题",
  "description": "房源描述",
  "city": "上海",
  "district": "黄浦区",
  "address": "南京东路100号",
  "roomType": "1室1厅",
  "area": 80,
  "monthlyRent": 6800,
  "remainingDays": 30,
  "houseImages": ["url1", "url2"],
  "contactPhone": "13800138000",
  "contactWechat": "wechat_id",
  "contactName": "张经理",
  "tags": ["官方房源"],
  "facilities": ["空调", "WiFi"],
  "isOfficial": true,
  "status": "approved"
}
```

**响应：**
```json
{
  "code": 0,
  "message": "创建成功",
  "data": { "_id": "新记录ID", ... }
}
```

---

### 5. getHousesWithoutImages — 查询无图片房源

**请求参数：**
```json
{
  "action": "getHousesWithoutImages",
  "adminPassword": "xxx",
  "limit": 1000
}
```

**响应：**
```json
{
  "code": 0,
  "data": {
    "houses": [ { ...house } ],
    "total": 15
  }
}
```

---

### 6. deleteHousesWithoutImages — 批量删除无图片房源

**请求参数：**
```json
{
  "action": "deleteHousesWithoutImages",
  "adminPassword": "xxx"
}
```

**响应：**
```json
{
  "code": 0,
  "data": { "deletedCount": 15 }
}
```

---

### 7. deleteByKeyword — 按关键词批量删除

**请求参数：**
```json
{
  "action": "deleteByKeyword",
  "adminPassword": "xxx",
  "keyword": "赤湾"
}
```

**响应：**
```json
{
  "code": 0,
  "message": "删除了 8 条包含"赤湾"的房源",
  "data": { "deletedCount": 8 }
}
```

---

### 8. deleteAllHouses — 清空所有房源（危险）

**请求参数：**
```json
{
  "action": "deleteAllHouses",
  "adminPassword": "xxx"
}
```

**响应：**
```json
{
  "code": 0,
  "message": "已清空 150 条房源",
  "data": { "deletedCount": 150 }
}
```

---

### 9. backfillSubway — 批量回填地铁信息

**请求参数：**
```json
{
  "action": "backfillSubway",
  "batch": 20
}
```

**响应：**
```json
{
  "code": 0,
  "data": {
    "processed": 20,
    "success": 18,
    "failed": 2,
    "remaining": 35,
    "message": "已处理20套，剩余35套，请再次调用继续"
  }
}
```

---

## 方案三 Web 管理后台架构建议

```
浏览器 (Vue/React)
    ↓ HTTPS
云函数 webAdmin (鉴权 + 代理)
    ↓ wx.cloud.callFunction
云函数 house (现有 API)
    ↓
云开发数据库
```

### webAdmin 云函数示例结构

```javascript
// cloudfunctions/webAdmin/index.js
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event, context) => {
  const { action, data, webToken } = event;

  // 1. 验证 Web 端 token
  const isValid = await verifyWebToken(webToken);
  if (!isValid) return { code: 403, message: '未授权' };

  // 2. 转发到 house 云函数
  const result = await cloud.callFunction({
    name: 'house',
    data: { action, ...data },
  });

  return result.result;
};
```

### Web 端调用示例

```javascript
// Web 前端
const response = await fetch('https://api.weixin.qq.com/cloudb/...', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    action: 'adminList',
    data: { page: 1, limit: 20 },
    webToken: localStorage.getItem('adminToken'),
  }),
});
const result = await response.json();
```
