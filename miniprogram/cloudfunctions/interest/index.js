// cloudfunctions/interest/index.js - 意向相关云函数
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

      // ==================== 求租者：提交意向 ====================
      case 'add': {
        const { houseId, note = '', seekerPhone = '', seekerWechat = '' } = event;
        if (!houseId) return { code: 400, message: '房源ID不能为空' };
        if (!seekerPhone && !seekerWechat) return { code: 400, message: '请至少填写一种联系方式' };

        // 检查房源是否存在
        const houseRes = await db.collection('houses').doc(houseId).get().catch(docOrNull);
        if (!houseRes.data) return { code: 404, message: '房源不存在' };

        const house = houseRes.data;
        if (house.status !== 'approved') return { code: 404, message: '房源不存在或已下架' };
        if (house.publisherOpenid === OPENID) return { code: 400, message: '不能对自己的房源表达意向' };
        if (seekerPhone && !/^1[3-9]\d{9}$/.test(String(seekerPhone).trim())) return { code: 400, message: '手机号格式不正确' };

        // 检查是否已添加过意向
        const existingInterest = await db.collection('interests')
          .where({ openid: OPENID, houseId })
          .get();
        if (existingInterest.data.length > 0) {
          return { code: 409, message: '您已对该房源表达过意向' };
        }

        // 获取用户信息
        const userRes = await db.collection('users').where({ openid: OPENID }).get();
        const userInfo = userRes.data[0] || {};

        const now = new Date();
        const interestData = {
          // 求租者信息
          openid: OPENID,
          seekerNickName: userInfo.nickName || '微信用户',
          seekerAvatar: userInfo.avatarUrl || '',
          // 求租者联系方式（房东付费解锁后可见）
          seekerPhone: seekerPhone || '',
          seekerWechat: seekerWechat || '',
          // 房源信息（冗余存储，方便查询）
          houseId,
          houseTitle: house.title || '',
          houseCity: house.city || '',
          houseDistrict: house.district || '',
          houseMonthlyRent: house.monthlyRent || 0,
          houseRoomType: house.roomType || '',
          houseMainImage: (house.houseImages || [])[0] || '',
          // 房东信息
          publisherOpenid: house.publisherOpenid || '',
          // 意向备注
          note,
          // 状态：pending/viewed（房东是否已查看）
          status: 'pending',
          // 时间
          createdAt: now,
          updatedAt: now,
        };

        const addRes = await db.collection('interests').add({ data: interestData });

        // 更新房源意向计数
        await db.collection('houses').doc(houseId).update({
          data: { interestCount: _.inc(1), updatedAt: now },
        });

        return {
          code: 0,
          message: '意向添加成功',
          data: { interestId: addRes._id, ...interestData },
        };
      }

      // ==================== 求租者：我的意向列表 ====================
      case 'myList': {
        const { page = 1, limit = 10 } = event;
        const skip = (page - 1) * limit;

        const [listRes, countRes] = await Promise.all([
          db.collection('interests')
            .where({ openid: OPENID })
            .orderBy('createdAt', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
          db.collection('interests').where({ openid: OPENID }).count(),
        ]);

        // 获取对应房源的最新状态（过滤已下架房源）
        const allList = await Promise.all(
          listRes.data.map(async (interest) => {
            let houseInfo = null;
            try {
              const houseRes = await db.collection('houses').doc(interest.houseId).get().catch(docOrNull);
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
              ...interest,
              houseInfo,
              // 房东是否已查看该意向
              isOwnerViewed: interest.status !== 'pending',
            };
          })
        );

        // 过滤掉已下架的房源
        const list = allList.filter(item => item.houseInfo && item.houseInfo.status !== 'deleted');

        return {
          code: 0,
          message: '获取成功',
          data: { list, total: countRes.total, page, limit, hasMore: skip + list.length < countRes.total },
        };
      }

      // ==================== 房东：查看某房源的意向者列表 ====================
      case 'houseIntentions': {
        const { houseId, page = 1, limit = 10 } = event;
        if (!houseId) return { code: 400, message: '房源ID不能为空' };

        // 验证房源归属
        const houseRes = await db.collection('houses').doc(houseId).get().catch(docOrNull);
        if (!houseRes.data) return { code: 404, message: '房源不存在' };
        if (houseRes.data.publisherOpenid !== OPENID) {
          return { code: 403, message: '无权查看此房源的意向' };
        }

        const skip = (page - 1) * limit;
        const [listRes, countRes] = await Promise.all([
          db.collection('interests')
            .where({ houseId })
            .orderBy('createdAt', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
          db.collection('interests').where({ houseId }).count(),
        ]);

        // 查询每个意向者是否已被解锁
        const list = await Promise.all(
          listRes.data.map(async (interest) => {
            // 检查房东是否已解锁此求租者（按houseId+seekerOpenid查询）
            let isUnlocked = false;
            let contactInfo = null;
            try {
              const unlockRes = await db.collection('unlocks')
                .where({
                  openid: OPENID,         // 房东的openid
                  houseId,
                  seekerOpenid: interest.openid,  // 求租者的openid
                })
                .get();
              if (unlockRes.data.length > 0) {
                isUnlocked = true;
                // 优先从意向记录读取联系方式，其次从 users 集合读取
                let phone = interest.seekerPhone || '';
                let wechat = interest.seekerWechat || '';
                if (!phone && !wechat) {
                  const seekerUserRes = await db.collection('users')
                    .where({ openid: interest.openid })
                    .get();
                  const seeker = seekerUserRes.data[0] || {};
                  phone = seeker.contactPhone || seeker.phone || '';
                  wechat = seeker.contactWechat || seeker.wechat || '';
                }
                contactInfo = {
                  phone,
                  wechat,
                  nickName: interest.seekerNickName,
                };
              }
            } catch (e) { /* 忽略查询错误 */ }

            const { seekerPhone, seekerWechat, ...safeInterest } = interest;
            return {
              ...safeInterest,
              isUnlocked,
              contactInfo,
            };
          })
        );

        // 将未查看意向标记为已查看
        if (listRes.data.length > 0) {
          const pendingIds = listRes.data.filter(i => i.status === 'pending').map(i => i._id);
          if (pendingIds.length > 0) {
            await Promise.all(
              pendingIds.map(id =>
                db.collection('interests').doc(id).update({
                  data: { status: 'viewed', updatedAt: new Date() },
                })
              )
            );
          }
        }

        return {
          code: 0,
          message: '获取成功',
          data: {
            list,
            houseTitle: houseRes.data.title,
            total: countRes.total,
            page,
            limit,
            hasMore: skip + list.length < countRes.total,
          },
        };
      }

      // ==================== 房东：查看所有感兴趣自己房源的用户（跨房源聚合） ====================
      case 'allMyHouseIntentions': {
        const { page = 1, limit = 20 } = event;
        const skip = (page - 1) * limit;

        // 先查出我发布的所有房源ID
        const myHousesRes = await db.collection('houses')
          .where({ publisherOpenid: OPENID })
          .field({ _id: true, title: true, houseImages: true, monthlyRent: true, roomType: true, city: true, district: true })
          .limit(1000)
          .get();

        if (myHousesRes.data.length === 0) {
          return {
            code: 0,
            message: '暂无数据',
            data: { list: [], total: 0, page, limit, hasMore: false },
          };
        }

        const myHouseIds = myHousesRes.data.map(h => h._id);
        const houseMap = {};
        myHousesRes.data.forEach(h => { houseMap[h._id] = h; });

        // 查询这些房源收到的所有意向
        const [listRes, countRes] = await Promise.all([
          db.collection('interests')
            .where({ houseId: _.in(myHouseIds) })
            .orderBy('createdAt', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
          db.collection('interests').where({ houseId: _.in(myHouseIds) }).count(),
        ]);

        // 附加解锁状态
        const list = await Promise.all(
          listRes.data.map(async (interest) => {
            let isUnlocked = false;
            let contactInfo = null;
            try {
              const unlockRes = await db.collection('unlocks')
                .where({ openid: OPENID, houseId: interest.houseId, seekerOpenid: interest.openid })
                .get();
              if (unlockRes.data.length > 0) {
                isUnlocked = true;
                // 优先从意向记录读取联系方式，其次从 users 集合读取
                let phone = interest.seekerPhone || '';
                let wechat = interest.seekerWechat || '';
                if (!phone && !wechat) {
                  const seekerUserRes = await db.collection('users')
                    .where({ openid: interest.openid })
                    .get();
                  const seeker = seekerUserRes.data[0] || {};
                  phone = seeker.contactPhone || seeker.phone || '';
                  wechat = seeker.contactWechat || seeker.wechat || '';
                }
                contactInfo = { phone, wechat };
              }
            } catch (e) { /* 忽略 */ }

            const { seekerPhone, seekerWechat, ...safeInterest } = interest;
            return {
              ...safeInterest,
              houseInfo: houseMap[interest.houseId] || null,
              isUnlocked,
              contactInfo,
            };
          })
        );

        // 这个页面才是房东真正看的地方，这里不标记的话"房东已查看"永远不会变成真
        const unseen = listRes.data.filter((x) => x.status === 'pending').map((x) => x._id);
        await Promise.all(unseen.map((id) => db.collection('interests').doc(id).update({ data: { status: 'viewed', updatedAt: new Date() } })));

        return {
          code: 0,
          message: '获取成功',
          data: { list, total: countRes.total, page, limit, hasMore: skip + list.length < countRes.total },
        };
      }

      default:
        return { code: 400, message: '未知操作' };
    }
  } catch (error) {
    console.error('interest云函数错误:', error);
    return { code: 500, message: '服务器错误' };
  }
};
