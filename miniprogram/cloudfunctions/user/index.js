// cloudfunctions/user/index.js - 用户相关云函数
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const growth = require('./growth')(db);

// doc().get() throws on a missing id instead of returning empty data
const docOrNull = (e) => {
  if (/not exist|cannot find/i.test(`${e.message || ''} ${e.errMsg || ''}`)) return { data: null };
  throw e;
};

exports.main = async (event, context) => {
  const { action } = event;
  const wxContext = cloud.getWXContext();
  const OPENID = wxContext.OPENID;

  try {
    switch (action) {

      // ==================== 积分：签到 / 邀请 / 兑换 ====================
      case 'growthStatus': {
        const data = await growth.status(OPENID);
        if (!data) return { code: 404, message: '用户不存在' };
        return { code: 0, message: '获取成功', data };
      }
      case 'checkin':
        return await growth.checkin(OPENID);
      case 'redeemPoints':
        return await growth.redeem(OPENID);

      case 'getBalance': {
        // 获取用户余额（解锁余额）
        const userResult = await db.collection('users')
          .where({ openid: OPENID })
          .get();

        if (userResult.data.length === 0) {
          return {
            code: 0,
            message: '用户不存在',
            data: { balance: 0 }
          };
        }

        const user = userResult.data[0];
        return {
          code: 0,
          message: '获取余额成功',
          data: {
            // credits live in remainingUnlocks; unlockBalance is the old field that payments never wrote
            balance: user.remainingUnlocks ?? user.unlockBalance ?? 0,
            totalUnlocked: user.totalUnlocks ?? user.totalUnlocked ?? 0
          }
        };
      }

      case 'updateBalance': {
        // 更新用户余额（⚠️ 仅限管理员操作）
        // 管理员可通过 targetOpenid 指定目标用户；不传则更新自己
        const { amount, type, targetOpenid } = event;

        // 参数验证：amount 必须是有效数字
        if (amount === undefined || amount === null) {
          return { code: -1, message: '缺少金额参数' };
        }
        const amountNum = Number(amount);
        if (isNaN(amountNum) || amountNum === 0) {
          return { code: -1, message: '金额参数无效' };
        }
        if (Math.abs(amountNum) > 10000) {
          return { code: -1, message: '单次操作金额不能超过10000' };
        }
        if (type === 'deduct' && amountNum < 0) {
          return { code: -1, message: '扣减金额不能为负数' };
        }
        if (type === 'add' && amountNum < 0) {
          return { code: -1, message: '增加金额不能为负数' };
        }

        // 权限检查：仅允许管理员操作
        let isBalanceAdmin = false;
        try {
          const adminRes = await db.collection('admins')
            .where({ openid: OPENID, status: 'active' })
            .limit(1)
            .get();
          isBalanceAdmin = adminRes.data.length > 0;
        } catch (e) {
          // admins 集合不存在
        }

        if (!isBalanceAdmin) {
          return { code: 403, message: '无权操作余额' };
        }

        // 修复：如果有 targetOpenid 则更新目标用户，否则更新自己
        const updateTargetOpenid = targetOpenid || OPENID;

        const updateData = {};
        if (type === 'add') {
          updateData.remainingUnlocks = _.inc(amountNum);
          updateData.totalPurchasedUnlocks = _.inc(amountNum);
        } else if (type === 'deduct') {
          updateData.remainingUnlocks = _.inc(-amountNum);
        } else {
          return { code: -1, message: '无效的操作类型，请使用 add 或 deduct' };
        }

        await db.collection('users')
          .where({ openid: updateTargetOpenid })
          .update({
            data: {
              ...updateData,
              updatedAt: new Date()
            }
          });

        return { code: 0, message: '更新余额成功', data: { targetOpenid: updateTargetOpenid, amount: amountNum } };
      }

      case 'getProfile': {
        // 获取用户资料
        const profileResult = await db.collection('users')
          .where({ openid: OPENID })
          .get();

        if (profileResult.data.length === 0) {
          return { code: -1, message: '用户不存在' };
        }

        const profile = profileResult.data[0];
        // 隐藏敏感信息
        delete profile._openid;
        delete profile.openid;

        return { code: 0, message: '获取用户资料成功', data: profile };
      }

      case 'getMyHouses': {
        // 获取我发布的房源
        const tab = event.tab || 'all';
        const page = event.page || 1;
        const limit = event.limit || 20;
        const skip = (page - 1) * limit;

        // 构建查询条件
        const whereCondition = { publisherOpenid: OPENID, deletedAt: _.exists(false) };

        // 根据 tab 筛选状态
        if (tab === 'all') {
          // all 显示所有状态的房源
        } else if (tab === 'rejected') {
          whereCondition.status = 'rejected';
        } else if (tab === 'deleted') {
          whereCondition.status = 'deleted';
        } else {
          const validStatuses = ['pending', 'approved'];
          if (validStatuses.includes(tab)) {
            whereCondition.status = tab;
          }
        }

        // 查询房源
        const housesColl = db.collection('houses');
        const [listRes, countRes] = await Promise.all([
          housesColl
            .where(whereCondition)
            .orderBy('createdAt', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
          housesColl.where(whereCondition).count()
        ]);

        // 格式化返回数据（对联系方式脱敏）
        const houses = listRes.data.map(house => {
          const {
            contactPhone,
            contactWechat,
            monthlyRent,
            remainingDays,
            houseImages,
            createdAt,
            roomType,
            city,
            district,
            address,
            title,
            status,
            rejectReason,
            publisherOpenid,
            _openid,
            ...safeHouse
          } = house;

          return {
            ...safeHouse,
            _id: house._id,
            remainingDays: house.expiryDate
              ? Math.max(0, Math.ceil((new Date(`${house.expiryDate}T23:59:59+08:00`).getTime() - Date.now()) / 864e5))
              : (remainingDays || 0),
            // 核心字段 - 保持数据库原始字段名
            monthlyRent: monthlyRent || 0,
            houseImages: houseImages || [],
            createdAt: createdAt || new Date(),
            roomType: roomType || '',
            city: city || '',
            district: district || '',
            address: address || '',
            title: title || '',
            status: status || '',
            rejectReason: rejectReason || '',
            publisherOpenid: publisherOpenid || '',
            // 脱敏联系方式
            contactPhone: contactPhone
              ? contactPhone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')
              : null,
            contactWechat: contactWechat ? '****' : null,
          };
        });

        return {
          code: 0,
          message: '获取房源列表成功',
          data: {
            list: houses,
            total: countRes.total,
            page: parseInt(page),
            limit: parseInt(limit),
            hasMore: skip + houses.length < countRes.total
          }
        };
      }

      case 'getMyStats': {
        // 获取我的统计数据（真实数据）
        const dbUser = db.collection('users');
        const dbHouses = db.collection('houses');
        const dbFavorites = db.collection('favorites');
        const dbInterests = db.collection('interests');
        const dbLogs = db.collection('logs');
        const dbUnlocks = db.collection('unlocks');

        // 步骤1：先查我发布的所有房源ID（用于统计意向数）
        const myHousesRes = await dbHouses
          .where({ publisherOpenid: OPENID, deletedAt: _.exists(false) })
          .field({ _id: true, status: true })
          .limit(1000)
          .get();
        const myHouseIds = myHousesRes.data.map(h => h._id);
        const approvedCount = myHousesRes.data.filter(h => h.status === 'approved').length;
        const pendingCount = myHousesRes.data.filter(h => h.status === 'pending').length;
        const rejectedCount = myHousesRes.data.filter(h => h.status === 'rejected').length;
        const deletedCount = myHousesRes.data.filter(h => h.status === 'deleted').length;

        // 步骤2：并行查询各项统计（注意 count() 仅支持简单等值条件）
        // 同时检查管理员身份（admins 集合可能不存在，用 catch 兜底）
        const parallelQueries = [
          dbUser.where({ openid: OPENID }).get(),
          dbFavorites.where({ openid: OPENID, status: 'active' }).count(),
          dbInterests.where({ openid: OPENID }).count(),
          dbLogs.where({ type: 'viewHouse', openid: OPENID }).count(),
          dbUnlocks.where({ openid: OPENID, unlockScene: 'contact' }).count(),
          db.collection('admins').where({ openid: OPENID, status: 'active' }).limit(1).get().catch(() => ({ data: [] })),
        ];

        // 只有存在我的房源时才查对我的意向数
        let interestedInMeCount = 0;
        if (myHouseIds.length > 0) {
          try {
            // 注意：_.in 在 count() 中有限制，分批查询
            const batchSize = 10;
            let total = 0;
            for (let i = 0; i < myHouseIds.length; i += batchSize) {
              const batch = myHouseIds.slice(i, i + batchSize);
              const res = await dbInterests.where({ houseId: _.in(batch) }).count();
              total += res.total || 0;
            }
            interestedInMeCount = total;
          } catch (e) {
            interestedInMeCount = 0;
          }
        }

        const [userRes, favoriteRes, myIntentionRes, browseHistoryRes, myUnlockRes, adminRes] = await Promise.all(parallelQueries);

        const userRecord = userRes.data.length > 0 ? userRes.data[0] : null;
        const activePublish = approvedCount + pendingCount;
        const isAdmin = adminRes.data.length > 0;

        return {
          code: 0,
          message: '获取统计数据成功',
          data: {
            myPublish: activePublish,
            myPublishApproved: approvedCount,
            myPublishPending: pendingCount,
            myPublishRejected: rejectedCount,
            myPublishDeleted: deletedCount,
            interestedInMe: interestedInMeCount,   // 对我房源感兴趣的人数
            unlocked: myUnlockRes.total || 0,       // 我已解锁（直接联系）的次数
            browseHistory: browseHistoryRes.total || 0, // 我的浏览记录数
            myFavorite: favoriteRes.total || 0,     // 我的收藏数
            myIntention: myIntentionRes.total || 0, // 我提交的意向数
            // 增量数据（暂不实现，保留字段）
            myPublishIncrement: 0,
            interestedInMeIncrement: 0,
            unlockedIncrement: 0,
            browseHistoryIncrement: 0,
            myFavoriteIncrement: 0,
            myIntentionIncrement: 0,
            // 管理员身份（用于前端控制管理员入口可见性）
            isAdmin,
            openid: OPENID, // 返回 openid 方便管理员复制添加
          },
        };
      }

      // ==================== 获取我的浏览记录列表 ====================
      case 'getBrowseHistory': {
        const { page = 1, limit = 10 } = event;
        const skip = (page - 1) * limit;

        const [listRes, countRes] = await Promise.all([
          db.collection('logs')
            .where({ type: 'viewHouse', openid: OPENID })
            .orderBy('timestamp', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
          db.collection('logs').where({ type: 'viewHouse', openid: OPENID }).count(),
        ]);

        // 去重（同一房源只展示最近一次浏览）并获取房源信息
        const seenHouseIds = new Set();
        const uniqueRecords = listRes.data.filter(log => {
          if (seenHouseIds.has(log.houseId)) return false;
          seenHouseIds.add(log.houseId);
          return true;
        });

        const allList = await Promise.all(
          uniqueRecords.map(async (log) => {
            let houseInfo = null;
            try {
              const houseRes = await db.collection('houses').doc(log.houseId).get().catch(docOrNull);
              if (houseRes.data) {
                houseInfo = {
                  _id: houseRes.data._id,
                  title: houseRes.data.title,
                  status: houseRes.data.status,
                  monthlyRent: houseRes.data.monthlyRent,
                  roomType: houseRes.data.roomType,
                  city: houseRes.data.city,
                  district: houseRes.data.district,
                  houseImages: houseRes.data.houseImages || [],
                };
              }
            } catch (e) { /* 房源可能已删除 */ }

            return {
              _id: log._id,
              houseId: log.houseId,
              browseTime: log.timestamp,
              houseInfo,
            };
          })
        );

        // 过滤掉已下架的房源
        const list = allList.filter(item => item.houseInfo && item.houseInfo.status !== 'deleted');

        return {
          code: 0,
          message: '获取成功',
          data: { list, total: countRes.total, page, limit, hasMore: skip + uniqueRecords.length < countRes.total },
        };
      }

      case 'updateHouse': {
        // 修改并重新发布房源
        const { houseData } = event;
        if (!houseData || !houseData.houseId) {
          return { code: -1, message: '缺少房源数据或ID' };
        }

        const { houseId, ...updateData } = houseData;

        // 验证房源所有权
        const houseDoc = await db.collection('houses').doc(houseId).get().catch(docOrNull);
        if (!houseDoc.data) {
          return { code: 404, message: '房源不存在' };
        }

        const originalHouse = houseDoc.data;
        if (originalHouse.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权修改此房源' };
        }

        // 已驳回、已下架、已上线、审核中 的房源都可以修改（审核中包括被举报暂停的，否则房主没有任何出路）
        if (!['rejected', 'deleted', 'approved', 'pending'].includes(originalHouse.status)) {
          return { code: -1, message: '当前状态不支持修改重发' };
        }

        // 准备更新数据（白名单过滤，防止客户端篡改受保护字段）
        const allowedUpdateFields = [
          'title', 'description', 'city', 'district', 'address',
          'latitude', 'longitude', 'roomType', 'houseType', 'area',
          'monthlyRent', 'rentType', 'remainingDays', 'expiryDate',
          'houseImages', 'houseVideo', 'facilities', 'tags',
          'contactPhone', 'contactWechat', 'contactName',
          'orientation', 'floor', 'balcony', 'elevator', 'pet',
          'contractImages', 'gestureVideo', 'verifyCode',
        ];
        // Rejected or held listings go back to review. createdAt stays put, so editing is not a free bump to the top.
        const needsReview = originalHouse.status === 'rejected' || originalHouse.status === 'pending' || originalHouse.moderationHold;
        const updatePayload = {
          status: needsReview ? 'pending' : 'approved',
          updatedAt: new Date(),
          ...(needsReview ? {} : { rejectReason: '' }),
        };
        // 只保留白名单字段
        Object.keys(updateData).forEach(key => {
          if (allowedUpdateFields.includes(key)) {
            updatePayload[key] = updateData[key];
          }
        });
        // 移除不需要的字段
        delete updatePayload._id;
        delete updatePayload.publisherOpenid;
        delete updatePayload.houseId;

        // 如果位置变了，清除旧的地铁信息（detail action 会自动重新查询缓存）
        if (updatePayload.latitude !== undefined || updatePayload.longitude !== undefined) {
          updatePayload.nearestSubway = '';
        }

        await db.collection('houses').doc(houseId).update({
          data: updatePayload
        });
        if (originalHouse.status === 'deleted') {
          await db.collection('users').where({ openid: OPENID }).update({ data: { houseCount: _.inc(1), updatedAt: new Date() } });
        }

        return { code: 0, message: needsReview ? '修改成功，已重新提交审核' : '修改成功', data: { houseId, status: updatePayload.status } };
      }

      case 'rePublishHouse': {
        // 重新上架房源（deleted / rejected → approved）
        const { houseId: reHouseId } = event;
        if (!reHouseId) {
          return { code: -1, message: '缺少房源ID' };
        }

        const reHouseDoc = await db.collection('houses').doc(reHouseId).get().catch(docOrNull);
        if (!reHouseDoc.data) {
          return { code: 404, message: '房源不存在' };
        }

        const reHouseData = reHouseDoc.data;
        if (reHouseData.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权操作此房源' };
        }

        // 只有 deleted 或 rejected 状态才能重新上架
        if (!['deleted', 'rejected'].includes(reHouseData.status)) {
          return { code: -1, message: '当前状态不能重新上架' };
        }

        const backTo = reHouseData.status === 'rejected' || reHouseData.moderationHold ? 'pending' : 'approved';
        await db.collection('houses').doc(reHouseId).update({
          data: { status: backTo, updatedAt: new Date() }
        });
        await db.collection('users').where({ openid: OPENID }).update({ data: { houseCount: _.inc(1), updatedAt: new Date() } });

        return { code: 0, message: backTo === 'approved' ? '重新上架成功' : '已提交审核，通过后自动上架', data: { houseId: reHouseId, status: backTo } };
      }

      case 'offShelfHouse': {
        // 下架房源（用户自己操作）
        const { houseId } = event;
        if (!houseId) {
          return { code: -1, message: '缺少房源ID' };
        }

        // 验证房源所有权
        const houseDoc = await db.collection('houses').doc(houseId).get().catch(docOrNull);
        if (!houseDoc.data) {
          return { code: 404, message: '房源不存在' };
        }

        const houseData = houseDoc.data;
        if (houseData.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权操作此房源' };
        }

        if (!['approved', 'pending'].includes(houseData.status)) {
          return { code: 409, message: '当前状态不允许下架' };
        }
        await db.collection('houses').doc(houseId).update({
          data: {
            status: 'deleted',
            updatedAt: new Date(),
            offShelfAt: new Date(),
            offShelfReason: '用户自行下架'
          }
        });
        await db.collection('users').where({ openid: OPENID }).update({ data: { houseCount: _.inc(-1), updatedAt: new Date() } });

        return { code: 0, message: '下架成功' };
      }

      case 'diagnoseOpenid': {
        // 诊断工具（仅管理员可用，防止 openid 泄露）
        // 检查管理员权限
        let isDiagAdmin = false;
        try {
          const adminRes = await db.collection('admins')
            .where({ openid: OPENID, status: 'active' })
            .limit(1)
            .get();
          isDiagAdmin = adminRes.data.length > 0;
        } catch (e) {
          // admins 集合不存在
        }
        if (!isDiagAdmin) {
          return { code: 403, message: '无权访问诊断工具' };
        }
        const dbHouses = db.collection('houses');
        const allHousesRes = await dbHouses
          .orderBy('createdAt', 'desc')
          .limit(10)
          .get();

        const houseSummary = allHousesRes.data.map(h => ({
          id: h._id,
          title: h.title || '无标题',
          publisherOpenid: h.publisherOpenid || '字段不存在',
          status: h.status,
          match: h.publisherOpenid === OPENID
        }));

        return {
          code: 0,
          message: '诊断完成',
          data: {
            currentOpenid: OPENID || '未获取到（未登录）',
            totalHouses: allHousesRes.data.length,
            myHousesCount: houseSummary.filter(h => h.match).length,
            houses: houseSummary
          }
        };
      }

      case 'getContactInfo': {
        // 获取当前用户的联系方式（用于意向填写时自动回填）
        const userRes = await db.collection('users').where({ openid: OPENID }).get();
        const user = userRes.data[0] || {};
        return {
          code: 0,
          data: {
            contactPhone: user.contactPhone || '',
            contactWechat: user.contactWechat || '',
          },
        };
      }

      case 'saveContactInfo': {
        // 保存/更新用户的联系方式（在我的页面设置，表达意向时也会触发）
        const { contactPhone, contactWechat } = event;
        if (!contactPhone && !contactWechat) {
          return { code: -1, message: '请至少填写一种联系方式' };
        }

        if (contactPhone && !/^1[3-9]\d{9}$/.test(String(contactPhone).trim())) {
          return { code: 400, message: '手机号格式不正确' };
        }
        if (contactWechat && !/^[a-zA-Z0-9_-]{1,50}$/.test(String(contactWechat).trim())) {
          return { code: 400, message: '微信号格式不正确' };
        }
        // 确保用户记录存在
        const userRes = await db.collection('users').where({ openid: OPENID }).get();
        if (userRes.data.length === 0) {
          return { code: -1, message: '用户不存在' };
        }

        await db.collection('users').where({ openid: OPENID }).update({
          data: {
            contactPhone: contactPhone || '',
            contactWechat: contactWechat || '',
            updatedAt: new Date(),
          },
        });

        return { code: 0, message: '联系方式保存成功' };
      }

      default:
        return { code: -1, message: '无效的操作类型' };
    }
  } catch (error) {
    console.error('用户云函数错误:', error);
    return {
      code: -1,
      message: '服务器内部错误'
    };
  }
};
