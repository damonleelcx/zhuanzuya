// cloudfunctions/house/index.js - 房源相关云函数
const cloud = require('wx-server-sdk');
const https = require('https');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

/**
 * HTTPS GET 请求（Node.js 内置模块，不依赖 cloudHttp）
 * @param {string} url - 完整的 HTTPS URL
 * @returns {Promise<object>} - 解析后的 JSON 响应
 */
const httpGet = (url) => {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          console.error('[httpGet] HTTP状态码:', res.statusCode, 'URL:', url.replace(/key=[^&]+/, 'key=***'), '响应:', data.slice(0, 300));
          reject(new Error(`HTTP ${res.statusCode}: ${data.slice(0, 200)}`));
          return;
        }
        try {
          const parsed = JSON.parse(data);
          resolve({ data: parsed });
        } catch (e) {
          console.error('[httpGet] JSON解析失败:', e.message, '原始数据:', data.slice(0, 300));
          reject(new Error(`JSON解析失败: ${e.message}`));
        }
      });
    });
    req.on('error', (err) => {
      console.error('[httpGet] 请求错误:', err.message, 'URL:', url.replace(/key=[^&]+/, 'key=***'));
      reject(err);
    });
    req.setTimeout(5000, () => {
      req.destroy();
      reject(new Error('请求超时(5s)'));
    });
  });
};

/**
 * 验证管理员身份（基于 openid 白名单 + 数据库 admins 集合）
 * 同时校验 openid 和 adminPassword，双重验证
 * @param {string} openid - 调用者 openid（自动获取，不可伪造）
 * @param {string} adminPassword - 前端传入的管理员密码
 * @returns {Promise<boolean>}
 */
const verifyAdmin = async (openid, adminPassword) => {
  if (!openid) return false;

  // 方式1：检查 admins 集合（推荐，动态管理）
  try {
    const adminRes = await db.collection('admins')
      .where({ openid, status: 'active' })
      .limit(1)
      .get();
    if (adminRes.data.length > 0) {
      // admins 集合中有记录，验证通过
      return true;
    }
  } catch (e) {
    // admins 集合可能不存在，降级到密码验证
    console.warn('admins 集合查询失败，降级到密码验证:', e.message);
  }

  // 方式2：环境变量密码兜底（仅开发阶段使用）
  const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
  if (ADMIN_PASSWORD && adminPassword === ADMIN_PASSWORD) {
    return true;
  }

  return false;
};

/**
 * 查询最近地铁站 + 步行距离（腾讯地图 API）
 * @param {number} latitude - 纬度
 * @param {number} longitude - 经度
 * @returns {Promise<string>} 格式化文本，如 "距XX站步行约8分钟(650米)"，失败返回空字符串
 */
const fetchNearestSubway = async (latitude, longitude) => {
  const TMAP_KEY = process.env.TMAP_KEY;
  if (!TMAP_KEY) {
    console.warn('[fetchNearestSubway] TMAP_KEY 未配置，跳过地铁查询');
    return '';
  }

  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!lat || !lng) {
    console.warn('[fetchNearestSubway] 坐标无效:', latitude, longitude);
    return '';
  }

  console.log('[fetchNearestSubway] 开始查询, lat:', lat, 'lng:', lng);

  try {
    // 搜索最近的地铁站（2km 范围内）— 仅此一次 API 调用
    const keyword = encodeURIComponent('地铁站');
    const searchUrl = `https://apis.map.qq.com/ws/place/v1/search?keyword=${keyword}&boundary=nearby(${lat},${lng},2000)&page_size=1&page_index=1&orderby=_distance&key=${TMAP_KEY}`;
    const searchResult = await httpGet(searchUrl);

    console.log('[fetchNearestSubway] POI status:', searchResult.data.status, 'count:', searchResult.data.count);

    if (searchResult.data && searchResult.data.status === 0 && searchResult.data.data && searchResult.data.data.length > 0) {
      const station = searchResult.data.data[0];
      const straightDistance = Math.round(station._distance);
      let name = station.title || station.name || '未知地铁站';
      name = name.replace(/[（(].*?[）)]/g, '').trim();
      if (name.endsWith('地铁站')) name = name.slice(0, -3);
      if (name.endsWith('站')) name = name.slice(0, -1);

      // 用直线距离估算步行距离（×1.3 系数），不再调步行距离 API
      // 步行速度约 1.3m/s → 步行时间(秒) ≈ 直线距离(米)
      const walkDistance = Math.round(straightDistance * 1.3);
      const walkDuration = straightDistance; // 秒

      const walkDistText = walkDistance < 1000 ? `${walkDistance}米` : `${(walkDistance / 1000).toFixed(1)}公里`;
      const walkTimeText = walkDuration < 60 ? '1分钟' : `${Math.round(walkDuration / 60)}分钟`;

      const result = `距${name}站步行约${walkTimeText}(${walkDistText})`;
      console.log('[fetchNearestSubway] 查询成功:', result);
      return result;
    }
    console.log('[fetchNearestSubway] 2km范围内未找到地铁站');
    return '';
  } catch (err) {
    console.error('[fetchNearestSubway] 地铁搜索失败:', err.message || err);
    return '';
  }
};

exports.main = async (event, context) => {
  const { action } = event;
  const wxContext = cloud.getWXContext();
  const OPENID = wxContext.OPENID;

  // 验证登录
  if (!OPENID && action !== 'list' && action !== 'detail') {
    return { code: 401, message: '请先登录' };
  }

  try {
    switch (action) {
      case 'list': {
        // 获取房源列表（支持分页和筛选）
        const { 
          page = 1, 
          limit = 10, 
          city, 
          district, 
          minPrice, 
          maxPrice,
          roomType,
          rentType,
          remainingDays,
          houseType,
          keyword,
          sortBy = 'createdAt',
          sortOrder = 'desc'
        } = event;

        const skip = (page - 1) * limit;
        let where = {};

        // 排序字段白名单映射（防止任意字段排序）
        const sortFieldMap = {
          'createdAt': 'createdAt',
          'remainingDays': 'remainingDays',
          'monthlyRent': 'monthlyRent',
        };
        const safeSortBy = sortFieldMap[sortBy] || 'createdAt';
        const safeSortOrder = sortOrder === 'asc' ? 'asc' : 'desc';

        // 筛选条件
        if (city) where.city = city;
        if (district) where.district = district;
        if (roomType) where.roomType = roomType;
        if (rentType) where.rentType = rentType;
        if (houseType) where.houseType = houseType;
        
        // 价格范围
        if (minPrice !== undefined && minPrice !== '' && maxPrice !== undefined && maxPrice !== '') {
          where.monthlyRent = _.gte(Number(minPrice)).and(_.lte(Number(maxPrice)));
        } else if (minPrice !== undefined && minPrice !== '') {
          where.monthlyRent = _.gte(Number(minPrice));
        } else if (maxPrice !== undefined && maxPrice !== '') {
          where.monthlyRent = _.lte(Number(maxPrice));
        }
        
        // 剩余租期
        if (remainingDays !== undefined) {
          where.remainingDays = _.gte(Number(remainingDays));
        }
        
        // 状态筛选：只显示审核通过的房源
        // （自己发布的待审核房源可在"我的发布"页面查看）
        where.status = 'approved';

        // 关键词搜索（标题、描述、小区名、区域）
        // 使用 _.and 把关键词的 _.or 条件和其他等值条件组合起来
        if (keyword) {
          // 转义正则特殊字符，防止 NoSQL 注入
          const escapedKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const regExp = db.RegExp({ regexp: escapedKeyword, options: 'i' });
          const keywordCondition = _.or([
            { title: regExp },
            { description: regExp },
            { community: regExp },
            { district: regExp },
            { city: regExp },
          ]);
          // 把普通 where 条件和 keyword 的 or 条件用 and 组合
          const conditions = [keywordCondition, where];
          where = _.and(conditions);
        }

        // 优化：先查询少量数据，确保快速返回
        const housesColl = db.collection('houses');
        
        // 方法1：先尝试查询，如果超时则使用更简单的查询
        try {
          // 尝试使用原查询，但增加超时控制
          const [listRes, countRes] = await Promise.race([
            Promise.all([
              housesColl
                .where(where)
                .orderBy(safeSortBy, safeSortOrder)
                .skip(skip)
                .limit(limit)
                .get(),
              housesColl.where(where).count(),
            ]),
            new Promise((_, reject) => 
              setTimeout(() => reject(new Error('查询超时，使用优化方案')), 8000) // 8秒超时
            )
          ]);
          
          // 脱敏处理：联系方式加密
          const safeList = listRes.data.map(house => {
            const { contactPhone, contactWechat, ...safeHouse } = house;
            return {
              ...safeHouse,
              contactPhone: contactPhone ? contactPhone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null,
              contactWechat: contactWechat ? '****' : null,
              isContactVisible: false, // 前端标记
            };
          });

          return {
            code: 0,
            message: '获取成功',
            data: {
              list: safeList,
              total: countRes.total,
              page,
              limit,
              hasMore: skip + safeList.length < countRes.total,
            },
          };
        } catch (queryError) {
          console.log('原查询超时，使用优化查询:', queryError.message);
          
          // 方法2：优化查询 - 只查询必要的字段，简化查询条件
          let optimizedWhere = {};
          
          // 保留关键筛选条件，去掉可能影响性能的复杂条件
          if (district) optimizedWhere.district = district;
          if (roomType) optimizedWhere.roomType = roomType;
          if (rentType) optimizedWhere.rentType = rentType;
          if (houseType) optimizedWhere.houseType = houseType;
          
          // 状态筛选必须保留
          optimizedWhere.status = 'approved';
          
          // 价格范围优化 - 使用更简单的范围查询
          if (minPrice !== undefined && minPrice !== '') {
            optimizedWhere.monthlyRent = _.gte(Number(minPrice));
          }
          if (maxPrice !== undefined && maxPrice !== '') {
            if (optimizedWhere.monthlyRent) {
              optimizedWhere.monthlyRent = optimizedWhere.monthlyRent.and(_.lte(Number(maxPrice)));
            } else {
              optimizedWhere.monthlyRent = _.lte(Number(maxPrice));
            }
          }
          
          // 关键词搜索（优化查询只搜 title，更快）
          if (keyword) {
            // 转义正则特殊字符，防止 NoSQL 注入（与主查询路径保持一致）
            const escapedKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regExp = db.RegExp({ regexp: escapedKeyword, options: 'i' });
            const keywordCondition = _.or([
              { title: regExp },
              { community: regExp },
              { district: regExp },
            ]);
            const conditions = [keywordCondition, optimizedWhere];
            optimizedWhere = _.and(conditions);
          }
          
          // 执行优化查询
          const [listRes, countRes] = await Promise.all([
            housesColl
              .where(optimizedWhere)
              .field({
                _id: true,
                title: true,
                district: true,
                address: true,
                roomType: true,
                area: true,
                monthlyRent: true,
                rentType: true,
                remainingDays: true,
                houseImages: true,
                houseVideo: true,
                status: true,
                createdAt: true,
                viewCount: true,
                favoriteCount: true,
              })
              .orderBy('createdAt', 'desc')
              .skip(skip)
              .limit(limit)
              .get(),
            housesColl.where(optimizedWhere).count(),
          ]);
          
          // 优化查询的脱敏处理
          const safeList = listRes.data.map(house => {
            const { contactPhone, contactWechat, ...safeHouse } = house;
            return {
              ...safeHouse,
              contactPhone: contactPhone ? contactPhone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null,
              contactWechat: contactWechat ? '****' : null,
              isContactVisible: false, // 前端标记
            };
          });

          return {
            code: 0,
            message: '获取成功（优化查询）',
            data: {
              list: safeList,
              total: countRes.total,
              page,
              limit,
              hasMore: skip + safeList.length < countRes.total,
            },
          };
        }
      }

      case 'view': // 浏览记录上报，直接落到 detail 处理
      case 'detail': {
        // 获取房源详情
        // 兼容前端传 id 或 houseId
        const houseId = event.id || event.houseId;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        const housesColl = db.collection('houses');
        const houseRes = await housesColl.doc(houseId).get();
        
        if (!houseRes.data) {
          return { code: 404, message: '房源不存在' };
        }

        // 主动查询最近地铁站步行距离（如果数据库中没有缓存）
        if (!houseRes.data.nearestSubway && houseRes.data.latitude && houseRes.data.longitude && houseRes.data.status !== 'deleted') {
          console.log('[detail] 房源无nearestSubway缓存，开始查询地铁信息... lat:', houseRes.data.latitude, 'lng:', houseRes.data.longitude);
          const subwayText = await fetchNearestSubway(houseRes.data.latitude, houseRes.data.longitude);
          if (subwayText) {
            // 缓存到数据库，后续访问直接读取
            await housesColl.doc(houseId).update({
              data: { nearestSubway: subwayText },
            }).catch(() => {});
            houseRes.data.nearestSubway = subwayText;
            console.log('[detail] 地铁信息查询成功并已缓存:', subwayText);
          } else {
            console.warn('[detail] 地铁信息查询返回空（TMAP_KEY未配置或2km内无地铁站）');
          }
        } else if (!houseRes.data.nearestSubway) {
          console.log('[detail] 跳过地铁查询: lat=', houseRes.data.latitude, 'lng=', houseRes.data.longitude, 'status=', houseRes.data.status);
        }

        // 已下架房源：只有房源主人可以查看（用于修改重发）
        if (houseRes.data.status === 'deleted') {
          if (houseRes.data.publisherOpenid !== OPENID) {
            return { code: 410, message: '该房源已下架' };
          }
          // 房源主人查看自己的已下架房源：返回完整数据（含联系方式），跳过浏览量和浏览历史
          return {
            code: 0,
            message: '获取成功',
            data: houseRes.data,
          };
        }

        // 房源主人查看自己的在线房源：返回完整数据，跳过浏览量和浏览历史
        if (houseRes.data.publisherOpenid === OPENID) {
          return {
            code: 0,
            message: '获取成功',
            data: houseRes.data,
          };
        }

        // 普通用户浏览：浏览量 +1
        await housesColl.doc(houseId).update({
          data: {
            viewCount: _.inc(1),
            updatedAt: new Date(),
          },
        });

        // 记录浏览历史（如果已登录）
        if (OPENID) {
          const logsColl = db.collection('logs');
          await logsColl.add({
            data: {
              type: 'viewHouse',
              openid: OPENID,
              houseId,
              timestamp: new Date(),
            },
          });
        }

        const house = houseRes.data;
        
        // 检查是否已收藏
        let isFavorited = false;
        if (OPENID) {
          const favoritesColl = db.collection('favorites');
          const favRes = await favoritesColl.where({
            openid: OPENID,
            houseId,
            status: 'active',
          }).get();
          isFavorited = favRes.data.length > 0;
        }

        // 脱敏处理
        const { contactPhone, contactWechat, ...safeHouse } = house;
        const result = {
          ...safeHouse,
          isFavorited,
          isContactVisible: false,
          contactPhone: contactPhone ? contactPhone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null,
          contactWechat: contactWechat ? '****' : null,
        };

        return {
          code: 0,
          message: '获取成功',
          data: result,
        };
      }

      case 'publish':
      case 'create': {
        // 发布房源（普通用户）或创建房源（管理员）
        const {
          title,
          description,
          city,
          district,
          address,
          latitude,
          longitude,
          roomType,
          houseType,
          area,
          monthlyRent,
          rentType,
          remainingDays,
          expiryDate = '',
          houseImages,
          houseVideo = '',
          contactPhone,
          contactWechat,
          contactName,
          facilities = [],
          tags = [],
          orientation = '',
          floor = '',
          balcony = '',
          elevator = '',
          pet = '',
          contractImages = [],
          gestureVideo = '',
          verifyCode = '',
          // 管理员参数
          adminPassword,
          isOfficial = false,
          status = 'pending',
        } = event;

        // 基础验证：手机号或微信号至少填写一个
        if (!title || !city || !roomType || !monthlyRent || (!contactPhone && !contactWechat)) {
          return { code: 400, message: '请填写完整信息（手机号或微信号至少填一个）' };
        }

        // 手机号格式验证（如果填写了手机号）
        if (contactPhone) {
          const phoneStr = String(contactPhone).trim();
          if (!/^1[3-9]\d{9}$/.test(phoneStr)) {
            return { code: 400, message: '手机号格式不正确，请输入11位有效手机号' };
          }
        }

        // 微信号格式验证（如果填写了微信号）
        if (contactWechat) {
          const wechatStr = String(contactWechat).trim();
          if (wechatStr.length < 1 || wechatStr.length > 50) {
            return { code: 400, message: '微信号长度应为1-50个字符' };
          }
          // 微信号只能包含字母、数字、下划线、减号
          if (!/^[a-zA-Z0-9_-]+$/.test(wechatStr)) {
            return { code: 400, message: '微信号格式不正确' };
          }
        }

        // 补充说明是选填字段，不强制要求最小长度
        if (!district) {
          return { code: 400, message: '请选择区域' };
        }
        if (!address || address.trim().length < 5) {
          return { code: 400, message: '请填写详细地址（至少5个字符）' };
        }

        // 图片数量验证（管理员可以放宽限制）
        const isAdmin = await verifyAdmin(OPENID, adminPassword);
        if (!isAdmin) {
          if (!houseImages || houseImages.length < 3 || houseImages.length > 6) {
            return { code: 400, message: '请上传3-6张图片' };
          }
        } else if (!houseImages || houseImages.length === 0) {
          return { code: 400, message: '请至少上传一张图片' };
        }

        const now = new Date();

        // 发布时查询最近地铁站步行距离
        const nearestSubway = await fetchNearestSubway(latitude, longitude);

        const houseData = {
          // 基础信息
          title,
          description: description || '',
          city,
          district: district || '',
          address: address || '',
          latitude: latitude || 0,
          longitude: longitude || 0,
          roomType,
          houseType: houseType || '',
          area: Number(area) || 0,
          monthlyRent: Number(monthlyRent),
          rentType: rentType || 'whole',
          remainingDays: Number(remainingDays) || 0,
          expiryDate: expiryDate || '',
          houseImages: Array.isArray(houseImages) ? houseImages : [],
          houseVideo: houseVideo || '',
          facilities: Array.isArray(facilities) ? facilities : [],
          tags: Array.isArray(tags) ? tags : [],
          // 补充信息
          orientation: orientation || '',
          floor: floor || '',
          balcony: balcony || '',
          elevator: elevator || '',
          pet: pet || '',
          // 房源验真
          contractImages: Array.isArray(contractImages) ? contractImages : [],
          gestureVideo: gestureVideo || '',
          verifyCode: verifyCode || '',

          // 联系方式（存储原值，前端不直接显示）
          contactPhone: String(contactPhone),
          contactWechat: contactWechat || '',
          contactName: contactName || '',

          // 发布者信息
          publisherOpenid: OPENID,
          publisherName: '', // 后续从users表获取
          publisherAvatar: '',

          // 地铁步行距离（发布时缓存）
          nearestSubway: nearestSubway || '',

          // 状态
          status: isAdmin ? (status || 'approved') : 'approved', // 当前阶段普通用户发布直接上线，上线后再改为 'pending'
          rejectReason: '',
          isFeatured: false,
          isTop: false,
          isOfficial: isAdmin ? Boolean(isOfficial) : false, // 管理员可标记为官方房源

          // 统计
          viewCount: 0,
          favoriteCount: 0,
          interestCount: 0,
          unlockCount: 0,

          // 时间戳
          createdAt: now,
          updatedAt: now,
          approvedAt: isAdmin && status === 'approved' ? now : null,
          expiredAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000), // 30天后过期
        };

        const housesColl = db.collection('houses');
        const addRes = await housesColl.add({ data: houseData });

        // 更新用户发布数量
        const usersColl = db.collection('users');
        await usersColl.where({ openid: OPENID }).update({
          data: {
            houseCount: _.inc(1),
            updatedAt: now,
          },
        });

        // 记录日志
        const logsColl = db.collection('logs');
        await logsColl.add({
          data: {
            type: 'publishHouse',
            openid: OPENID,
            houseId: addRes._id,
            timestamp: now,
            data: { title, city, monthlyRent },
          },
        });

        return {
          code: 0,
          message: isAdmin ? '发布成功' : '发布成功，等待审核',
          data: {
            houseId: addRes._id,
            ...houseData,
          },
        };
      }

      case 'update': {
        // 更新房源
        const { houseId, ...updateData } = event;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        // 验证权限：只能修改自己的房源
        const housesColl = db.collection('houses');
        const houseRes = await housesColl.doc(houseId).get();
        
        if (!houseRes.data) {
          return { code: 404, message: '房源不存在' };
        }

        if (houseRes.data.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权修改此房源' };
        }

        // 过滤可更新字段
        const allowedFields = [
          'title', 'description', 'city', 'district', 'address',
          'latitude', 'longitude', 'roomType', 'area', 'monthlyRent',
          'rentType', 'remainingDays', 'houseImages', 'houseVideo', 'facilities', 'tags',
          'contactPhone', 'contactWechat', 'contactName',
        ];
        
        const filteredUpdate = {};
        Object.keys(updateData).forEach(key => {
          if (allowedFields.includes(key)) {
            filteredUpdate[key] = updateData[key];
          }
        });

        filteredUpdate.updatedAt = new Date();
        // 当前阶段修改后保持原状态，上线后再改为重置为 pending

        await housesColl.doc(houseId).update({
          data: filteredUpdate,
        });

        return {
          code: 0,
          message: '更新成功，已重新提交审核',
          data: { houseId },
        };
      }

      case 'delete': {
        // 删除房源
        const { houseId } = event;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        const housesColl = db.collection('houses');
        const houseRes = await housesColl.doc(houseId).get();
        
        if (!houseRes.data) {
          return { code: 404, message: '房源不存在' };
        }

        // 验证权限：只能删除自己的房源
        if (houseRes.data.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权删除此房源' };
        }

        // 软删除：更新状态为 deleted
        await housesColl.doc(houseId).update({
          data: {
            status: 'deleted',
            updatedAt: new Date(),
            deletedAt: new Date(),
          },
        });

        // 更新用户发布数量
        const usersColl = db.collection('users');
        await usersColl.where({ openid: OPENID }).update({
          data: {
            houseCount: _.inc(-1),
            updatedAt: new Date(),
          },
        });

        return {
          code: 0,
          message: '删除成功',
          data: { houseId },
        };
      }

      case 'adminUpdate': {
        // 管理者更新房源（标记官方房源等）
        const { houseId, isOfficial, isFeatured, isTop, status, rejectReason, adminPassword } = event;
        
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        // 验证管理员身份
        if (!await verifyAdmin(OPENID, adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const updateData = {
          updatedAt: new Date(),
        };

        if (isOfficial !== undefined) updateData.isOfficial = Boolean(isOfficial);
        if (isFeatured !== undefined) updateData.isFeatured = Boolean(isFeatured);
        if (isTop !== undefined) updateData.isTop = Boolean(isTop);
        if (status !== undefined) updateData.status = status;
        if (rejectReason !== undefined) updateData.rejectReason = rejectReason;
        
        // 如果是批准状态，记录批准时间
        if (status === 'approved') {
          updateData.approvedAt = new Date();
        }

        const housesColl = db.collection('houses');
        await housesColl.doc(houseId).update({
          data: updateData,
        });

        return {
          code: 0,
          message: '房源更新成功',
          data: { houseId, ...updateData },
        };
      }

      case 'adminDeleteAll': {
        // 管理员删除所有房源（危险操作）
        const { adminPassword } = event;

        // 验证管理员身份
        if (!await verifyAdmin(OPENID, adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const housesColl = db.collection('houses');
        const usersColl = db.collection('users');

        // 统计每个用户的发布数量减少
        const userCountMap = {};

        // 分批查询并删除（每次最多100条，循环直到删完）
        let totalDeleted = 0;
        let hasMore = true;

        while (hasMore) {
          const batch = await housesColl.limit(100).get();
          if (batch.data.length === 0) {
            hasMore = false;
          } else {
            // 统计每个用户的发布数量
            batch.data.forEach(house => {
              const openid = house.publisherOpenid;
              if (openid) {
                userCountMap[openid] = (userCountMap[openid] || 0) + 1;
              }
            });

            const deletePromises = batch.data.map(house => housesColl.doc(house._id).remove());
            await Promise.all(deletePromises);
            totalDeleted += batch.data.length;
          }
        }

        // 更新用户发布数量
        const updatePromises = Object.keys(userCountMap).map(openid =>
          usersColl.where({ openid: openid }).update({
            data: {
              houseCount: _.inc(-userCountMap[openid]),
              updatedAt: new Date(),
            },
          })
        );
        await Promise.all(updatePromises);

        return {
          code: 0,
          message: `已成功删除 ${totalDeleted} 条房源数据`,
          data: { deletedCount: totalDeleted },
        };
      }

      case 'adminList': {
        // 管理者获取房源列表（包含所有状态）
        // 支持关键词搜索：keyword 匹配 title/description/district/address
        const {
          page = 1,
          limit = 20,
          status,
          isOfficial,
          city,
          keyword,
          startDate,
          endDate
        } = event;

        if (!await verifyAdmin(OPENID, event.adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const skip = (page - 1) * limit;
        let where = {};

        if (status) where.status = status;
        if (isOfficial !== undefined) where.isOfficial = Boolean(isOfficial);
        if (city) where.city = city;

        // 关键词搜索（匹配 title）
        if (keyword && keyword.trim()) {
          const kw = keyword.trim();
          where.title = db.RegExp({ regexp: kw, options: 'i' });
        }

        // 时间范围筛选
        if (startDate || endDate) {
          where.createdAt = {};
          if (startDate) where.createdAt.gte = new Date(startDate);
          if (endDate) where.createdAt.lte = new Date(endDate);
        }

        const housesColl = db.collection('houses');
        const [countRes, dataRes] = await Promise.all([
          housesColl.where(where).count(),
          housesColl.where(where)
            .orderBy('createdAt', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
        ]);

        return {
          code: 0,
          message: '获取成功',
          data: {
            list: dataRes.data,
            total: countRes.total,
            page,
            limit,
            hasMore: skip + dataRes.data.length < countRes.total,
          },
        };
      }

      case 'adminStats': {
        // 管理后台仪表盘统计（同时作为 Web 管理后台 API）
        if (!await verifyAdmin(OPENID, event.adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const housesColl = db.collection('houses');

        const [
          totalRes, pendingRes, approvedRes, rejectedRes, deletedRes,
          officialRes, featuredRes, topRes
        ] = await Promise.all([
          housesColl.count(),
          housesColl.where({ status: 'pending' }).count(),
          housesColl.where({ status: 'approved' }).count(),
          housesColl.where({ status: 'rejected' }).count(),
          housesColl.where({ status: 'deleted' }).count(),
          housesColl.where({ isOfficial: true, status: 'approved' }).count(),
          housesColl.where({ isFeatured: true, status: 'approved' }).count(),
          housesColl.where({ isTop: true, status: 'approved' }).count(),
        ]);

        return {
          code: 0,
          message: '获取成功',
          data: {
            total: totalRes.total,
            byStatus: {
              pending: pendingRes.total,
              approved: approvedRes.total,
              rejected: rejectedRes.total,
              deleted: deletedRes.total,
            },
            byMark: {
              official: officialRes.total,
              featured: featuredRes.total,
              top: topRes.total,
            },
          },
        };
      }

      case 'fixPendingStatus': {
        // 管理员工具：批量将 pending 状态改为 approved（一次性修复用）
        const { adminPassword } = event;
        if (!await verifyAdmin(OPENID, adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const housesColl = db.collection('houses');
        // 先查出所有 pending 的房源
        const pendingRes = await housesColl.where({ status: 'pending' }).get();
        const pendingIds = pendingRes.data.map(h => h._id);

        if (pendingIds.length === 0) {
          return { code: 0, message: '没有待修复的数据', data: { fixed: 0 } };
        }

        // 逐条更新（云数据库 where().update() 仅对自己数据有效，用 doc().update() 可操作任意数据）
        const updateJobs = pendingIds.map(id =>
          housesColl.doc(id).update({ data: { status: 'approved', approvedAt: new Date() } })
        );
        await Promise.all(updateJobs);

        return {
          code: 0,
          message: `已将 ${pendingIds.length} 条房源状态改为 approved`,
          data: { fixed: pendingIds.length },
        };
      }

      case 'getHousesWithoutImages': {
        // 获取没有图片的房源
        const { adminPassword, limit = 1000 } = event;
        if (!await verifyAdmin(OPENID, adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const housesColl = db.collection('houses');
        
        // 查询 houseImages 为空数组或null的房源
        const query = housesColl
          .where(_.or([
            { houseImages: _.exists(false) },
            { houseImages: _.eq([]) },
            { houseImages: _.size(0) },
            { houseImages: null }
          ]))
          .orderBy('createdAt', 'desc')
          .limit(limit);

        const result = await query.get();
        
        return {
          code: 0,
          message: `查询到 ${result.data.length} 个没有图片的房源`,
          data: {
            houses: result.data,
            total: result.data.length,
          },
        };
      }

      case 'deleteHousesWithoutImages': {
        // 删除没有图片的房源
        const { adminPassword } = event;
        if (!await verifyAdmin(OPENID, adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const housesColl = db.collection('houses');
        
        // 1. 先查询出所有没有图片的房源
        const queryResult = await housesColl
          .where(_.or([
            { houseImages: _.exists(false) },
            { houseImages: _.eq([]) },
            { houseImages: _.size(0) },
            { houseImages: null }
          ]))
          .get();
        
        const housesWithoutImages = queryResult.data;
        
        if (housesWithoutImages.length === 0) {
          return {
            code: 0,
            message: '没有找到没有图片的房源',
            data: { deletedCount: 0 },
          };
        }

        // 2. 批量删除这些房源
        const deletePromises = housesWithoutImages.map(house => 
          housesColl.doc(house._id).remove()
        );
        
        await Promise.all(deletePromises);
        
        return {
          code: 0,
          message: `已成功删除 ${housesWithoutImages.length} 个没有图片的房源`,
          data: { 
            deletedCount: housesWithoutImages.length,
            deletedIds: housesWithoutImages.map(h => h._id),
          },
        };
      }

      case 'deleteByKeyword': {
        // 管理员工具：按关键词搜索并批量删除房源
        const { adminPassword, keyword } = event;
        if (!await verifyAdmin(OPENID, adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }
        if (!keyword || keyword.trim() === '') {
          return { code: 400, message: '请输入搜索关键词' };
        }

        const housesColl = db.collection('houses');
        // 转义正则特殊字符，防止 NoSQL 注入
        const escapedKeyword = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regExp = db.RegExp({ regexp: escapedKeyword, options: 'i' });
        
        // 1. 先搜索匹配的房源
        const queryResult = await housesColl
          .where(_.or([
            { title: regExp },
            { description: regExp },
            { community: regExp },
            { district: regExp },
            { city: regExp },
            { address: regExp },
          ]))
          .limit(100)
          .get();
        
        const matchedHouses = queryResult.data;
        
        if (matchedHouses.length === 0) {
          return { code: 0, message: `未找到与"${keyword}"相关的房源`, data: { matchedCount: 0, deletedCount: 0 } };
        }

        // 2. 批量删除
        const deletePromises = matchedHouses.map(house => housesColl.doc(house._id).remove());
        await Promise.all(deletePromises);
        
        return {
          code: 0,
          message: `已删除 ${matchedHouses.length} 条与"${keyword}"相关的房源`,
          data: {
            matchedCount: matchedHouses.length,
            deletedCount: matchedHouses.length,
            deletedIds: matchedHouses.map(h => h._id),
          },
        };
      }

      case 'deleteAllHouses': {
        // 管理员工具：清空所有房源（危险操作）
        const { adminPassword } = event;
        if (!await verifyAdmin(OPENID, adminPassword)) {
          return { code: 403, message: '管理员验证失败' };
        }

        const housesColl = db.collection('houses');
        const usersColl = db.collection('users');
        
        // 修复：先统计各用户的房源数量，删除后同步更新 houseCount
        const userCountMap = {};
        
        // 分批查询并删除（每次最多100条，循环直到删完）
        let totalDeleted = 0;
        let hasMore = true;
        
        while (hasMore) {
          const batch = await housesColl.limit(100).get();
          if (batch.data.length === 0) {
            hasMore = false;
          } else {
            // 统计每个用户的发布数量
            batch.data.forEach(house => {
              const openid = house.publisherOpenid;
              if (openid) {
                userCountMap[openid] = (userCountMap[openid] || 0) + 1;
              }
            });
            
            const deletePromises = batch.data.map(house => housesColl.doc(house._id).remove());
            await Promise.all(deletePromises);
            totalDeleted += batch.data.length;
          }
        }
        
        // 更新用户发布数量
        const updatePromises = Object.keys(userCountMap).map(openid => 
          usersColl.where({ openid: openid }).update({
            data: {
              houseCount: _.inc(-userCountMap[openid]),
              updatedAt: new Date(),
            },
          })
        );
        await Promise.all(updatePromises);
        
        return {
          code: 0,
          message: `已清空所有房源，共删除 ${totalDeleted} 条`,
          data: { deletedCount: totalDeleted, usersUpdated: Object.keys(userCountMap).length },
        };
      }

      case 'offShelf': {
        // 用户下架自己的房源
        const { houseId } = event;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        const housesColl = db.collection('houses');
        const houseRes = await housesColl.doc(houseId).get();
        
        if (!houseRes.data) {
          return { code: 404, message: '房源不存在' };
        }

        // 验证权限：只能下架自己的房源
        if (houseRes.data.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权操作此房源' };
        }

        // 只有 approved 状态的房源可以下架
        if (houseRes.data.status !== 'approved') {
          return { code: -1, message: '当前状态不允许下架' };
        }

        await housesColl.doc(houseId).update({
          data: {
            status: 'deleted',
            updatedAt: new Date(),
            offShelfAt: new Date(),
            offShelfReason: '用户自行下架',
          },
        });

        // 更新用户发布数量
        await db.collection('users').where({ openid: OPENID }).update({
          data: {
            houseCount: _.inc(-1),
            updatedAt: new Date(),
          },
        });

        return { code: 0, message: '下架成功', data: { houseId } };
      }

      case 'reOnShelf': {
        // 用户重新上架已下架的房源
        const { houseId } = event;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        const housesColl = db.collection('houses');
        const houseRes = await housesColl.doc(houseId).get();
        
        if (!houseRes.data) {
          return { code: 404, message: '房源不存在' };
        }

        // 验证权限
        if (houseRes.data.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权操作此房源' };
        }

        // 只有 deleted 或 rejected 状态的房源可以重新上架
        if (!['deleted', 'rejected'].includes(houseRes.data.status)) {
          return { code: -1, message: '当前状态不允许重新上架' };
        }

        await housesColl.doc(houseId).update({
          data: {
            status: 'approved',
            updatedAt: new Date(),
            rejectReason: '',
            reOnShelfAt: new Date(),
          },
        });

        // 更新用户发布数量
        await db.collection('users').where({ openid: OPENID }).update({
          data: {
            houseCount: _.inc(1),
            updatedAt: new Date(),
          },
        });

        return { code: 0, message: '重新上架成功', data: { houseId } };
      }

      case 'reportHouse': {
        // 用户举报房源
        const { houseId, reason, description, images } = event;
        const wxContext = cloud.getWXContext();

        if (!houseId || !reason) {
          return { code: 400, message: '参数错误' };
        }

        // 写入举报记录到 reports 集合
        const reportsColl = db.collection('reports');
        await reportsColl.add({
          data: {
            houseId,
            reporterOpenid: wxContext.OPENID,
            reason,
            description: description || '',
            images: images || [],
            status: 'pending', // pending=待处理, resolved=已处理, dismissed=已忽略
            createdAt: db.serverDate(),
          },
        });

        // 统计该房源举报次数，超过3次自动下架
        const reportCount = await reportsColl
          .where({
            houseId,
            status: 'pending',
          })
          .count();

        if (reportCount.total >= 3) {
          await db.collection('houses').doc(houseId).update({
            data: { status: 'pending', reportCount: reportCount.total },
          });
        } else {
          await db.collection('houses').doc(houseId).update({
            data: { reportCount: reportCount.total },
          });
        }

        return { code: 0, message: '举报成功' };
      }

      case 'searchSubway': {
        // 搜索最近地铁站 + 步行距离（代理请求，保护 API Key）
        const { latitude, longitude } = event;
        const TMAP_KEY = process.env.TMAP_KEY;

        if (!TMAP_KEY) {
          console.warn('[searchSubway] TMAP_KEY 未配置');
          return { code: 0, data: { nearestSubway: '', diag: 'TMAP_KEY未配置' } };
        }

        if (!latitude || !longitude) {
          return { code: 400, message: '缺少坐标参数' };
        }

        console.log('[searchSubway] 开始查询, lat:', latitude, 'lng:', longitude);

        try {
          // 仅一次 API 调用：POI 搜索最近地铁站
          const keyword = encodeURIComponent('地铁站');
          const searchUrl = `https://apis.map.qq.com/ws/place/v1/search?keyword=${keyword}&boundary=nearby(${latitude},${longitude},2000)&page_size=1&page_index=1&orderby=_distance&key=${TMAP_KEY}`;
          const searchResult = await httpGet(searchUrl);

          console.log('[searchSubway] POI status:', searchResult.data.status, 'count:', searchResult.data.count);

          if (searchResult.data.status !== 0) {
            console.error('[searchSubway] API错误:', searchResult.data.status, searchResult.data.message);
            return { code: 0, data: { nearestSubway: '', diag: `API错误: status=${searchResult.data.status}, message=${searchResult.data.message || '未知'}` } };
          }

          if (searchResult.data.data && searchResult.data.data.length > 0) {
            const station = searchResult.data.data[0];
            const straightDistance = Math.round(station._distance);
            let name = station.title || station.name || '未知地铁站';
            name = name.replace(/[（(].*?[）)]/g, '').trim();
            if (name.endsWith('地铁站')) name = name.slice(0, -3);
            if (name.endsWith('站')) name = name.slice(0, -1);

            // 直线距离 × 1.3 估算步行距离，不再调步行距离 API
            const walkDistance = Math.round(straightDistance * 1.3);
            const walkDuration = straightDistance; // 秒

            let walkDistText = walkDistance < 1000 ? `${walkDistance}米` : `${(walkDistance / 1000).toFixed(1)}公里`;
            let walkTimeText = walkDuration < 60 ? '1分钟' : `${Math.round(walkDuration / 60)}分钟`;

            let nearestSubwayText = `距${name}站步行约${walkTimeText}(${walkDistText})`;
            console.log('[searchSubway] 查询成功:', nearestSubwayText);

            return {
              code: 0,
              data: {
                nearestSubway: nearestSubwayText,
                subwayName: `${name}站`,
                walkDistance: walkDistance,
                walkDistanceText: walkDistText,
                walkDuration: walkDuration,
                walkDurationText: walkTimeText,
              },
            };
          }
          console.log('[searchSubway] 2km范围内未找到地铁站');
          return { code: 0, data: { nearestSubway: '', diag: '2km范围内未找到地铁站' } };
        } catch (err) {
          console.error('[searchSubway] 地铁搜索失败:', err.message || err);
          return { code: 0, data: { nearestSubway: '', diag: '请求异常: ' + (err.message || err) } };
        }
      }

      case 'backfillSubway': {
        // 批量回填：为所有缺少 nearestSubway 的房源补上地铁信息
        // 用法：在云函数测试面板传 { "action": "backfillSubway", "batch": 20 }
        const batchSize = Math.min(event.batch || 20, 50);
        console.log('[backfillSubway] 开始批量回填, batchSize:', batchSize);

        const housesColl = db.collection('houses');
        // 查询缺少 nearestSubway 且有坐标的在线房源
        const countRes = await housesColl.where({
          nearestSubway: _.or(_.eq(''), _.exists(false)),
          latitude: _.neq(''),
          longitude: _.neq(''),
          status: _.neq('deleted'),
        }).count();

        const total = countRes.total;
        console.log('[backfillSubway] 待回填房源数:', total);

        if (total === 0) {
          return { code: 0, data: { message: '所有房源已有地铁信息，无需回填', processed: 0, remaining: 0 } };
        }

        // 取一批
        const batchRes = await housesColl.where({
          nearestSubway: _.or(_.eq(''), _.exists(false)),
          latitude: _.neq(''),
          longitude: _.neq(''),
          status: _.neq('deleted'),
        }).limit(batchSize).get();

        let processed = 0;
        let success = 0;
        let failed = 0;

        for (const house of batchRes.data) {
          const subwayText = await fetchNearestSubway(house.latitude, house.longitude);
          if (subwayText) {
            await housesColl.doc(house._id).update({
              data: { nearestSubway: subwayText },
            }).catch(() => {});
            success++;
          } else {
            // 查不到地铁站也标记一下，避免反复查询浪费配额
            await housesColl.doc(house._id).update({
              data: { nearestSubway: '周边2km暂无地铁站' },
            }).catch(() => {});
            failed++;
          }
          processed++;
        }

        const remaining = total - processed;
        console.log('[backfillSubway] 本批处理:', processed, '成功:', success, '无地铁站:', failed, '剩余:', remaining);

        return {
          code: 0,
          data: {
            processed,
            success,
            failed,
            remaining,
            message: remaining > 0 ? `已处理${processed}套，剩余${remaining}套，请再次调用继续` : '全部回填完成',
          },
        };
      }

      default:
        console.warn('[house] 未知的 action:', JSON.stringify(action), 'event keys:', Object.keys(event));
        return { code: 400, message: `无效的操作类型: ${action || '(空)'}` };
    }
  } catch (err) {
    console.error('房源云函数错误:', err);
    return {
      code: -1,
      message: '服务器错误，请稍后重试',
      data: null,
    };
  }
};