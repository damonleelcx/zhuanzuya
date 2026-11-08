// cloudfunctions/unlock/index.js - 解锁相关云函数
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

// doc().get() throws on a missing id instead of returning empty data
const docOrNull = (e) => {
  if (/not exist|cannot find/i.test(`${e.message || ''} ${e.errMsg || ''}`)) return { data: null };
  throw e;
};

// ⚠️ 免费解锁开关：审核期间小程序以免费形态上线，解锁不消耗次数、不触发付费
// 接入真实微信支付后，将此值改为 false 即恢复扣次逻辑
const FREE_UNLOCK = process.env.FREE_UNLOCK !== 'false';

// Spends one credit atomically: the condition is part of the update, so concurrent calls cannot overdraw.
const spendCredit = async (openid, now) => {
  if (FREE_UNLOCK) return true;
  const res = await db.collection('users')
    .where({ openid, remainingUnlocks: _.gt(0) })
    .update({ data: { remainingUnlocks: _.inc(-1), totalUnlocks: _.inc(1), lastUnlockTime: now } });
  return res.stats.updated === 1;
};
const refundCredit = async (openid) => {
  if (FREE_UNLOCK) return;
  await db.collection('users').where({ openid }).update({ data: { remainingUnlocks: _.inc(1), totalUnlocks: _.inc(-1) } });
};
// A fixed _id makes the record unique, so double taps and retries cannot charge twice.
const addUnlockOnce = async (recordId, data) => {
  try {
    await db.collection('unlocks').add({ data: { _id: recordId, ...data } });
    return true;
  } catch (e) {
    if (/duplicate|already exist|E11000/i.test(`${e.message || ''} ${e.errMsg || ''}`)) return false;
    throw e;
  }
};
const remainingOf = async (openid) => {
  const res = await db.collection('users').where({ openid }).limit(1).get();
  return (res.data[0] && res.data[0].remainingUnlocks) || 0;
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
      // ==================== 求租者：解锁房源联系方式（直接联系场景） ====================
      case 'unlock': {
        const { houseId } = event;
        if (!houseId) return { code: 400, message: '房源ID不能为空' };

        const houseRes = await db.collection('houses').doc(houseId).get().catch(docOrNull);
        if (!houseRes.data) return { code: 404, message: '房源不存在' };
        if (houseRes.data.contactPhone === 'undefined') houseRes.data.contactPhone = ''; // old records stored the string

        // 检查是否已解锁过（直接联系场景）
        const existingUnlock = await db.collection('unlocks')
          .where({ openid: OPENID, houseId, unlockScene: 'contact' })
          .get();

        const now = new Date();

        if (existingUnlock.data.length > 0) {
          // 已解锁过，直接返回
          const unlockRecord = existingUnlock.data[0];
          await db.collection('unlocks').doc(unlockRecord._id).update({
            data: { lastUnlockTime: now, unlockCount: _.inc(1) },
          });
          return {
            code: 0,
            message: '已解锁过此房源',
            data: {
              houseId,
              contactPhone: houseRes.data.contactPhone,
              contactWechat: houseRes.data.contactWechat,
              contactName: houseRes.data.contactName,
              unlockTime: unlockRecord.createdAt,
              isFirstUnlock: false,
            },
          };
        }

        if (houseRes.data.publisherOpenid === OPENID) {
          return { code: 0, message: '这是你自己的房源', data: { houseId, contactPhone: houseRes.data.contactPhone, contactWechat: houseRes.data.contactWechat, contactName: houseRes.data.contactName, isFirstUnlock: false, isOwner: true } };
        }
        if (houseRes.data.status !== 'approved') return { code: 410, message: '该房源已下架，无法解锁' };

        if (!(await spendCredit(OPENID, now))) {
          return { code: 402, message: '解锁次数不足，请购买解锁卡', data: { remainingUnlocks: 0 } };
        }
        const unlockId = `contact_${OPENID}_${houseId}`;
        const created = await addUnlockOnce(unlockId, {
          openid: OPENID,
          houseId,
          houseTitle: houseRes.data.title,
          houseCity: houseRes.data.city,
          houseMonthlyRent: houseRes.data.monthlyRent,
          houseMainImage: (houseRes.data.houseImages || [])[0] || '',
          publisherOpenid: houseRes.data.publisherOpenid,
          unlockScene: 'contact',
          unlockMethod: FREE_UNLOCK ? 'free' : 'paid',
          createdAt: now,
          lastUnlockTime: now,
          unlockCount: 1,
        });
        if (!created) await refundCredit(OPENID); // a concurrent tap already recorded this unlock
        else {
          await db.collection('houses').doc(houseId).update({ data: { unlockCount: _.inc(1) } });
          await db.collection('logs').add({ data: { type: 'unlockContact', openid: OPENID, houseId, unlockId, timestamp: now } });
        }
        return {
          code: 0,
          message: created ? '解锁成功' : '已解锁过此房源',
          data: {
            houseId,
            contactPhone: houseRes.data.contactPhone,
            contactWechat: houseRes.data.contactWechat,
            contactName: houseRes.data.contactName,
            unlockTime: now,
            unlockId,
            remainingUnlocks: await remainingOf(OPENID),
            isFirstUnlock: created,
          },
        };
      }

      // ==================== 房东：解锁意向者（求租者）联系方式 ====================
      case 'unlockSeeker': {
        const { interestId } = event;
        if (!interestId) return { code: 400, message: '意向ID不能为空' };

        // 获取意向记录
        const interestRes = await db.collection('interests').doc(interestId).get().catch(docOrNull);
        if (!interestRes.data) return { code: 404, message: '意向记录不存在' };

        const interest = interestRes.data;
        const houseId = interest.houseId;
        const seekerOpenid = interest.openid;

        // 验证当前用户是该房源的发布者
        const houseRes = await db.collection('houses').doc(houseId).get().catch(docOrNull);
        if (!houseRes.data) return { code: 404, message: '房源不存在' };
        if (houseRes.data.publisherOpenid !== OPENID) {
          return { code: 403, message: '只有房源发布者才能解锁意向者' };
        }

        // 检查是否已解锁
        const existingUnlock = await db.collection('unlocks')
          .where({ openid: OPENID, houseId, seekerOpenid, unlockScene: 'seeker' })
          .get();

        const now = new Date();

        if (existingUnlock.data.length > 0) {
          // 已解锁，直接返回求租者联系方式
          let contactPhone = interest.seekerPhone || '';
          let contactWechat = interest.seekerWechat || '';
          if (!contactPhone && !contactWechat) {
            const seekerUserRes = await db.collection('users').where({ openid: seekerOpenid }).get();
            const seeker = seekerUserRes.data[0] || {};
            contactPhone = seeker.contactPhone || seeker.phone || '';
            contactWechat = seeker.contactWechat || seeker.wechat || '';
          }
          return {
            code: 0,
            message: '已解锁过此意向者',
            data: {
              interestId,
              seekerNickName: interest.seekerNickName,
              seekerAvatar: interest.seekerAvatar,
              contactPhone,
              contactWechat,
              isFirstUnlock: false,
            },
          };
        }

        let contactPhone = interest.seekerPhone || '';
        let contactWechat = interest.seekerWechat || '';
        if (!contactPhone && !contactWechat) {
          const seekerUserRes = await db.collection('users').where({ openid: seekerOpenid }).get();
          const seeker = seekerUserRes.data[0] || {};
          contactPhone = seeker.contactPhone || seeker.phone || '';
          contactWechat = seeker.contactWechat || seeker.wechat || '';
        }
        if (!(await spendCredit(OPENID, now))) {
          return { code: 402, message: '解锁次数不足，请购买解锁卡', data: { remainingUnlocks: 0 } };
        }
        const unlockId = `seeker_${OPENID}_${interestId}`;
        const created = await addUnlockOnce(unlockId, {
          openid: OPENID,
          seekerOpenid,
          houseId,
          interestId,
          houseTitle: houseRes.data.title,
          seekerNickName: interest.seekerNickName,
          seekerAvatar: interest.seekerAvatar,
          unlockScene: 'seeker',
          unlockMethod: FREE_UNLOCK ? 'free' : 'paid',
          createdAt: now,
          lastUnlockTime: now,
          unlockCount: 1,
        });
        if (!created) await refundCredit(OPENID);
        else await db.collection('logs').add({ data: { type: 'unlockSeeker', openid: OPENID, houseId, interestId, unlockId, timestamp: now } });
        return {
          code: 0,
          message: created ? '解锁成功' : '已解锁过此意向者',
          data: {
            interestId,
            seekerNickName: interest.seekerNickName,
            seekerAvatar: interest.seekerAvatar,
            contactPhone,
            contactWechat,
            unlockId,
            remainingUnlocks: await remainingOf(OPENID),
            isFirstUnlock: created,
          },
        };
      }

      // ==================== 求租者：我已解锁列表（直接联系过的房源） ====================
      case 'myUnlockList': {
        const { page = 1, limit = 10 } = event;
        const skip = (page - 1) * limit;

        const [listRes, countRes] = await Promise.all([
          db.collection('unlocks')
            .where({ openid: OPENID, unlockScene: 'contact' })
            .orderBy('createdAt', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
          db.collection('unlocks').where({ openid: OPENID, unlockScene: 'contact' }).count(),
        ]);

        // 获取最新房源信息（过滤已下架房源）
        const allList = await Promise.all(
          listRes.data.map(async (unlock) => {
            let houseInfo = null;
            try {
              const houseRes = await db.collection('houses').doc(unlock.houseId).get().catch(docOrNull);
              if (houseRes.data) {
                unlock.contactPhone = houseRes.data.contactPhone === 'undefined' ? '' : houseRes.data.contactPhone;
                unlock.contactWechat = houseRes.data.contactWechat;
                unlock.contactName = houseRes.data.contactName;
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
              ...unlock,
              houseInfo,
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

      case 'getUnlockStats': {
        // 获取解锁统计数据
        const userRes = await db.collection('users')
          .where({ openid: OPENID })
          .get();

        const userInfo = userRes.data[0] || {};

        // 统计今日解锁次数
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const todayUnlocks = await db.collection('unlocks')
          .where({
            openid: OPENID,
            createdAt: _.gte(today),
          })
          .count();

        // 获取最近解锁记录
        const recentUnlocks = await db.collection('unlocks')
          .where({ openid: OPENID })
          .orderBy('createdAt', 'desc')
          .limit(5)
          .get();

        return {
          code: 0,
          message: '获取成功',
          data: {
            remainingUnlocks: userInfo.remainingUnlocks || 0,
            totalPurchasedUnlocks: userInfo.totalPurchasedUnlocks || 0,
            totalUnlocks: userInfo.totalUnlocks || 0,
            todayUnlocks: todayUnlocks.total || 0,
            recentUnlocks: recentUnlocks.data,
            lastUnlockTime: userInfo.lastUnlockTime || null,
          },
        };
      }

      default:
        return { code: 400, message: '未知操作' };
    }
  } catch (error) {
    console.error('unlock云函数错误:', error);
    return { code: 500, message: '服务器错误' };
  }
};