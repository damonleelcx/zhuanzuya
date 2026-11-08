// cloudfunctions/login/index.js - 登录云函数（完整版 + 头像昵称填写能力）
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const growth = require('./growth')(db);

exports.main = async (event, context) => {
  try {
    const wxContext = cloud.getWXContext();
    const { OPENID, APPID, UNIONID } = wxContext;
    const { userInfo, customAvatarUrl, customNickName, action, inviteCode } = event;

    // 如果是更新资料操作
    if (action === 'updateProfile') {
      return await handleUpdateProfile(OPENID, customAvatarUrl, customNickName);
    }

    // 正常登录流程
    // 1. 查找或创建用户记录
    const usersColl = db.collection('users');
    const now = new Date();

    // 判断是否为静默登录（未传 customNickName 和 customAvatarUrl）
    const isSilentLogin = !customNickName && !customAvatarUrl && !userInfo?.nickName;

    // 优先使用自定义头像和昵称（头像昵称填写能力）
    const finalAvatarUrl = customAvatarUrl || userInfo?.avatarUrl || '';
    const finalNickName = customNickName || userInfo?.nickName || '微信用户';

    // 尝试查找用户
    let userRecord = await usersColl.where({ openid: OPENID }).get();

    if (userRecord.data.length === 0) {
      // 新用户，创建记录
      const newUser = {
        openid: OPENID,
        unionid: UNIONID || '',
        appid: APPID || '',
        nickName: finalNickName,
        avatarUrl: finalAvatarUrl,
        gender: userInfo?.gender || 0,
        city: userInfo?.city || '',
        province: userInfo?.province || '',
        country: userInfo?.country || '',

        // 账户信息
        remainingUnlocks: 0,       // 解锁次数余额
        totalUnlocks: 0,           // 总解锁次数
        totalPurchasedUnlocks: 0,
        totalInterestReceived: 0,  // 收到意向总数
        totalInterestSent: 0,      // 发送意向总数

        // 统计
        houseCount: 0,             // 发布房源数
        favoriteCount: 0,          // 收藏数
        viewCount: 0,              // 被查看次数

        // 状态
        isBlocked: false,
        blockReason: '',

        // 时间戳
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
        firstLoginAt: now,
      };

      const insertRes = await usersColl.add({ data: newUser });
      userRecord = { data: [{ _id: insertRes._id, ...newUser }] };
      // A new account that arrived through someone's share link: both get points. Never fatal.
      if (inviteCode) {
        try {
          await growth.applyInvite(OPENID, inviteCode, now);
        } catch (inviteErr) {
          console.warn('邀请奖励失败:', inviteErr.message);
        }
      }
    } else {
      // 老用户
      const updateData = {
        lastLoginAt: now,
        updatedAt: now,
      };

      // 静默登录时不覆盖已有的昵称和头像，保留用户之前设置的资料
      if (!isSilentLogin) {
        if (finalNickName) updateData.nickName = finalNickName;
        if (finalAvatarUrl) updateData.avatarUrl = finalAvatarUrl;
      }

      await usersColl.where({ openid: OPENID }).update({ data: updateData });

      // 重新获取最新数据
      userRecord = await usersColl.where({ openid: OPENID }).get();
    }

    if (userRecord.data[0] && userRecord.data[0].isBlocked) {
      return { code: 403, message: '账号已被限制使用', data: null };
    }

    // 2. 记录登录日志
    try {
      const logsColl = db.collection('logs');
      await logsColl.add({
        data: {
          type: 'login',
          openid: OPENID,
          userAgent: context?.CLIENTIP ? `IP:${context.CLIENTIP}` : '',
          timestamp: now,
          userInfo: {
            nickName: finalNickName,
            avatarUrl: finalAvatarUrl,
          },
        },
      });
    } catch (logErr) {
      console.warn('记录登录日志失败:', logErr);
    }

    // 3. 返回用户信息（注意脱敏，不返回 openid）
    const user = userRecord.data[0];
    let ownInviteCode = '';
    try {
      ownInviteCode = await growth.ensureInviteCode(user);
    } catch (codeErr) {
      console.warn('邀请码生成失败:', codeErr.message);
    }
    const safeUser = {
      _id: user._id,
      nickName: user.nickName,
      avatarUrl: user.avatarUrl,
      gender: user.gender,
      city: user.city,
      province: user.province,
      country: user.country,
      unlockBalance: user.remainingUnlocks ?? user.unlockBalance ?? 0,
      totalUnlocked: user.totalUnlocks ?? user.totalUnlocked ?? 0,
      totalInterestReceived: user.totalInterestReceived,
      totalInterestSent: user.totalInterestSent,
      houseCount: user.houseCount,
      favoriteCount: user.favoriteCount,
      viewCount: user.viewCount,
      inviteCode: ownInviteCode,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
    };

    return {
      code: 0,
      message: '登录成功',
      data: {
        openid: OPENID,
        userRecord: safeUser,
      },
    };
  } catch (err) {
    console.error('登录云函数错误:', err);
    return {
      code: -1,
      message: '登录失败，请稍后重试',
      data: null,
    };
  }
};

// 更新用户资料（头像/昵称）
async function handleUpdateProfile(openid, avatarUrl, nickName) {
  try {
    const usersColl = db.collection('users');
    const now = new Date();

    const updateData = { updatedAt: now };
    if (avatarUrl) updateData.avatarUrl = avatarUrl;
    if (nickName) updateData.nickName = nickName;

    await usersColl.where({ openid: openid }).update({ data: updateData });

    // 重新获取最新数据
    const userRecord = await usersColl.where({ openid: openid }).get();

    return {
      code: 0,
      message: '更新成功',
      data: {
        avatarUrl: userRecord.data[0]?.avatarUrl || avatarUrl || '',
        nickName: userRecord.data[0]?.nickName || nickName || '',
      },
    };
  } catch (err) {
    console.error('更新用户资料失败:', err);
    return {
      code: -1,
      message: '更新失败',
    };
  }
}
