// cloudfunctions/favorite/index.js - 收藏相关云函数
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

// doc().get() throws on a missing id instead of returning empty data
const docOrNull = (e) => {
  if (/not exist|cannot find/i.test(`${e.message || ''} ${e.errMsg || ''}`)) return { data: null };
  throw e;
};

exports.main = async (event, context) => {
  const { action } = event;
  const wxContext = cloud.getWXContext();
  const OPENID = wxContext.OPENID;

  // 验证登录
  if (!OPENID) {
    return { code: 401, message: '请先登录' };
  }

  try {
    switch (action) {
      case 'add': {
        // 添加收藏
        const { houseId } = event;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        // 检查房源是否存在且为已审核状态
        const housesColl = db.collection('houses');
        const houseRes = await housesColl.doc(houseId).get().catch(docOrNull);

        if (!houseRes.data || houseRes.data.status !== 'approved') {
          return { code: 404, message: '房源不存在或未通过审核' };
        }

        // 检查是否已经收藏
        const favoritesColl = db.collection('favorites');
        const existingRes = await favoritesColl.where({
          openid: OPENID,
          houseId,
          status: 'active',
        }).get();

        if (existingRes.data.length > 0) {
          return { code: 400, message: '已经收藏过此房源' };
        }

        const now = new Date();

        // 创建收藏记录
        await favoritesColl.add({
          data: {
            openid: OPENID,
            houseId,
            houseTitle: houseRes.data.title,
            houseCity: houseRes.data.city,
            houseDistrict: houseRes.data.district,
            houseMonthlyRent: houseRes.data.monthlyRent,
            houseMainImage: houseRes.data.houseImages?.[0] || '',
            status: 'active', // active/cancelled
            createdAt: now,
            updatedAt: now,
          },
        });

        // 更新房源收藏数
        await housesColl.doc(houseId).update({
          data: {
            favoriteCount: _.inc(1),
            updatedAt: now,
          },
        });

        // 更新用户收藏数
        const usersColl = db.collection('users');
        await usersColl.where({ openid: OPENID }).update({
          data: {
            favoriteCount: _.inc(1),
            updatedAt: now,
          },
        });

        return {
          code: 0,
          message: '收藏成功',
          data: { houseId },
        };
      }

      case 'remove': {
        // 取消收藏
        const { houseId } = event;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        const favoritesColl = db.collection('favorites');
        const existingRes = await favoritesColl.where({
          openid: OPENID,
          houseId,
          status: 'active',
        }).get();

        if (existingRes.data.length === 0) {
          return { code: 400, message: '未收藏此房源' };
        }

        const now = new Date();

        // 标记收藏为已取消
        await favoritesColl.where({
          openid: OPENID,
          houseId,
          status: 'active',
        }).update({
          data: {
            status: 'cancelled',
            cancelledAt: now,
            updatedAt: now,
          },
        });

        // 更新房源收藏数
        const housesColl = db.collection('houses');
        await housesColl.doc(houseId).update({
          data: {
            favoriteCount: _.inc(-1),
            updatedAt: now,
          },
        });

        // 更新用户收藏数
        const usersColl = db.collection('users');
        await usersColl.where({ openid: OPENID }).update({
          data: {
            favoriteCount: _.inc(-1),
            updatedAt: now,
          },
        });

        return {
          code: 0,
          message: '已取消收藏',
          data: { houseId },
        };
      }

      case 'list': {
        // 获取用户收藏列表
        const { page = 1, limit = 10 } = event;
        const skip = (page - 1) * limit;

        const favoritesColl = db.collection('favorites');

        // 获取收藏记录
        const favRes = await favoritesColl
          .where({
            openid: OPENID,
            status: 'active',
          })
          .orderBy('createdAt', 'desc')
          .skip(skip)
          .limit(limit)
          .get();

        const totalRes = await favoritesColl.where({
          openid: OPENID,
          status: 'active',
        }).count();

        // 获取对应房源详情
        const housesColl = db.collection('houses');
        const houseIds = favRes.data.map(fav => fav.houseId);

        let houses = [];
        if (houseIds.length > 0) {
          const houseRes = await housesColl.where({
            _id: _.in(houseIds),
            status: 'approved',
          }).get();
          houses = houseRes.data;
        }

        // 合并数据（过滤已下架/已删除的房源）
        const list = favRes.data
          .filter(fav => houses.find(h => h._id === fav.houseId))
          .map(fav => {
            const house = houses.find(h => h._id === fav.houseId);
          return {
            ...fav,
            houseDetail: house ? {
              ...house,
              // 联系方式脱敏
              contactPhone: house.contactPhone ?
                house.contactPhone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : null,
              contactWechat: house.contactWechat ? '****' : null,
              isContactVisible: false,
            } : null,
          };
        });

        return {
          code: 0,
          message: '获取成功',
          data: {
            list,
            total: totalRes.total,
            page,
            limit,
            hasMore: skip + list.length < totalRes.total,
          },
        };
      }

      case 'check': {
        // 检查是否已收藏
        const { houseId } = event;
        if (!houseId) {
          return { code: 400, message: '缺少房源ID' };
        }

        const favoritesColl = db.collection('favorites');
        const existingRes = await favoritesColl.where({
          openid: OPENID,
          houseId,
          status: 'active',
        }).get();

        return {
          code: 0,
          message: existingRes.data.length > 0 ? '已收藏' : '未收藏',
          data: {
            isFavorited: existingRes.data.length > 0,
            houseId,
          },
        };
      }

      default:
        return { code: 400, message: '无效的操作类型' };
    }
  } catch (err) {
    console.error('收藏云函数错误:', err);
    return {
      code: -1,
      message: '服务器错误，请稍后重试',
      data: null,
    };
  }
};