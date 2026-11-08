// growth.js - 积分：每日签到、邀请新用户、积分兑换解锁次数
// The same file lives in cloudfunctions/login and cloudfunctions/user (each cloud function deploys on
// its own); tests/static.test.js keeps the two copies identical.
//
// WeChat bans rewarding a share (诱导分享, "分享即得利益"). Nothing here is earned by sharing:
// points come from checking in, and from a NEW user actually signing up through your link.
const num = (name, dflt) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : dflt;
};
const knobs = () => ({
  checkinPoints: num('CHECKIN_POINTS', 1),
  streakDays: num('CHECKIN_STREAK_DAYS', 7),
  streakBonus: num('CHECKIN_STREAK_BONUS', 3),
  inviterPoints: num('INVITER_POINTS', 10),
  inviteePoints: num('INVITEE_POINTS', 5),
  inviteDailyCap: num('INVITE_DAILY_CAP', 5),
  inviteTotalCap: num('INVITE_TOTAL_CAP', 100),
  pointsPerUnlock: Math.max(1, num('POINTS_PER_UNLOCK', 10)),
});

// Calendar day in China time, e.g. "20261108".
const cnDay = (now = new Date(), offsetDays = 0) =>
  new Date(now.getTime() + 8 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10).replace(/-/g, '');

// Opaque, unambiguous invite codes (no 0/O/1/I).
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
const newCode = () => Array.from({ length: 8 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');

const isDuplicate = (e) => /duplicate|exist|E11000/i.test(`${e && e.message} ${e && e.errMsg}`);

module.exports = (db) => {
  const _ = db.command;
  const users = () => db.collection('users');

  // The three collections this module writes are created on first use (once per cold start), so a
  // fresh environment needs no manual step. createCollection fails harmlessly when one already exists.
  let ready = null;
  const ensureCollections = () => {
    if (!ready) ready = Promise.all(['invites', 'checkins', 'points_log'].map((n) => Promise.resolve().then(() => db.createCollection(n)).catch(() => null)));
    return ready;
  };

  const log = (openid, delta, reason, extra = {}) =>
    db.collection('points_log').add({ data: { openid, delta, reason, ...extra, createdAt: new Date() } }).catch(() => {});

  // Returns the user's invite code, creating a unique one the first time.
  async function ensureInviteCode(user) {
    if (user.inviteCode && CODE_RE.test(user.inviteCode)) return user.inviteCode;
    for (let i = 0; i < 5; i++) {
      const code = newCode();
      const taken = await users().where({ inviteCode: code }).limit(1).get();
      if (taken.data.length) continue;
      await users().where({ openid: user.openid }).update({ data: { inviteCode: code } });
      return code;
    }
    throw new Error('could not allocate an invite code');
  }

  // Called once, right after a NEW user record is created. Existing users never reach here.
  async function applyInvite(inviteeOpenid, code, now = new Date()) {
    if (typeof code !== 'string' || !CODE_RE.test(code)) return null;
    await ensureCollections();
    const k = knobs();
    const found = await users().where({ inviteCode: code }).limit(1).get();
    const inviter = found.data[0];
    if (!inviter || inviter.openid === inviteeOpenid || inviter.isBlocked) return null;

    const day = cnDay(now);
    const [today, total] = await Promise.all([
      db.collection('invites').where({ inviterOpenid: inviter.openid, day, inviterPoints: _.gt(0) }).count(),
      db.collection('invites').where({ inviterOpenid: inviter.openid, inviterPoints: _.gt(0) }).count(),
    ]);
    const inviterPoints = today.total < k.inviteDailyCap && total.total < k.inviteTotalCap ? k.inviterPoints : 0;
    try {
      // One invite per invitee, ever: the fixed _id makes a second attribution fail.
      await db.collection('invites').add({
        data: { _id: `inv_${inviteeOpenid}`, inviterOpenid: inviter.openid, inviteeOpenid, day, inviterPoints, inviteePoints: k.inviteePoints, createdAt: now },
      });
    } catch (e) {
      if (isDuplicate(e)) return null;
      throw e;
    }
    if (k.inviteePoints) {
      await users().where({ openid: inviteeOpenid }).update({ data: { points: _.inc(k.inviteePoints), invitedBy: inviter.openid } });
      await log(inviteeOpenid, k.inviteePoints, 'invited', { inviterOpenid: inviter.openid });
    }
    await users().where({ openid: inviter.openid }).update({ data: { points: _.inc(inviterPoints), invitedCount: _.inc(1) } });
    if (inviterPoints) await log(inviter.openid, inviterPoints, 'invite', { inviteeOpenid });
    return { inviterPoints, inviteePoints: k.inviteePoints };
  }

  async function status(openid, now = new Date()) {
    const res = await users().where({ openid }).limit(1).get();
    const user = res.data[0];
    if (!user) return null;
    const k = knobs();
    const today = cnDay(now);
    const yesterday = cnDay(now, -1);
    const lastDay = user.lastCheckinDay || '';
    return {
      points: user.points || 0,
      inviteCode: await ensureInviteCode(user),
      invitedCount: user.invitedCount || 0,
      checkedInToday: lastDay === today,
      // A streak only counts while it is unbroken (checked in today or yesterday).
      streak: lastDay === today || lastDay === yesterday ? user.checkinStreak || 0 : 0,
      checkinPoints: k.checkinPoints,
      streakDays: k.streakDays,
      streakBonus: k.streakBonus,
      pointsPerUnlock: k.pointsPerUnlock,
      inviterPoints: k.inviterPoints,
      inviteePoints: k.inviteePoints,
    };
  }

  async function checkin(openid, now = new Date()) {
    await ensureCollections();
    const res = await users().where({ openid }).limit(1).get();
    const user = res.data[0];
    if (!user) return { code: 404, message: '用户不存在' };
    const k = knobs();
    const today = cnDay(now);
    try {
      // The fixed _id makes a second check-in on the same day fail, even under double taps.
      await db.collection('checkins').add({ data: { _id: `ck_${openid}_${today}`, openid, day: today, createdAt: now } });
    } catch (e) {
      if (isDuplicate(e)) return { code: 409, message: '今天已经签到过了', data: { checkedInToday: true } };
      throw e;
    }
    const streak = user.lastCheckinDay === cnDay(now, -1) ? (user.checkinStreak || 0) + 1 : 1;
    const bonus = k.streakDays > 0 && streak % k.streakDays === 0 ? k.streakBonus : 0;
    const earned = k.checkinPoints + bonus;
    await users().where({ openid }).update({ data: { points: _.inc(earned), checkinStreak: streak, lastCheckinDay: today } });
    await log(openid, earned, 'checkin', { day: today, streak, bonus });
    return { code: 0, message: bonus ? `签到成功，连续 ${streak} 天，额外奖励 ${bonus} 积分` : '签到成功', data: { earned, bonus, streak, points: (user.points || 0) + earned } };
  }

  async function redeem(openid) {
    await ensureCollections();
    const cost = knobs().pointsPerUnlock;
    // The balance check is part of the update, so concurrent redeems cannot overdraw.
    const res = await users().where({ openid, points: _.gte(cost) }).update({ data: { points: _.inc(-cost), remainingUnlocks: _.inc(1) } });
    if (!res.stats || res.stats.updated !== 1) return { code: 402, message: `积分不足，需要 ${cost} 积分` };
    await log(openid, -cost, 'redeem_unlock');
    const after = await users().where({ openid }).limit(1).get();
    return { code: 0, message: '兑换成功，解锁次数 +1', data: { points: after.data[0].points || 0, remainingUnlocks: after.data[0].remainingUnlocks || 0 } };
  }

  return { applyInvite, ensureInviteCode, status, checkin, redeem, cnDay, CODE_RE };
};
